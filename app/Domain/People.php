<?php
declare(strict_types=1);

namespace Vx\Domain;

use Throwable;
use Vx\Core\Db;
use Vx\Core\Env;
use Vx\Core\Mailer;
use Vx\Core\Totp;

/** Workspace members, profiles, security and workspace settings. */
trait People
{
    public function assertSession(): void
    {
        $current = $this->db->one('SELECT * FROM users WHERE id=? AND active=1', [$this->uid]);
        $this->require($current !== null && (int) $current['version'] === (int) $this->user['version'], 'Your session has ended. Sign in again.', 401);
        $this->user = $current;
    }

    /** Directory every signed-in member can see (used for @mentions and adding people to boards). */
    public function members(): array
    {
        return array_map(
            fn(array $u) => self::publicPerson($u),
            $this->db->all("SELECT id, username, display_name, avatar, role, presence, status_emoji, status_text, status_until, last_seen FROM users WHERE active=1 ORDER BY display_name"),
        );
    }

    /** A custom status (mood emoji and/or text) that has not expired, or null. */
    public static function statusOf(array $u): ?array
    {
        $emoji = (string) ($u['status_emoji'] ?? '');
        $text = (string) ($u['status_text'] ?? '');
        if ($emoji === '' && $text === '') {
            return null;
        }
        $until = $u['status_until'] ?? null;
        if ($until && $until <= Db::now()) {
            return null;
        }
        return ['emoji' => $emoji, 'text' => $text, 'until' => $until];
    }

    /** online / away / busy / offline. Someone is online when the app talked to the server in the last 2.5 minutes. */
    public static function presenceOf(array $u): string
    {
        $chosen = (string) ($u['presence'] ?? 'auto');
        $seen = !empty($u['last_seen']) ? $u['last_seen'] >= Db::now(-150) : false;
        if ($chosen === 'invisible' || !$seen) {
            return 'offline';
        }
        return in_array($chosen, ['away', 'busy'], true) ? $chosen : 'online';
    }

    /** What anyone in the workspace may see about a person (the raw last-seen time stays private). */
    public static function publicPerson(array $u): array
    {
        $out = $u;
        $out['presence'] = self::presenceOf($u);
        $out['status'] = self::statusOf($u);
        unset($out['status_emoji'], $out['status_text'], $out['status_until'], $out['last_seen']);
        return $out;
    }

    public function users(): array
    {
        $this->require($this->isAdmin(), 'Only workspace admins can manage members.');
        return array_map(fn(array $u) => array_merge(self::publicPerson($u), ['last_seen' => $u['last_seen']]), $this->db->all(
            'SELECT u.id, u.username, u.email, u.display_name, u.avatar, u.role, u.active, u.created_at, u.last_seen,
                    u.presence, u.status_emoji, u.status_text, u.status_until,
                    CASE WHEN u.otp_secret IS NULL THEN 0 ELSE 1 END AS twofa,
                    (SELECT COUNT(*) FROM board_members m WHERE m.user_id=u.id) AS boards
             FROM users u ORDER BY u.active DESC, u.display_name',
        ));
    }

    /** A person's profile card: presence, mood/status, bio, roles and how many boards you share. */
    public function person(int $id): array
    {
        $user = $this->db->one(
            'SELECT id, username, display_name, avatar, role, bio, profile_color, presence, status_emoji, status_text, status_until, created_at, last_seen FROM users WHERE id=? AND active=1',
            [$id],
        );
        $this->require($user !== null, 'Member not found.', 404);
        $hidden = $user['presence'] === 'invisible' && $id !== $this->uid;
        $seen = $hidden ? null : $user['last_seen'];
        $out = self::publicPerson($user);
        $out['last_seen'] = $seen;
        $out['roles'] = array_map('intval', array_column($this->db->all('SELECT ur.role_id FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=? ORDER BY r.position, r.id', [$id]), 'role_id'));
        $out['shared'] = $id === $this->uid ? 0 : (int) $this->db->val(
            'SELECT COUNT(*) FROM board_members a JOIN board_members b ON a.board_id=b.board_id JOIN boards x ON x.id=a.board_id WHERE a.user_id=? AND b.user_id=? AND x.closed=0',
            [$id, $this->uid],
        );
        if ($id === $this->uid) {
            $out['chosen'] = $user['presence'];
        }
        return $out;
    }

    private function username(array $d): string
    {
        $username = strtolower($this->str($d, 'username', 48, true, 'Username'));
        $this->require((bool) preg_match('/^[a-z0-9_.-]{3,48}$/D', $username), 'Usernames use 3–48 letters, numbers, dots, dashes or underscores.', 422);
        return $username;
    }

    private function email(array $d, int $exceptId = 0): ?string
    {
        $email = strtolower($this->str($d, 'email', 190));
        if ($email === '') {
            return null;
        }
        $this->require((bool) filter_var($email, FILTER_VALIDATE_EMAIL), 'Enter a valid e-mail address.', 422);
        $this->require(!$this->db->one('SELECT id FROM users WHERE email=? AND id<>?', [$email, $exceptId]), 'That e-mail address is already in use.', 422);
        return $email;
    }

    private function newPassword(string $password): void
    {
        $this->require(strlen($password) >= 12 && strlen($password) <= 72, 'Use a password of 12 to 72 characters.', 422);
    }

    private function userCreate(array $d): array
    {
        $this->require($this->isAdmin(), 'Only workspace admins can add members.');
        $username = $this->username($d);
        $this->require(!$this->db->one('SELECT id FROM users WHERE username=?', [$username]), 'That username is already taken.', 422);
        $name = $this->str($d, 'display_name', 100, true, 'Full name');
        $email = $this->email($d);
        $role = ($d['role'] ?? 'member') === 'admin' ? 'admin' : 'member';
        $this->require($role === 'member' || $this->isOwner(), 'Only the workspace owner can add admins.');
        $password = (string) ($d['password'] ?? '');
        $invite = $password === '' || $this->flag($d, 'invite');
        if ($password !== '') {
            $this->newPassword($password);
        }
        if ($invite) {
            $this->require($email !== null, 'Add an e-mail address to send an invitation, or set a password.', 422);
            $this->require(Mailer::configured(), 'E-mail is not configured. Set a starting password instead.', 422);
        }
        $id = $this->db->insert('users', [
            'username' => $username,
            'email' => $email,
            'display_name' => $name,
            'passhash' => password_hash($password !== '' ? $password : bin2hex(random_bytes(32)), PASSWORD_DEFAULT),
            'role' => $role,
            'active' => 1,
            'version' => 1,
            'theme' => 'dark',
            'created_at' => Db::now(),
            // Only the owner sets permissions; everyone else's new members get the role's defaults.
            'perms' => $this->isOwner() && is_array($d['perms'] ?? null) ? $this->overridesFor($this->basePerms($role), $d['perms']) : null,
        ]);
        foreach (array_unique(array_map('intval', (array) ($d['boards'] ?? []))) as $boardId) {
            if ($this->db->one('SELECT id FROM boards WHERE id=?', [$boardId])) {
                $this->db->insert('board_members', ['board_id' => $boardId, 'user_id' => $id, 'role' => 'member', 'added_at' => Db::now()]);
            }
        }
        if ($invite) {
            $this->sendInvite($id);
        }
        return ['id' => $id, 'invited' => $invite];
    }

    private function sendInvite(int $userId): void
    {
        $user = $this->db->one('SELECT * FROM users WHERE id=?', [$userId]);
        $token = Auth::createToken($this->db, $userId, 'invite', 7 * 86400);
        $workspace = $this->db->setting('workspace_name', 'PMS');
        Notifier::queue(
            $this->db,
            (string) $user['email'],
            'You are invited to ' . $workspace,
            $this->user['display_name'] . ' invited you to join ' . $workspace . ".\nYour username is: " . $user['username'] . "\nChoose a password to get started. This link expires in 7 days.",
            Env::appUrl() . '?invite=' . $token,
            'Accept invitation',
        );
    }

    private function targetUser(array $d): array
    {
        $this->require($this->isAdmin(), 'Only workspace admins can manage members.');
        $user = $this->db->one('SELECT * FROM users WHERE id=?', [$this->int($d, 'user')]);
        $this->require($user !== null, 'Member not found.', 404);
        $this->require($user['role'] !== 'owner' || $this->isOwner(), 'Only the owner can change the owner account.');
        $this->require($user['role'] !== 'admin' || $this->isOwner() || (int) $user['id'] === $this->uid, 'Only the owner can change admins.');
        return $user;
    }

    private function userUpdate(array $d): array
    {
        $user = $this->targetUser($d);
        $values = [];
        if (array_key_exists('display_name', $d)) {
            $values['display_name'] = $this->str($d, 'display_name', 100, true, 'Full name');
        }
        if (array_key_exists('email', $d)) {
            $values['email'] = $this->email($d, (int) $user['id']);
        }
        if (array_key_exists('role', $d) && $d['role'] !== $user['role']) {
            $this->require($this->isOwner(), 'Only the owner can change workspace roles.');
            $this->require($user['role'] !== 'owner' && in_array($d['role'], ['admin', 'member'], true), 'Choose Admin or Member.', 422);
            $values['role'] = $d['role'];
            if ($d['role'] === 'admin' && empty($user['otp_secret'])) {
                // New admins enrol an authenticator at their next sign-in.
                $values['version'] = (int) $user['version'] + 1;
            }
        }
        $password = (string) ($d['password'] ?? '');
        if ($password !== '') {
            $this->newPassword($password);
            $values['passhash'] = password_hash($password, PASSWORD_DEFAULT);
            $values['version'] = (int) $user['version'] + 1;
        }
        $this->db->update('users', $values, 'id=?', [$user['id']]);
        return ['ok' => true];
    }

    private function userDeactivate(array $d): array
    {
        $user = $this->targetUser($d);
        $this->require((int) $user['id'] !== $this->uid, 'You cannot deactivate your own account.');
        $this->require($user['role'] !== 'owner', 'The owner account cannot be deactivated.');
        $this->db->run('UPDATE users SET active=0, version=version+1 WHERE id=?', [$user['id']]);
        return ['ok' => true];
    }

    private function userReactivate(array $d): array
    {
        $user = $this->targetUser($d);
        $this->db->run('UPDATE users SET active=1, version=version+1 WHERE id=?', [$user['id']]);
        return ['ok' => true];
    }

    private function userInvite(array $d): array
    {
        $user = $this->targetUser($d);
        $this->require(!empty($user['email']), 'Add an e-mail address for this member first.', 422);
        $this->require(Mailer::configured(), 'E-mail is not configured on the server.', 422);
        $this->sendInvite((int) $user['id']);
        return ['ok' => true];
    }

    private function profileUpdate(array $d): array
    {
        $values = [];
        if (array_key_exists('display_name', $d)) {
            $values['display_name'] = $this->str($d, 'display_name', 100, true, 'Full name');
        }
        if (array_key_exists('email', $d)) {
            $values['email'] = $this->email($d, $this->uid);
        }
        if (array_key_exists('bio', $d)) {
            $values['bio'] = $this->str($d, 'bio', 500);
        }
        if (array_key_exists('theme', $d)) {
            $values['theme'] = $d['theme'] === 'light' ? 'light' : 'dark';
        }
        if (array_key_exists('profile_color', $d)) {
            $color = strtolower(trim((string) $d['profile_color']));
            $values['profile_color'] = preg_match('/^#[0-9a-f]{6}$/', $color) ? $color : null;
        }
        foreach (Notifier::EMAIL_PREFS as $column) {
            if (array_key_exists($column, $d)) {
                $values[$column] = $this->flag($d, $column);
            }
        }
        if (array_key_exists('push_prefs', $d)) {
            $wanted = is_array($d['push_prefs']) ? $d['push_prefs'] : [];
            $values['push_prefs'] = implode(',', array_values(array_intersect(Notifier::PUSH_CATEGORIES, $wanted)));
        }
        $this->db->update('users', $values, 'id=?', [$this->uid]);
        return ['ok' => true];
    }

    /** Presence (auto, away, busy, invisible) and/or a custom status: a mood emoji, a short text and when to clear it. */
    private function statusSet(array $d): array
    {
        $values = [];
        if (array_key_exists('presence', $d)) {
            $values['presence'] = in_array($d['presence'], ['auto', 'away', 'busy', 'invisible'], true) ? $d['presence'] : 'auto';
        }
        if (array_key_exists('text', $d) || array_key_exists('emoji', $d)) {
            $text = $this->str($d, 'text', 80);
            $emoji = $this->emoji($d, 'emoji');
            $minutes = max(0, min(60 * 24 * 31, (int) ($d['minutes'] ?? 0)));
            $values['status_text'] = $text === '' ? null : $text;
            $values['status_emoji'] = $emoji;
            $values['status_until'] = ($text !== '' || $emoji) && $minutes > 0 ? Db::now($minutes * 60) : null;
        }
        if ($values) {
            $this->db->update('users', $values, 'id=?', [$this->uid]);
        }
        $me = array_merge($this->user, $values, ['last_seen' => Db::now()]);
        return ['presence' => self::presenceOf($me), 'chosen' => $me['presence'] ?? 'auto', 'status' => self::statusOf($me)];
    }

    private function passwordChange(array $d): array
    {
        $this->require(password_verify((string) ($d['current'] ?? ''), $this->user['passhash']), 'Your current password is incorrect.', 422);
        $password = (string) ($d['password'] ?? '');
        $this->newPassword($password);
        $version = (int) $this->user['version'] + 1;
        $this->db->run('UPDATE users SET passhash=?, version=? WHERE id=?', [password_hash($password, PASSWORD_DEFAULT), $version, $this->uid]);
        return ['ok' => true, '_version' => $version];
    }

    private function twofaStart(array $d): array
    {
        $secret = Totp::secret();
        $_SESSION['twofa_pending'] = $secret;
        return ['secret' => $secret, 'uri' => Totp::uri($secret, $this->user['username'], $this->db->setting('workspace_name', 'PMS'))];
    }

    private function twofaEnable(array $d): array
    {
        $secret = (string) ($_SESSION['twofa_pending'] ?? '');
        $this->require($secret !== '', 'Start the authenticator setup again.', 422);
        $step = Totp::verify($secret, (string) ($d['code'] ?? ''));
        $this->require($step !== null, 'That code did not match. Check the time on your phone and try again.', 422);
        $this->db->run('UPDATE users SET otp_secret=?, otp_last=? WHERE id=?', [$secret, $step, $this->uid]);
        unset($_SESSION['twofa_pending']);
        return ['ok' => true];
    }

    private function twofaDisable(array $d): array
    {
        $this->require(!$this->isAdmin(), 'Two-step sign-in is required for owners and admins.');
        $this->require(password_verify((string) ($d['password'] ?? ''), $this->user['passhash']), 'Your password is incorrect.', 422);
        $this->db->run('UPDATE users SET otp_secret=NULL, otp_last=0 WHERE id=?', [$this->uid]);
        return ['ok' => true];
    }

    public function setAvatar(string $key): void
    {
        $old = $this->db->tx(function () use ($key) {
            $this->assertSession();
            $old = $this->user['avatar'];
            $this->db->run('UPDATE users SET avatar=? WHERE id=?', [$key, $this->uid]);
            return $old;
        });
        Workspace::unlinkUpload($old);
    }

    private function settingsUpdate(array $d): array
    {
        $this->require($this->isAdmin(), 'Only workspace admins can change workspace settings.');
        if (array_key_exists('name', $d)) {
            $this->db->setSetting('workspace_name', $this->str($d, 'name', 80, true, 'Workspace name'));
        }
        if (array_key_exists('accent', $d)) {
            $this->require((bool) preg_match('/^#[0-9a-fA-F]{6}$/D', (string) $d['accent']), 'Choose a six-digit hex accent color.', 422);
            $this->db->setSetting('accent', strtolower((string) $d['accent']));
        }
        if (array_key_exists('wallpaper', $d)) {
            $this->require(in_array($d['wallpaper'], ['plain', 'stars', 'mist'], true), 'Choose a wallpaper.', 422);
            $this->db->setSetting('wallpaper', (string) $d['wallpaper']);
        }
        if (array_key_exists('opacity', $d)) {
            $this->db->setSetting('opacity', (string) max(45, min(100, $this->int($d, 'opacity'))));
        }
        if (array_key_exists('blur', $d)) {
            $this->db->setSetting('blur', (string) max(0, min(30, $this->int($d, 'blur'))));
        }
        return $this->workspaceSettings();
    }

    /**
     * Makes an uploaded image (already saved as uploads/<kind>-<key>) the workspace logo or favicon,
     * replacing (and deleting) the previous one. Owner only.
     */
    public function setBrandImage(string $kind, string $key): void
    {
        $this->require(isset(Workspace::BRAND_IMAGES[$kind]), 'Unknown image.', 422);
        $this->require((bool) preg_match('/^[a-f0-9]{32}$/D', $key), 'Invalid image.', 422);
        $old = $this->db->tx(function () use ($kind, $key) {
            $this->assertSession();
            $this->require($this->isOwner(), "Only the workspace owner can change the $kind.");
            $old = Workspace::brandKey($this->db, $kind);
            $this->db->setSetting($kind, $key);
            return $old;
        });
        if ($old !== '' && $old !== $key) {
            Workspace::unlinkUpload($kind . '-' . $old);
        }
    }

    public function setLogo(string $key): void
    {
        $this->setBrandImage('logo', $key);
    }

    public function setFavicon(string $key): void
    {
        $this->setBrandImage('favicon', $key);
    }

    private function removeBrandImage(string $kind): array
    {
        $this->require($this->isOwner(), "Only the workspace owner can change the $kind.");
        $old = Workspace::brandKey($this->db, $kind);
        $this->db->setSetting($kind, '');
        if ($old !== '') {
            $this->pendingUnlinks[] = $kind . '-' . $old;
        }
        return $this->workspaceSettings();
    }

    /** Removes the workspace logo; the app goes back to showing the "PMS" text. Owner only. */
    private function logoRemove(array $d): array
    {
        return $this->removeBrandImage('logo');
    }

    /** Removes the workspace favicon; the tab shows the logo again, or the PMS icon. Owner only. */
    private function faviconRemove(array $d): array
    {
        return $this->removeBrandImage('favicon');
    }

    private function mailTest(array $d): array
    {
        $this->require($this->isAdmin(), 'Only workspace admins can send a test e-mail.');
        $this->require(Mailer::configured(), 'Set MAIL_HOST, MAIL_PORT, MAIL_USERNAME, MAIL_PASSWORD and MAIL_FROM in .env first.', 422);
        $this->require(!empty($this->user['email']), 'Add your e-mail address in your profile first.', 422);
        try {
            Mailer::send(
                (string) $this->user['email'],
                'Test e-mail from PMS',
                "E-mail delivery works.\n\nSent " . gmdate('Y-m-d H:i') . ' UTC.',
                '<p style="font-family:Segoe UI,Arial,sans-serif">E-mail delivery works. ✓</p>',
            );
        } catch (Throwable $e) {
            throw new Denied('Sending failed: ' . $e->getMessage(), 422);
        }
        return ['sent' => true, 'to' => $this->user['email']];
    }
}
