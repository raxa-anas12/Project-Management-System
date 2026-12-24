<?php
declare(strict_types=1);

namespace Vx\Domain;

/**
 * Workspace permissions, set by the owner.
 *
 * Everyone except the owner is checked. A person's permissions are built in two layers:
 *   1. a starting point: admins get every permission, members the "default member permissions"
 *      (Settings key perm_defaults). "Manage roles" starts off for both until the owner gives it.
 *   2. their own changes: the owner can give or take away single permissions per person
 *      (users.perms, a JSON map of key => true/false that only stores differences from 1).
 * Workspace roles (see Roles) are labels and name colours only: they never add permissions.
 * Board roles still apply on top: changing a background still needs board admin on that board.
 */
trait Permissions
{
    // The PERMISSIONS and OP_PERMS tables live in Workspace (constants in traits need PHP 8.2).

    private ?array $memberDefaultsCache = null;

    /** Every permission switched on. */
    public static function allPerms(): array
    {
        return array_fill_keys(array_keys(self::PERMISSIONS), true);
    }

    /** Keeps only known keys with true/false values. */
    public static function cleanPerms(mixed $map): array
    {
        $out = [];
        if (is_string($map)) {
            $map = json_decode($map, true);
        }
        if (!is_array($map)) {
            return $out;
        }
        foreach ($map as $key => $value) {
            if (isset(self::PERMISSIONS[$key])) {
                $out[$key] = $value === true || $value === 1 || $value === '1' || $value === 'true';
            }
        }
        return $out;
    }

    /** Everything on except the permissions that only the owner hands out (see PERMS_OFF_BY_DEFAULT). */
    public static function starterPerms(): array
    {
        $perms = self::allPerms();
        foreach (self::PERMS_OFF_BY_DEFAULT as $key) {
            $perms[$key] = false;
        }
        return $perms;
    }

    /** Default permissions for members (everything except "Manage roles" until the owner changes it). */
    public function memberDefaults(): array
    {
        return $this->memberDefaultsCache ??= array_merge(self::starterPerms(), self::cleanPerms($this->db->setting('perm_defaults', '')));
    }

    /** The starting point for a workspace role: admins everything (but Manage roles), members the defaults. */
    private function basePerms(string $role): array
    {
        return $role === 'member' ? $this->memberDefaults() : self::starterPerms();
    }

    /** What a person has before their own changes: admins everything, members the member defaults. */
    public function inheritedPerms(array $user): array
    {
        return $this->basePerms((string) $user['role']);
    }

    /** The permissions that apply to a user. */
    public function permsFor(array $user): array
    {
        if (($user['role'] ?? '') === 'owner') {
            return self::allPerms();
        }
        return array_merge($this->inheritedPerms($user), self::cleanPerms($user['perms'] ?? null));
    }

    public function can(string $perm): bool
    {
        return $this->permsFor($this->user)[$perm] ?? false;
    }

    public function need(string $perm): void
    {
        $label = self::PERMISSIONS[$perm][1] ?? $perm;
        $this->require($this->can($perm), 'You do not have permission to ' . mb_strtolower($label) . '. Ask the workspace owner.');
    }

    /** Called by action() before every write. */
    private function checkOpPerm(string $op): void
    {
        if (isset(self::OP_PERMS[$op])) {
            $this->need(self::OP_PERMS[$op]);
        }
    }

    /** Only the differences from what the person already has (starting point + roles) are stored. */
    private function overridesFor(array $base, array $wanted): ?string
    {
        $diff = [];
        foreach (self::cleanPerms($wanted) as $key => $on) {
            if ($base[$key] !== $on) {
                $diff[$key] = $on;
            }
        }
        return $diff ? json_encode($diff) : null;
    }

    // ------------------------------------------------------------- owner page

    /** Everything the owner's Permissions page needs. */
    public function permissionsAdmin(): array
    {
        $this->require($this->isOwner(), 'Only the workspace owner can manage permissions.');
        $catalog = [];
        foreach (self::PERMISSIONS as $key => [$group, $label, $hint]) {
            $catalog[] = ['key' => $key, 'group' => $group, 'label' => $label, 'hint' => $hint];
        }
        $people = [];
        foreach ($this->db->all("SELECT id, username, display_name, avatar, role, active, perms FROM users WHERE role<>'owner' ORDER BY active DESC, display_name") as $u) {
            $people[] = [
                'id' => (int) $u['id'],
                'username' => $u['username'],
                'display_name' => $u['display_name'],
                'avatar' => $u['avatar'],
                'role' => $u['role'],
                'active' => (int) $u['active'],
                'base' => $this->inheritedPerms($u),
                'overrides' => (object) self::cleanPerms($u['perms']),
                'effective' => $this->permsFor($u),
            ];
        }
        return ['catalog' => $catalog, 'defaults' => $this->memberDefaults(), 'people' => $people];
    }

    /** Saves the default member permissions. */
    private function permDefaults(array $d): array
    {
        $this->require($this->isOwner(), 'Only the workspace owner can manage permissions.');
        $defaults = array_merge(self::starterPerms(), self::cleanPerms($d['perms'] ?? []));
        $this->db->setSetting('perm_defaults', (string) json_encode($defaults));
        $this->memberDefaultsCache = null;
        return ['defaults' => $this->memberDefaults()];
    }

    /** Sets one person's permissions (perms: full key => bool map), or resets them to their role's defaults (perms: null). */
    private function userPerms(array $d): array
    {
        $this->require($this->isOwner(), 'Only the workspace owner can manage permissions.');
        $user = $this->db->one('SELECT * FROM users WHERE id=?', [$this->int($d, 'user')]);
        $this->require($user !== null, 'Member not found.', 404);
        $this->require($user['role'] !== 'owner', 'The owner always has every permission.', 422);
        $perms = $d['perms'] ?? null;
        $stored = is_array($perms) ? $this->overridesFor($this->inheritedPerms($user), $perms) : null;
        $this->db->run('UPDATE users SET perms=? WHERE id=?', [$stored, $user['id']]);
        $user['perms'] = $stored;
        return ['overrides' => (object) self::cleanPerms($stored), 'effective' => $this->permsFor($user)];
    }
}
