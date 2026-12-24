<?php
declare(strict_types=1);

namespace Vx\Domain;

use Vx\Core\Db;
use Vx\Core\Env;
use Vx\Core\Mailer;
use Vx\Core\Session;
use Vx\Core\Totp;

/** Sign-in, first-time setup, invitations and password resets. */
final class Auth
{
    private const DUMMY_HASH = '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi.';

    /** Counts an attempt against each bucket; returns false when any bucket is over its limit. */
    private static function throttle(Db $db, array $buckets): bool
    {
        if (self::blocked($db, $buckets)) {
            return false;
        }
        self::countAttempt($db, $buckets);
        return true;
    }

    /** True when any bucket already reached its limit in the last ten minutes. */
    private static function blocked(Db $db, array $buckets): bool
    {
        $now = time();
        foreach ($buckets as $key => $limit) {
            $row = $db->one('SELECT * FROM login_attempts WHERE bucket=?', [$key]);
            if ($row && $now - (int) $row['started'] < 600 && (int) $row['attempts'] >= $limit) {
                return true;
            }
        }
        return false;
    }

    private static function countAttempt(Db $db, array $buckets): void
    {
        $now = time();
        foreach ($buckets as $key => $limit) {
            $row = $db->one('SELECT * FROM login_attempts WHERE bucket=?', [$key]);
            if (!$row) {
                $db->insert('login_attempts', ['bucket' => $key, 'attempts' => 1, 'started' => $now]);
            } elseif ($now - (int) $row['started'] >= 600) {
                $db->run('UPDATE login_attempts SET attempts=1, started=? WHERE bucket=?', [$now, $key]);
            } else {
                $db->run('UPDATE login_attempts SET attempts=attempts+1 WHERE bucket=?', [$key]);
            }
        }
    }

    public static function login(Db $db, array $d, string $ip): array
    {
        $name = strtolower(trim((string) ($d['username'] ?? '')));
        // Only wrong passwords and codes count, so many people behind one office IP can all sign in:
        // 60 failures per IP and 10 per account in ten minutes, then that IP or account waits.
        $buckets = [hash('sha256', 'ip:' . $ip) => 60, hash('sha256', 'name:' . $name) => 10];
        // Failed attempts are committed even though the sign-in is refused.
        $result = $db->tx(function () use ($db, $d, $name, $buckets) {
            if (self::blocked($db, $buckets)) {
                return ['error' => 'Too many sign-in attempts. Wait ten minutes and try again.'];
            }
            $user = $name === '' ? null : $db->one('SELECT * FROM users WHERE (username=? OR email=?) AND active=1', [$name, $name]);
            $valid = password_verify((string) ($d['password'] ?? ''), $user['passhash'] ?? self::DUMMY_HASH);
            if (!$user || !$valid) {
                self::countAttempt($db, $buckets);
                return ['error' => 'That username or password is not right.'];
            }
            $needsCode = !empty($user['otp_secret']) || in_array($user['role'], ['owner', 'admin'], true);
            if ($needsCode) {
                $secret = $user['otp_secret'];
                if (!$secret) {
                    if ((int) ($_SESSION['enroll_id'] ?? 0) !== (int) $user['id']) {
                        $_SESSION['enroll_id'] = (int) $user['id'];
                        $_SESSION['enroll_secret'] = Totp::secret();
                    }
                    $secret = $_SESSION['enroll_secret'];
                }
                $code = trim((string) ($d['otp'] ?? ''));
                if ($code === '') {
                    return [
                        'challenge' => true,
                        'secret' => $user['otp_secret'] ? null : $secret,
                        'uri' => $user['otp_secret'] ? null : Totp::uri($secret, $user['username'], $db->setting('workspace_name', 'PMS')),
                    ];
                }
                $step = Totp::verify($secret, $code, (int) $user['otp_last']);
                if ($step === null) {
                    self::countAttempt($db, $buckets);
                    return ['error' => 'That code is not valid. Use the newest code from your authenticator app.'];
                }
                $db->run('UPDATE users SET otp_secret=?, otp_last=? WHERE id=?', [$secret, $step, $user['id']]);
            }
            $db->run('DELETE FROM login_attempts WHERE bucket=?', [hash('sha256', 'name:' . $name)]);
            $db->run('UPDATE users SET last_seen=? WHERE id=?', [Db::now(), $user['id']]);
            return ['id' => (int) $user['id'], 'version' => (int) $user['version']];
        });
        if (isset($result['error'])) {
            throw new Denied($result['error'], 422);
        }
        if (isset($result['id'])) {
            Session::signIn($result['id'], $result['version'], !empty($d['remember']));
            return ['ok' => true];
        }
        return $result;
    }

    public static function setup(Db $db, array $d): array
    {
        if (!$db->hasTable('users')) {
            $db->installSchema();
        }
        return $db->tx(function () use ($db, $d) {
            if ((int) $db->val('SELECT COUNT(*) FROM users') > 0) {
                throw new Denied('This workspace is already set up. Sign in instead.');
            }
            $username = strtolower(trim((string) ($d['username'] ?? '')));
            $name = trim((string) ($d['display_name'] ?? ''));
            $email = strtolower(trim((string) ($d['email'] ?? '')));
            $password = (string) ($d['password'] ?? '');
            $workspace = trim((string) ($d['workspace'] ?? '')) ?: 'PMS';
            if (!preg_match('/^[a-z0-9_.-]{3,48}$/D', $username)) {
                throw new Denied('Usernames use 3–48 letters, numbers, dots, dashes or underscores.', 422);
            }
            if ($name === '' || mb_strlen($name) > 100 || mb_strlen($workspace) > 80) {
                throw new Denied('Enter your name (up to 100 characters) and a workspace name (up to 80).', 422);
            }
            if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
                throw new Denied('Enter a valid e-mail address.', 422);
            }
            if (strlen($password) < 12 || strlen($password) > 72) {
                throw new Denied('Use a password of 12 to 72 characters.', 422);
            }
            $id = $db->insert('users', [
                'username' => $username,
                'email' => $email ?: null,
                'display_name' => $name,
                'passhash' => password_hash($password, PASSWORD_DEFAULT),
                'role' => 'owner',
                'active' => 1,
                'version' => 1,
                'theme' => 'dark',
                'created_at' => Db::now(),
            ]);
            foreach (['workspace_name' => $workspace, 'accent' => '#08777a', 'wallpaper' => 'plain', 'opacity' => '88', 'blur' => '14'] as $k => $v) {
                $db->setSetting($k, $v);
            }
            $owner = new Workspace($db, $db->one('SELECT * FROM users WHERE id=?', [$id]));
            $board = $owner->action('boardCreate', ['name' => 'Welcome board', 'background' => Workspace::DEFAULT_BACKGROUND, 'visibility' => 'workspace']);
            $todo = (int) $db->val('SELECT id FROM lists WHERE board_id=? ORDER BY position LIMIT 1', [$board['id']]);
            foreach ([
                'Drag me to another list ✨',
                'Open a card to add labels, members, dates and checklists',
                'Type @username in a comment to notify a teammate',
            ] as $title) {
                $owner->action('cardCreate', ['list' => $todo, 'title' => $title]);
            }
            return ['ok' => true];
        });
    }

    public static function createToken(Db $db, int $userId, string $kind, int $ttl): string
    {
        $token = bin2hex(random_bytes(32));
        $db->run('UPDATE tokens SET used_at=? WHERE user_id=? AND kind=? AND used_at IS NULL', [Db::now(), $userId, $kind]);
        $db->insert('tokens', [
            'user_id' => $userId,
            'kind' => $kind,
            'token_hash' => hash('sha256', $token),
            'expires_at' => Db::now($ttl),
            'created_at' => Db::now(),
        ]);
        return $token;
    }

    /** Valid, unused token row joined with its user, or null. */
    public static function token(Db $db, string $token): ?array
    {
        if (!preg_match('/^[a-f0-9]{64}$/D', $token)) {
            return null;
        }
        return $db->one(
            "SELECT t.id AS token_id, t.kind, u.id, u.username, u.display_name, u.version FROM tokens t JOIN users u ON u.id=t.user_id
             WHERE t.token_hash=? AND t.used_at IS NULL AND t.expires_at>? AND u.active=1 AND t.kind IN ('reset','invite')",
            [hash('sha256', $token), Db::now()],
        );
    }

    public static function forgot(Db $db, array $d, string $ip): array
    {
        $db->tx(function () use ($db, $d, $ip) {
            if (!self::throttle($db, [hash('sha256', 'reset:' . $ip) => 8])) {
                return;
            }
            $name = strtolower(trim((string) ($d['username'] ?? '')));
            $user = $name === '' ? null : $db->one('SELECT * FROM users WHERE (username=? OR email=?) AND active=1', [$name, $name]);
            if ($user && !empty($user['email']) && Mailer::configured()) {
                $token = self::createToken($db, (int) $user['id'], 'reset', 3600);
                Notifier::queue(
                    $db,
                    (string) $user['email'],
                    'Reset your password',
                    'Hi ' . $user['display_name'] . ",\nSomeone asked to reset the password for your account (" . $user['username'] . ").\nIf that was you, choose a new password with the button below. The link expires in one hour.\nIf it was not you, you can ignore this e-mail.",
                    Env::appUrl() . '?reset=' . $token,
                    'Choose a new password',
                );
            }
        });
        return ['ok' => true];
    }

    public static function reset(Db $db, array $d): array
    {
        return $db->tx(function () use ($db, $d) {
            $row = self::token($db, (string) ($d['token'] ?? ''));
            if (!$row) {
                throw new Denied('This link has expired or was already used. Ask for a new one.', 422);
            }
            $password = (string) ($d['password'] ?? '');
            if (strlen($password) < 12 || strlen($password) > 72) {
                throw new Denied('Use a password of 12 to 72 characters.', 422);
            }
            $db->run('UPDATE users SET passhash=?, version=version+1 WHERE id=?', [password_hash($password, PASSWORD_DEFAULT), $row['id']]);
            $db->run('UPDATE tokens SET used_at=? WHERE user_id=? AND used_at IS NULL', [Db::now(), $row['id']]);
            return ['ok' => true, 'username' => $row['username']];
        });
    }
}
