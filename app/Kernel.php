<?php
declare(strict_types=1);

namespace Vx;

use PDO;
use Throwable;
use Vx\Core\Db;
use Vx\Core\Env;
use Vx\Core\Log;
use Vx\Core\Session;
use Vx\Domain\Auth;
use Vx\Domain\Denied;
use Vx\Domain\Jobs;
use Vx\Domain\Workspace;

/** Front controller: transport security, session, CSRF, routing and file streaming. */
final class Kernel
{
    private const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    private const CHUNK = 4194304; // 4 MiB upload parts

    private bool $https = false;
    private bool $local = false;
    private ?Db $db = null;
    private bool $installed = false;

    public static function handle(): void
    {
        (new self())->run();
    }

    private function run(): void
    {
        $forwarded = strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? ''));
        $this->https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || $forwarded === 'https'
            || (string) ($_SERVER['SERVER_PORT'] ?? '') === '443';
        $host = strtolower((string) parse_url('http://' . ($_SERVER['HTTP_HOST'] ?? ''), PHP_URL_HOST));
        $this->local = in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)
            && in_array($host, ['127.0.0.1', 'localhost', '[::1]', '::1'], true);
        $this->headers();
        $op = (string) ($_GET['op'] ?? '');

        if (!$this->https && !$this->local && !$this->lanTest($host)) {
            if ($op === '' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && $host !== '') {
                header('Location: https://' . $_SERVER['HTTP_HOST'] . ($_SERVER['REQUEST_URI'] ?? '/'), true, 301);
                return;
            }
            $this->json(['error' => 'Open this workspace over HTTPS.'], 403);
            return;
        }

        Session::start($this->https);
        try {
            // A fresh download has no .env yet: the first visit shows the installer instead.
            if (self::needsInstall()) {
                $this->installer($op);
                $this->afterResponse();
                return;
            }
            try {
                $this->db = Db::fromEnv();
                $installed = $this->db->hasTable('users') && (int) $this->db->val('SELECT COUNT(*) FROM users') > 0;
                $this->installed = $installed;
                if ($installed) {
                    $this->db->upgrade();
                }
            } catch (\PDOException | \RuntimeException $e) {
                Log::error('Database unavailable: ' . $e->getMessage());
                $op === '' ? $this->page('dberror') : $this->json(['error' => 'The database is not reachable. Check the server configuration.'], 503);
                return;
            }
            $this->route($op, $installed);
        } catch (Denied $e) {
            $this->json(['error' => $e->getMessage()], $e->status);
        } catch (\JsonException $e) {
            $this->json(['error' => 'The request was not valid JSON.'], 400);
        } catch (Throwable $e) {
            Log::error(get_class($e) . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
            $this->json(['error' => 'Something went wrong. Please try again.'], 500);
        }
        $this->afterResponse();
    }

    private function headers(): void
    {
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: same-origin');
        header('X-Frame-Options: DENY');
        header('Cross-Origin-Opener-Policy: same-origin');
        header('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()');
        // The Android/iPhone app shell (Capacitor) adds a small inline bridge script to the page so the
        // app can register for push notifications. Only requests from that app allow it.
        $script = str_contains((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 'PMSApp') ? "'self' 'unsafe-inline'" : "'self'";
        header("Content-Security-Policy: default-src 'self'; script-src $script; worker-src 'self'; manifest-src 'self'; media-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://api.trello.com; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
        header('Cache-Control: no-store, private');
        if ($this->https) {
            header('Strict-Transport-Security: max-age=31536000');
        }
    }

    private function json(array $data, int $status = 200): void
    {
        if (!headers_sent()) {
            http_response_code($status);
            header('Content-Type: application/json; charset=utf-8');
        }
        echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    }

    private function page(string $mode, array $vars = []): void
    {
        header('Content-Type: text/html; charset=utf-8');
        $csrf = $_SESSION['csrf'] ?? '';
        $workspace = 'PMS';
        $logo = '';
        $favicon = '';
        try {
            if ($this->db && $this->db->hasTable('settings')) {
                $workspace = $this->db->setting('workspace_name', $workspace);
                $logo = Workspace::logoKey($this->db);
                $favicon = Workspace::brandKey($this->db, 'favicon');
            }
        } catch (Throwable $e) {
        }
        extract($vars, EXTR_SKIP);
        require APP_ROOT . '/app/views/page.php';
    }

    /**
     * Phone testing on the home Wi-Fi (bin/serve-lan.ps1): allows plain http:// only when LAN_HTTP_TEST=1
     * is set in the environment AND both the visitor and the address typed are private-network IPs.
     * Never set LAN_HTTP_TEST on the live server.
     */
    private function lanTest(string $host): bool
    {
        if (getenv('LAN_HTTP_TEST') !== '1') {
            return false;
        }
        $private = static fn (string $ip): bool => filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false
            && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE) === false;
        return $private((string) ($_SERVER['REMOTE_ADDR'] ?? '')) && $private($host);
    }

    /**
     * Without SETUP_KEY, the owner account may be created from this computer, or by whoever just
     * connected the database in the installer in this same browser session (the first-run flow).
     */
    private function setupKeyOk(array $d): bool
    {
        $key = Env::get('SETUP_KEY');
        if ($key === '') {
            return $this->local || !empty($_SESSION['installer']);
        }
        return strlen($key) >= 32 && hash_equals($key, (string) ($d['setup_key'] ?? ''));
    }

    /** True for a fresh copy: no .env file and no database set in the environment. */
    public static function needsInstall(): bool
    {
        return !is_file(APP_ROOT . '/.env') && Env::get('DB_DSN') === '' && Env::get('DB_NAME') === '';
    }

    /** First run: step 1 connects the database and writes .env; step 2 is the normal "Create your workspace" form. */
    private function installer(string $op): void
    {
        $post = ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST';
        if ($op === '' && !$post) {
            $this->page('install', ['drivers' => PDO::getAvailableDrivers(), 'local' => $this->local]);
            return;
        }
        if ($post && $op === 'install') {
            if (!hash_equals((string) ($_SESSION['csrf'] ?? ''), (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? ''))) {
                throw new Denied('Your page is out of date. Refresh and try again.', 419);
            }
            $this->json($this->installDatabase($this->input()));
            return;
        }
        $this->json(['error' => 'PMS is not set up yet. Open the home page to install it.'], 503);
    }

    private function installDatabase(array $d): array
    {
        $engine = ($d['engine'] ?? '') === 'sqlite' ? 'sqlite' : 'mysql';
        $env = [];
        if ($engine === 'sqlite') {
            if (!in_array('sqlite', PDO::getAvailableDrivers(), true)) {
                throw new Denied('This server has no SQLite support (pdo_sqlite). Choose MySQL instead.', 422);
            }
            if (!is_dir(WRITE_PATH) || !is_writable(WRITE_PATH)) {
                throw new Denied('The "writable" folder must be writable by PHP. Set its permissions to 755 and try again.', 422);
            }
            $env['DB_DSN'] = 'sqlite:writable/pms.sqlite';
            new Db($env['DB_DSN']);
        } else {
            if (!in_array('mysql', PDO::getAvailableDrivers(), true)) {
                throw new Denied('This server has no MySQL support (pdo_mysql). Turn it on in your PHP settings.', 422);
            }
            $host = trim((string) ($d['db_host'] ?? '')) ?: 'localhost';
            $port = trim((string) ($d['db_port'] ?? '')) ?: '3306';
            $name = trim((string) ($d['db_name'] ?? ''));
            $user = trim((string) ($d['db_user'] ?? ''));
            $pass = (string) ($d['db_pass'] ?? '');
            if (!preg_match('/^[A-Za-z0-9.\-]{1,190}$/D', $host) || !ctype_digit($port) || (int) $port < 1 || (int) $port > 65535) {
                throw new Denied('Enter a valid database host and port.', 422);
            }
            if (!preg_match('/^[A-Za-z0-9_$\-]{1,64}$/D', $name) || $user === '' || strlen($user) > 190) {
                throw new Denied('Enter the database name and user from your hosting panel.', 422);
            }
            try {
                new Db(sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $host, (int) $port, $name), $user, $pass);
            } catch (\PDOException $e) {
                Log::error('Installer could not connect to MySQL: ' . $e->getMessage());
                throw new Denied('Could not connect to MySQL with those details. Check the host, database name, user and password.', 422);
            }
            $env += ['DB_HOST' => $host, 'DB_PORT' => $port, 'DB_NAME' => $name, 'DB_USER' => $user, 'DB_PASS' => $pass];
        }
        $host = (string) ($_SERVER['HTTP_HOST'] ?? '');
        if (preg_match('/^[A-Za-z0-9.\-\[\]:]{1,255}$/D', $host)) {
            // The address the visitor opened (not SCRIPT_NAME, which ends in /public when the whole folder is uploaded).
            $path = (string) (parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?: '/');
            $path = str_ends_with($path, '/') ? $path : dirname($path);
            $path = preg_match('~^[A-Za-z0-9/._\-]*$~D', $path) ? rtrim($path, '/') : '';
            $env['APP_URL'] = ($this->https ? 'https://' : 'http://') . $host . $path;
        }
        $env['APP_DEBUG'] = '0';
        // E-mail stays off until the owner adds real SMTP details (the example's sample mailbox would only fail).
        $env += ['MAIL_HOST' => '', 'MAIL_USERNAME' => '', 'MAIL_PASSWORD' => '', 'MAIL_FROM' => ''];
        $this->writeEnv($env);
        // The person who connected the database may now create the owner account in this session.
        $_SESSION['installer'] = true;
        return ['ok' => true];
    }

    /** Writes .env from .env.example with the given values filled in. */
    private function writeEnv(array $values): void
    {
        $example = APP_ROOT . '/.env.example';
        $lines = is_file($example) ? (file($example, FILE_IGNORE_NEW_LINES) ?: []) : [];
        foreach ($values as $key => $value) {
            $value = (string) $value;
            if (preg_match('/[\r\n]/', $value) || (str_contains($value, '"') && str_contains($value, "'"))) {
                throw new Denied("The value for $key cannot contain line breaks or both kinds of quote.", 422);
            }
            if ($value !== '' && preg_match('/[\s#"\']/', $value)) {
                $value = str_contains($value, '"') ? "'$value'" : "\"$value\"";
            }
            $done = false;
            foreach ($lines as $i => $line) {
                if (preg_match('/^#?\s*' . preg_quote($key, '/') . '=/', $line)) {
                    $lines[$i] = "$key=$value";
                    $done = true;
                    break;
                }
            }
            if (!$done) {
                $lines[] = "$key=$value";
            }
        }
        if (isset($values['DB_DSN'])) {
            // SQLite needs no MySQL settings: blank them so DB_DSN is the only database setting.
            foreach ($lines as $i => $line) {
                if (preg_match('/^DB_(NAME|USER|PASS)=/', $line)) {
                    $lines[$i] = substr($line, 0, strpos($line, '=') + 1);
                }
            }
        }
        $file = APP_ROOT . '/.env';
        if (@file_put_contents($file, implode("\n", $lines) . "\n", LOCK_EX) === false) {
            throw new Denied('Could not save the settings file (.env). Make the app folder writable, or copy .env.example to .env and fill it in by hand.', 500);
        }
        @chmod($file, 0600);
    }

    private function input(): array
    {
        if (str_contains((string) ($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')) {
            $raw = file_get_contents('php://input', false, null, 0, 2 * 1024 * 1024);
            $data = $raw === '' ? [] : json_decode((string) $raw, true, 64, JSON_THROW_ON_ERROR);
        } else {
            $data = $_POST;
        }
        if (!is_array($data)) {
            return [];
        }
        // Keys beginning with "_" are reserved for values the server sets itself.
        foreach (array_keys($data) as $key) {
            if (is_string($key) && str_starts_with($key, '_')) {
                unset($data[$key]);
            }
        }
        return $data;
    }

    private function route(string $op, bool $installed): void
    {
        $db = $this->db;
        $post = ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST';
        $user = null;
        if ($installed && isset($_SESSION['uid'])) {
            $user = $db->one('SELECT * FROM users WHERE id=? AND version=? AND active=1', [$_SESSION['uid'], $_SESSION['version'] ?? -1]);
            if (!$user) {
                Session::signOut();
                session_start();
                $_SESSION['csrf'] = bin2hex(random_bytes(32));
            }
        }

        if ($op === '') {
            if (!$installed) {
                $key = Env::get('SETUP_KEY') !== '';
                $open = $key || $this->local || !empty($_SESSION['installer']);
                $this->page($open ? 'setup' : 'locked', ['needsKey' => $key, 'step' => !empty($_SESSION['installer'])]);
                return;
            }
            $token = (string) ($_GET['reset'] ?? $_GET['invite'] ?? '');
            if ($token !== '') {
                $row = Auth::token($db, $token);
                $this->page('reset', ['token' => $row ? $token : '', 'tokenUser' => $row, 'invite' => isset($_GET['invite'])]);
                return;
            }
            $this->page($user ? 'app' : 'login', ['theme' => $user['theme'] ?? 'dark']);
            return;
        }

        if ($post && !hash_equals((string) ($_SESSION['csrf'] ?? ''), (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? ''))) {
            throw new Denied('Your page is out of date. Refresh and try again.', 419);
        }

        // Signed-out operations.
        if ($post && $op === 'setup') {
            $d = $this->input();
            if ($installed) {
                throw new Denied('This workspace is already set up.');
            }
            if (!$this->setupKeyOk($d)) {
                throw new Denied('The setup key is not correct.');
            }
            $this->json(Auth::setup($db, $d));
            unset($_SESSION['installer']);
            return;
        }
        if ($post && $op === 'login' && $installed) {
            $this->json(Auth::login($db, $this->input(), (string) ($_SERVER['REMOTE_ADDR'] ?? '')));
            return;
        }
        if ($post && $op === 'forgot' && $installed) {
            $this->json(Auth::forgot($db, $this->input(), (string) ($_SERVER['REMOTE_ADDR'] ?? '')));
            return;
        }
        if ($post && $op === 'reset' && $installed) {
            $this->json(Auth::reset($db, $this->input()));
            return;
        }
        // The workspace logo and favicon are public: the sign-in page shows them before anyone signs in.
        if (!$post && ($op === 'logo' || $op === 'favicon') && $installed) {
            $this->serveBrandImage($op, (string) ($_GET['k'] ?? ''));
            return;
        }
        if (!$user) {
            $this->json(['error' => 'Please sign in.'], 401);
            return;
        }
        $ws = new Workspace($db, $user);

        if ($post) {
            switch ($op) {
                case 'logout':
                    Session::signOut();
                    $this->json(['ok' => true]);
                    return;
                case 'chunk':
                case 'finishUpload':
                    $this->json($this->upload($ws, $op, $this->input()));
                    return;
                case 'avatar':
                    $this->json($this->avatar($ws));
                    return;
                case 'boardImage':
                    $this->json($this->boardImage($ws));
                    return;
                case 'workspaceLogo':
                    $this->json($this->workspaceBrandImage($ws, 'logo'));
                    return;
                case 'workspaceFavicon':
                    $this->json($this->workspaceBrandImage($ws, 'favicon'));
                    return;
                case 'importTrello':
                    $file = $_FILES['file'] ?? null;
                    $ws->require($file && ($file['error'] ?? 1) === UPLOAD_ERR_OK && is_uploaded_file($file['tmp_name']), 'Choose the exported JSON file.', 422);
                    $ws->require($file['size'] <= 16 * 1024 * 1024, 'The export is larger than 16 MB.', 422);
                    $json = json_decode((string) file_get_contents($file['tmp_name']), true, 512);
                    $this->json($ws->action('importTrello', ['_json' => $json]));
                    return;
            }
            $result = $ws->action($op, $this->input());
            if (isset($result['_version'])) {
                $_SESSION['version'] = $result['_version'];
                unset($result['_version']);
            }
            $this->json($result);
            return;
        }

        $id = (int) ($_GET['id'] ?? 0);
        $board = (int) ($_GET['board'] ?? 0);
        switch ($op) {
            case 'file':
                $this->serveAttachment($ws, $id, !empty($_GET['inline']));
                return;
            case 'avatar':
                $this->serveAvatar($ws, $id);
                return;
            case 'bg':
                $this->serveBackground($ws, (string) ($_GET['k'] ?? ''));
                return;
        }
        $data = match ($op) {
            'state' => (function () use ($ws, $db, $user) {
                $db->run('UPDATE users SET last_seen=? WHERE id=?', [Db::now(), $user['id']]);
                return $ws->state();
            })(),
            'home' => $ws->home(),
            'board' => $ws->board($board),
            'archived' => $ws->archived($board),
            'card' => $ws->card($id),
            'activity' => $ws->activity($board, (int) ($_GET['before'] ?? 0)),
            'search' => $ws->search((string) ($_GET['q'] ?? '')),
            'notifications' => $ws->notifications((int) ($_GET['before'] ?? 0), !empty($_GET['unread'])),
            'members' => $ws->members(),
            'users' => $ws->users(),
            'permissions' => $ws->permissionsAdmin(),
            'roles' => $ws->rolesAdmin(),
            'trelloBoard' => ['board' => $ws->trelloBoard((string) ($_GET['trello'] ?? ''))],
            'person' => $ws->person($id),
            'sync' => (function () use ($ws, $db, $user, $board) {
                // Keeps "online" accurate without writing on every 5-second poll.
                if (empty($user['last_seen']) || $user['last_seen'] < Db::now(-60)) {
                    $db->run('UPDATE users SET last_seen=? WHERE id=?', [Db::now(), $user['id']]);
                }
                return [
                    'revision' => $board ? (int) $ws->viewBoard($board)['revision'] : null,
                    'unread' => $ws->unreadCount(),
                    'perms' => $ws->permsFor($ws->user),
                    'rolesRev' => $ws->rolesRev(),
                ];
            })(),
            default => throw new Denied('Unknown request.', 404),
        };
        $this->json($data);
    }

    private function upload(Workspace $ws, string $op, array $d): array
    {
        $cardId = (int) ($d['card'] ?? 0);
        $ws->editCard($cardId);
        $ws->need('attach.upload');
        $token = (string) ($d['token'] ?? '');
        $ws->require((bool) preg_match('/^[a-f0-9]{32}$/D', $token), 'Invalid upload.', 422);
        $max = Workspace::maxUploadMb() * 1024 * 1024;
        $total = (int) ($d['total'] ?? 0);
        $ws->require($total > 0 && $total <= $max, 'Files can be up to ' . Workspace::maxUploadMb() . ' MB.', 422);
        $name = $ws->str($d, 'name', 255, true, 'File name');
        $key = hash('sha256', implode('|', [$ws->uid, $cardId, $token, $name, $total]));
        if ($ws->db->one('SELECT token FROM upload_receipts WHERE token=?', [$key])) {
            return ['ok' => true, 'duplicate' => true];
        }
        $root = Workspace::uploadsDir();
        $dir = $root . 'pending-' . $key;
        if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new Denied('Upload storage is not writable on the server.', 500);
        }
        $parts = (int) ceil($total / self::CHUNK);
        if ($op === 'chunk') {
            $index = (int) ($d['index'] ?? -1);
            $file = $_FILES['blob'] ?? null;
            $ws->require(
                $index >= 0 && $index < $parts && $file && ($file['error'] ?? 1) === UPLOAD_ERR_OK
                    && (int) $file['size'] === min(self::CHUNK, $total - $index * self::CHUNK),
                'The upload was interrupted. Try again.',
                422,
            );
            $ws->require(move_uploaded_file($file['tmp_name'], $dir . '/' . $index), 'Could not save the upload.', 500);
            return ['ok' => true];
        }
        $storage = bin2hex(random_bytes(24));
        $path = $root . $storage;
        $out = fopen($path, 'xb');
        try {
            for ($i = 0; $i < $parts; $i++) {
                $part = $dir . '/' . $i;
                $ws->require(is_file($part), 'Part of the file is missing. Try the upload again.', 422);
                $in = fopen($part, 'rb');
                try {
                    $ws->require(stream_copy_to_stream($in, $out) === min(self::CHUNK, $total - $i * self::CHUNK), 'The upload was interrupted.', 422);
                } finally {
                    fclose($in);
                }
            }
            fclose($out);
            $out = null;
            $mime = (string) (mime_content_type($path) ?: 'application/octet-stream');
            $ws->assertSession();
            $forComment = !empty($d['forComment']);
            $attachmentId = $ws->db->tx(function () use ($ws, $key, $cardId, $name, $storage, $total, $mime, $forComment) {
                $ws->db->insert('upload_receipts', ['token' => $key, 'created_at' => Db::now()]);
                return $ws->attachFile($cardId, $name, $storage, $total, $mime, $forComment);
            });
        } catch (Throwable $e) {
            if (is_resource($out)) {
                fclose($out);
            }
            @unlink($path);
            throw $e;
        }
        for ($i = 0; $i < $parts; $i++) {
            @unlink($dir . '/' . $i);
        }
        @rmdir($dir);
        return ['ok' => true, 'id' => $attachmentId];
    }

    private function avatar(Workspace $ws): array
    {
        $file = $_FILES['file'] ?? null;
        $ws->require($file && ($file['error'] ?? 1) === UPLOAD_ERR_OK && is_uploaded_file($file['tmp_name']), 'Choose an image.', 422);
        $mime = (string) mime_content_type($file['tmp_name']);
        $ws->require(in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true) && $file['size'] <= 3 * 1024 * 1024, 'Use a JPG, PNG or WebP image up to 3 MB.', 422);
        $root = Workspace::uploadsDir();
        if (!is_dir($root)) {
            @mkdir($root, 0700, true);
        }
        $key = bin2hex(random_bytes(24));
        $ws->require(move_uploaded_file($file['tmp_name'], $root . $key), 'Could not save the image.', 500);
        try {
            $ws->setAvatar($key);
        } catch (Throwable $e) {
            @unlink($root . $key);
            throw $e;
        }
        return ['avatar' => $key];
    }

    /** Saves a board background image exactly as uploaded (full quality) and makes it the board's background. */
    private function boardImage(Workspace $ws): array
    {
        $boardId = (int) ($_POST['board'] ?? 0);
        $ws->manageBoard($boardId);
        $ws->need('board.background');
        $file = $_FILES['file'] ?? null;
        $max = Workspace::BACKGROUND_MAX_MB;
        $error = (int) ($file['error'] ?? UPLOAD_ERR_NO_FILE);
        $ws->require(!in_array($error, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true), "Use an image up to {$max} MB.", 422);
        $ws->require($file && $error === UPLOAD_ERR_OK && is_uploaded_file($file['tmp_name']), 'Choose an image.', 422);
        $mime = (string) mime_content_type($file['tmp_name']);
        $ws->require(in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true), 'Use a JPG, PNG or WebP image.', 422);
        $ws->require($file['size'] <= $max * 1024 * 1024, "Use an image up to {$max} MB.", 422);
        $root = Workspace::uploadsDir();
        if (!is_dir($root)) {
            @mkdir($root, 0700, true);
        }
        $key = bin2hex(random_bytes(16));
        $ws->require(move_uploaded_file($file['tmp_name'], $root . 'bg-' . $key), 'Could not save the image.', 500);
        try {
            $ws->setBoardImage($boardId, $key);
        } catch (Throwable $e) {
            @unlink($root . 'bg-' . $key);
            throw $e;
        }
        return ['background' => 'u:' . $key];
    }

    /**
     * Saves the workspace logo or favicon (owner only) exactly as uploaded.
     * The logo replaces the "PMS" text everywhere; the favicon becomes the browser tab icon.
     */
    private function workspaceBrandImage(Workspace $ws, string $kind): array
    {
        [$max, $types] = Workspace::BRAND_IMAGES[$kind];
        $ws->require($ws->isOwner(), "Only the workspace owner can change the $kind.");
        $file = $_FILES['file'] ?? null;
        $error = (int) ($file['error'] ?? UPLOAD_ERR_NO_FILE);
        $ws->require(!in_array($error, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true), "Use an image up to {$max} MB.", 422);
        $ws->require($file && $error === UPLOAD_ERR_OK && is_uploaded_file($file['tmp_name']), 'Choose an image.', 422);
        $mime = (string) mime_content_type($file['tmp_name']);
        $kinds = $kind === 'favicon' ? 'a PNG, ICO, JPG or WebP image' : 'a PNG, JPG or WebP image';
        $ws->require(in_array($mime, $types, true) && @getimagesize($file['tmp_name']) !== false, "Use $kinds.", 422);
        $ws->require($file['size'] <= $max * 1024 * 1024, "Use an image up to {$max} MB.", 422);
        $root = Workspace::uploadsDir();
        if (!is_dir($root)) {
            @mkdir($root, 0700, true);
        }
        $key = bin2hex(random_bytes(16));
        $ws->require(move_uploaded_file($file['tmp_name'], $root . $kind . '-' . $key), 'Could not save the image.', 500);
        try {
            $ws->setBrandImage($kind, $key);
        } catch (Throwable $e) {
            @unlink($root . $kind . '-' . $key);
            throw $e;
        }
        return [$kind => $key];
    }

    /** Streams the current logo or favicon. Public: the sign-in page shows them before anyone signs in. */
    private function serveBrandImage(string $kind, string $key): void
    {
        $current = Workspace::brandKey($this->db, $kind);
        $path = Workspace::uploadsDir() . $kind . '-' . $current;
        if ($current === '' || !hash_equals($current, $key) || !is_file($path)) {
            $this->json(['error' => 'Not found.'], 404);
            return;
        }
        // The key changes with every upload, so the browser may keep the image for a long time.
        $this->stream($path, $kind, (string) mime_content_type($path), true, 31536000);
    }

    private function serveBackground(Workspace $ws, string $key): void
    {
        $ws->require(preg_match('/^[a-f0-9]{32}$/D', $key) === 1, 'Not found.', 404);
        $boardId = (int) $ws->db->val('SELECT id FROM boards WHERE background=?', ['u:' . $key]);
        $ws->require($boardId > 0, 'Not found.', 404);
        $ws->viewBoard($boardId);
        $path = Workspace::uploadsDir() . 'bg-' . $key;
        $ws->require(is_file($path), 'Not found.', 404);
        // The key changes with every upload, so the browser may keep the image for a long time.
        $this->stream($path, 'background', (string) mime_content_type($path), true, 31536000);
    }

    private function stream(string $path, string $name, string $mime, bool $inline, int $maxAge = 600): void
    {
        session_write_close();
        $safe = str_replace(['"', '\\', "\r", "\n", '/'], '_', $name);
        $ascii = preg_replace('/[^\x20-\x7e]/', '_', $safe);
        header_remove('Cache-Control');
        header('Cache-Control: private, no-transform, max-age=' . $maxAge . ($maxAge > 600 ? ', immutable' : ''));
        header('Content-Type: ' . $mime);
        header('Content-Length: ' . filesize($path));
        header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($safe));
        header("Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
        $handle = fopen($path, 'rb');
        while (!feof($handle)) {
            echo fread($handle, 1048576);
            flush();
        }
        fclose($handle);
    }

    private function serveAttachment(Workspace $ws, int $id, bool $inline): void
    {
        $file = $ws->db->one('SELECT * FROM attachments WHERE id=?', [$id]);
        $ws->require($file !== null && $file['storage_key'] !== null, 'File not found.', 404);
        $ws->viewCard((int) $file['card_id']);
        $path = Workspace::uploadsDir() . $file['storage_key'];
        $ws->require(preg_match('/^[a-f0-9]{48}$/D', (string) $file['storage_key']) === 1 && is_file($path), 'File not found.', 404);
        $image = in_array($file['mime'], self::IMAGE_TYPES, true);
        $this->stream($path, $file['name'], $inline && $image ? $file['mime'] : 'application/octet-stream', $inline && $image);
    }

    private function serveAvatar(Workspace $ws, int $id): void
    {
        $key = (string) $ws->db->val('SELECT avatar FROM users WHERE id=?', [$id]);
        $path = Workspace::uploadsDir() . $key;
        $ws->require(preg_match('/^[a-f0-9]{48}$/D', $key) === 1 && is_file($path), 'No photo.', 404);
        $this->stream($path, 'avatar', (string) mime_content_type($path), true);
    }

    private function afterResponse(): void
    {
        if (!$this->db) {
            return;
        }
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
        $early = true;
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        } elseif (function_exists('litespeed_finish_request')) {
            litespeed_finish_request();
        } else {
            $early = false; // e.g. PHP's built-in server: the browser waits for anything done here
        }
        try {
            if (!$this->installed) {
                return;
            }
            // Push messages go out right after the request that caused them, so phones buzz within seconds.
            if (Jobs::pushesPending($this->db)) {
                Jobs::pushes($this->db, $early ? 50 : 10);
            }
            if ($early) {
                Jobs::maybeRun($this->db);
            }
        } catch (Throwable $e) {
            Log::error('After-response jobs failed: ' . $e->getMessage());
        }
    }
}
