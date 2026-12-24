<?php
declare(strict_types=1);

namespace Vx\Domain;

use Vx\Core\Db;

/**
 * Workspace roles: named, coloured groups that people can have several of, like Discord roles.
 *
 * Roles are labels only: they never add or take away permissions (the owner sets those per person
 * on the Permissions page). The highest role (lowest position) colours the person's name. Managing
 * roles needs the "roles.manage" permission, which only the owner has until they give it to someone.
 * The roles.perms column is left in place from older versions but is no longer read or written.
 */
trait Roles
{
    /** Role names and colours plus who has which role. Every signed-in person gets this (name colours, profile cards). */
    public function roleDirectory(): array
    {
        $roles = array_map(
            fn(array $r) => ['id' => (int) $r['id'], 'name' => $r['name'], 'color' => $r['color'], 'icon' => $r['icon'], 'position' => (int) $r['position']],
            $this->db->all('SELECT id, name, color, icon, position FROM roles ORDER BY position, id'),
        );
        $map = [];
        foreach ($this->db->all('SELECT ur.user_id, ur.role_id FROM user_roles ur JOIN roles r ON r.id=ur.role_id ORDER BY r.position, r.id') as $row) {
            $map[(int) $row['user_id']][] = (int) $row['role_id'];
        }
        return ['roles' => $roles, 'roleMap' => (object) $map, 'rolesRev' => $this->rolesRev()];
    }

    public function rolesRev(): int
    {
        return (int) $this->db->setting('roles_rev', '0');
    }

    /** Everything the Roles page needs. */
    public function rolesAdmin(): array
    {
        $this->need('roles.manage');
        $members = [];
        foreach ($this->db->all('SELECT role_id, user_id FROM user_roles') as $row) {
            $members[(int) $row['role_id']][] = (int) $row['user_id'];
        }
        $roles = [];
        foreach ($this->db->all('SELECT * FROM roles ORDER BY position, id') as $r) {
            $roles[] = [
                'id' => (int) $r['id'],
                'name' => $r['name'],
                'color' => $r['color'],
                'icon' => $r['icon'],
                'position' => (int) $r['position'],
                'members' => $members[(int) $r['id']] ?? [],
            ];
        }
        $people = $this->db->all("SELECT id, username, display_name, avatar, role FROM users WHERE active=1 ORDER BY display_name");
        return [
            'roles' => $roles,
            'people' => $people,
            'owner' => $this->isOwner(),
        ];
    }

    private function roleRow(array $d): array
    {
        $role = $this->db->one('SELECT * FROM roles WHERE id=?', [$this->int($d, 'role')]);
        $this->require($role !== null, 'Role not found.', 404);
        return $role;
    }

    private function roleName(array $d, int $exceptId = 0): string
    {
        $name = $this->str($d, 'name', 40, true, 'Role name');
        $taken = $this->db->val('SELECT id FROM roles WHERE LOWER(name)=LOWER(?) AND id<>?', [$name, $exceptId]);
        $this->require(!$taken, 'There is already a role called "' . $name . '".', 422);
        return $name;
    }

    private static function roleColor(array $d): string
    {
        $color = strtolower(trim((string) ($d['color'] ?? '')));
        return preg_match('/^#[0-9a-f]{6}$/', $color) ? $color : '#99a1b3';
    }

    /** A short emoji (or nothing). Shown escaped, but kept small and free of markup characters anyway. */
    private function emoji(array $d, string $key): ?string
    {
        $value = trim((string) ($d[$key] ?? ''));
        if ($value === '') {
            return null;
        }
        $this->require(strlen($value) <= 16 && mb_strlen($value) <= 8 && !preg_match('/[<>"\'&\s]/', $value), 'Choose a single emoji.', 422);
        return $value;
    }

    private function bumpRoles(): void
    {
        $this->db->setSetting('roles_rev', (string) ($this->rolesRev() + 1));
    }

    private function roleCreate(array $d): array
    {
        $this->require((int) $this->db->val('SELECT COUNT(*) FROM roles') < 60, 'A workspace can have up to 60 roles.', 422);
        $id = $this->db->insert('roles', [
            'name' => $this->roleName($d),
            'color' => self::roleColor($d),
            'icon' => $this->emoji($d, 'icon'),
            'position' => (int) $this->db->val('SELECT COALESCE(MAX(position), -1) FROM roles') + 1,
            'perms' => '[]',
            'created_at' => Db::now(),
        ]);
        $this->bumpRoles();
        return ['id' => $id];
    }

    private function roleUpdate(array $d): array
    {
        $role = $this->roleRow($d);
        $values = [];
        if (array_key_exists('name', $d)) {
            $values['name'] = $this->roleName($d, (int) $role['id']);
        }
        if (array_key_exists('color', $d)) {
            $values['color'] = self::roleColor($d);
        }
        if (array_key_exists('icon', $d)) {
            $values['icon'] = $this->emoji($d, 'icon');
        }
        if ($values) {
            $this->db->update('roles', $values, 'id=?', [$role['id']]);
            $this->bumpRoles();
        }
        return ['ok' => true];
    }

    private function roleDelete(array $d): array
    {
        $role = $this->roleRow($d);
        $this->db->run('DELETE FROM user_roles WHERE role_id=?', [$role['id']]);
        $this->db->run('DELETE FROM roles WHERE id=?', [$role['id']]);
        $this->bumpRoles();
        return ['ok' => true];
    }

    /** New order, highest role first. Roles left out keep their place after the listed ones. */
    private function roleOrder(array $d): array
    {
        $ids = array_values(array_unique(array_map('intval', is_array($d['roles'] ?? null) ? $d['roles'] : [])));
        $all = array_map('intval', array_column($this->db->all('SELECT id FROM roles ORDER BY position, id'), 'id'));
        $order = array_merge(array_values(array_intersect($ids, $all)), array_values(array_diff($all, $ids)));
        foreach ($order as $i => $id) {
            $this->db->run('UPDATE roles SET position=? WHERE id=?', [$i, $id]);
        }
        $this->bumpRoles();
        return ['ok' => true];
    }

    /** Gives a role to someone (on=1) or takes it away (on=0). */
    private function roleAssign(array $d): array
    {
        $role = $this->roleRow($d);
        $user = $this->db->one('SELECT id, display_name FROM users WHERE id=? AND active=1', [$this->int($d, 'user')]);
        $this->require($user !== null, 'Member not found.', 404);
        $has = (bool) $this->db->val('SELECT 1 FROM user_roles WHERE user_id=? AND role_id=?', [$user['id'], $role['id']]);
        $on = !empty($d['on']);
        if ($on && !$has) {
            $this->db->insert('user_roles', ['user_id' => $user['id'], 'role_id' => $role['id'], 'added_at' => Db::now()]);
            Notifier::send($this->db, (int) $user['id'], $this->uid, 'role.add', 'assign', $this->user['display_name'] . ' gave you the "' . $role['name'] . '" role', null, null);
        } elseif (!$on && $has) {
            $this->db->run('DELETE FROM user_roles WHERE user_id=? AND role_id=?', [$user['id'], $role['id']]);
        }
        $this->bumpRoles();
        return ['ok' => true];
    }
}
