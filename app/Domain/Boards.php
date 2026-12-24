<?php
declare(strict_types=1);

namespace Vx\Domain;

use Vx\Core\Db;

trait Boards
{
    private function validBackground(string $bg): bool
    {
        if (preg_match('/^c:#[0-9a-fA-F]{6}$/D', $bg)) {
            return true;
        }
        if (str_starts_with($bg, 'g:')) {
            return in_array(substr($bg, 2), Workspace::GRADIENTS, true);
        }
        if (str_starts_with($bg, 'i:')) {
            return in_array(substr($bg, 2), Workspace::IMAGES, true);
        }
        return false;
    }

    /** Queues an uploaded background image for deletion once the change commits. */
    private function forgetBackgroundImage(string $bg): void
    {
        if (preg_match('/^u:([a-f0-9]{32})$/D', $bg, $m)) {
            $this->pendingUnlinks[] = 'bg-' . $m[1];
        }
    }

    private function boardCreate(array $d): array
    {
        $name = $this->str($d, 'name', 120, true, 'Board title');
        $background = (string) ($d['background'] ?? Workspace::DEFAULT_BACKGROUND);
        $this->require($this->validBackground($background), 'Choose a valid background.', 422);
        $visibility = ($d['visibility'] ?? 'workspace') === 'private' ? 'private' : 'workspace';
        $now = Db::now();
        $id = $this->db->insert('boards', [
            'name' => $name,
            'description' => '',
            'background' => $background,
            'visibility' => $visibility,
            'closed' => 0,
            'revision' => 1,
            'created_by' => $this->uid,
            'created_at' => $now,
        ]);
        $this->db->insert('board_members', ['board_id' => $id, 'user_id' => $this->uid, 'role' => 'admin', 'added_at' => $now]);
        foreach (['green', 'yellow', 'orange', 'red', 'purple', 'blue'] as $color) {
            $this->db->insert('labels', ['board_id' => $id, 'name' => '', 'color' => $color]);
        }
        if (!isset($d['starter']) || $this->flag($d, 'starter')) {
            foreach (['To do', 'Doing', 'Done'] as $i => $list) {
                $this->db->insert('lists', [
                    'board_id' => $id,
                    'name' => $list,
                    'position' => ($i + 1) * Workspace::STEP,
                    'closed' => 0,
                    'created_at' => $now,
                ]);
            }
        }
        $this->log($id, null, 'board.create', ['name' => $name]);
        return ['id' => $id];
    }

    private function boardUpdate(array $d): array
    {
        $board = $this->manageBoard($this->int($d, 'board'));
        $values = [];
        if (array_key_exists('name', $d) || array_key_exists('description', $d)) {
            $this->need('board.edit');
        }
        if (array_key_exists('name', $d)) {
            $values['name'] = $this->str($d, 'name', 120, true, 'Board title');
            if ($values['name'] !== $board['name']) {
                $this->log((int) $board['id'], null, 'board.rename', ['from' => $board['name'], 'to' => $values['name']]);
            }
        }
        if (array_key_exists('description', $d)) {
            $values['description'] = $this->str($d, 'description', 20000);
        }
        if (array_key_exists('background', $d) && (string) $d['background'] !== $board['background']) {
            $this->need('board.background');
            // An uploaded image (u:) can only be set by uploading it; switching away removes the old file.
            $this->require($this->validBackground((string) $d['background']), 'Choose a valid background.', 422);
            $values['background'] = (string) $d['background'];
            $this->forgetBackgroundImage((string) $board['background']);
        }
        if (array_key_exists('visibility', $d)) {
            $this->need('board.visibility');
            $values['visibility'] = $d['visibility'] === 'private' ? 'private' : 'workspace';
        }
        $this->db->update('boards', $values, 'id=?', [$board['id']]);
        $this->touch((int) $board['id']);
        return ['id' => (int) $board['id']];
    }

    private function boardStar(array $d): array
    {
        $board = $this->viewBoard($this->int($d, 'board'));
        $star = $this->flag($d, 'starred');
        if ($this->db->one('SELECT 1 FROM board_prefs WHERE user_id=? AND board_id=?', [$this->uid, $board['id']])) {
            $this->db->run('UPDATE board_prefs SET starred=? WHERE user_id=? AND board_id=?', [$star, $this->uid, $board['id']]);
        } else {
            $this->db->insert('board_prefs', ['user_id' => $this->uid, 'board_id' => $board['id'], 'starred' => $star, 'viewed_at' => null]);
        }
        return ['starred' => $star];
    }

    private function boardClose(array $d): array
    {
        $board = $this->manageBoard($this->int($d, 'board'));
        $this->db->run('UPDATE boards SET closed=1 WHERE id=?', [$board['id']]);
        $this->log((int) $board['id'], null, 'board.close');
        return ['id' => (int) $board['id']];
    }

    private function boardReopen(array $d): array
    {
        $board = $this->manageBoard($this->int($d, 'board'), true);
        $this->db->run('UPDATE boards SET closed=0 WHERE id=?', [$board['id']]);
        $this->log((int) $board['id'], null, 'board.reopen');
        return ['id' => (int) $board['id']];
    }

    private function boardDelete(array $d): array
    {
        $board = $this->manageBoard($this->int($d, 'board'), true);
        $this->require((int) $board['closed'] === 1, 'Close the board before deleting it permanently.');
        $this->pendingUnlinks = array_merge($this->pendingUnlinks, $this->db->col(
            'SELECT a.storage_key FROM attachments a JOIN cards c ON c.id=a.card_id WHERE c.board_id=? AND a.storage_key IS NOT NULL',
            [$board['id']],
        ));
        $this->forgetBackgroundImage((string) $board['background']);
        $this->db->run('DELETE FROM boards WHERE id=?', [$board['id']]);
        return ['deleted' => true];
    }

    private function boardJoin(array $d): array
    {
        $board = $this->viewBoard($this->int($d, 'board'));
        $this->require($board['visibility'] === 'workspace' || $this->isAdmin(), 'This board is private.');
        if (!$this->db->one('SELECT 1 FROM board_members WHERE board_id=? AND user_id=?', [$board['id'], $this->uid])) {
            $this->db->insert('board_members', ['board_id' => $board['id'], 'user_id' => $this->uid, 'role' => 'member', 'added_at' => Db::now()]);
            $this->log((int) $board['id'], null, 'member.join', ['name' => $this->user['display_name']]);
        }
        return ['id' => (int) $board['id']];
    }

    private function adminCount(int $boardId): int
    {
        return (int) $this->db->val(
            "SELECT COUNT(*) FROM board_members m JOIN users u ON u.id=m.user_id WHERE m.board_id=? AND m.role='admin' AND u.active=1",
            [$boardId],
        );
    }

    private function boardLeave(array $d): array
    {
        $board = $this->viewBoard($this->int($d, 'board'));
        $role = $this->db->val('SELECT role FROM board_members WHERE board_id=? AND user_id=?', [$board['id'], $this->uid]);
        $this->require($role !== null, 'You are not a member of this board.');
        $this->require($role !== 'admin' || $this->adminCount((int) $board['id']) > 1, 'Make someone else a board admin before leaving.');
        $this->removeFromBoard((int) $board['id'], $this->uid);
        $this->log((int) $board['id'], null, 'member.leave', ['name' => $this->user['display_name']]);
        return ['left' => true];
    }

    private function removeFromBoard(int $boardId, int $userId): void
    {
        $this->db->run('DELETE FROM board_members WHERE board_id=? AND user_id=?', [$boardId, $userId]);
        $user = $this->db->one('SELECT * FROM users WHERE id=?', [$userId]);
        if ($user && !Notifier::canView($this->db, $user, $boardId)) {
            $this->db->run('DELETE FROM card_members WHERE user_id=? AND card_id IN (SELECT id FROM cards WHERE board_id=?)', [$userId, $boardId]);
            $this->db->run('DELETE FROM card_watchers WHERE user_id=? AND card_id IN (SELECT id FROM cards WHERE board_id=?)', [$userId, $boardId]);
        }
    }

    private function memberAdd(array $d): array
    {
        $board = $this->manageBoard($this->int($d, 'board'));
        $userId = $this->int($d, 'user');
        $user = $this->db->one('SELECT * FROM users WHERE id=? AND active=1', [$userId]);
        $this->require($user !== null, 'Choose an active workspace member.', 422);
        $role = (string) ($d['role'] ?? 'member');
        $role = in_array($role, ['admin', 'member', 'observer'], true) ? $role : 'member';
        if ($this->db->one('SELECT 1 FROM board_members WHERE board_id=? AND user_id=?', [$board['id'], $userId])) {
            $this->db->run('UPDATE board_members SET role=? WHERE board_id=? AND user_id=?', [$role, $board['id'], $userId]);
        } else {
            $this->db->insert('board_members', ['board_id' => $board['id'], 'user_id' => $userId, 'role' => $role, 'added_at' => Db::now()]);
            $this->log((int) $board['id'], null, 'member.add', ['name' => $user['display_name']]);
            Notifier::send(
                $this->db, $userId, $this->uid, 'board.add', 'assign',
                $this->user['display_name'] . ' added you to the board "' . $board['name'] . '"',
                (int) $board['id'], null,
            );
        }
        return ['ok' => true];
    }

    private function memberRole(array $d): array
    {
        $board = $this->manageBoard($this->int($d, 'board'));
        $userId = $this->int($d, 'user');
        $current = $this->db->val('SELECT role FROM board_members WHERE board_id=? AND user_id=?', [$board['id'], $userId]);
        $this->require($current !== null, 'That person is not on this board.', 404);
        $role = $d['role'] ?? '';
        $this->require(in_array($role, ['admin', 'member', 'observer'], true), 'Choose a board role.', 422);
        $this->require($current !== 'admin' || $role === 'admin' || $this->adminCount((int) $board['id']) > 1, 'A board needs at least one admin.');
        $this->db->run('UPDATE board_members SET role=? WHERE board_id=? AND user_id=?', [$role, $board['id'], $userId]);
        $this->touch((int) $board['id']);
        return ['ok' => true];
    }

    private function memberRemove(array $d): array
    {
        $board = $this->manageBoard($this->int($d, 'board'));
        $userId = $this->int($d, 'user');
        if ($userId !== $this->uid) {
            $this->need('board.share');
        }
        $current = $this->db->val('SELECT role FROM board_members WHERE board_id=? AND user_id=?', [$board['id'], $userId]);
        $this->require($current !== null, 'That person is not on this board.', 404);
        $this->require($current !== 'admin' || $this->adminCount((int) $board['id']) > 1, 'A board needs at least one admin.');
        $name = (string) $this->db->val('SELECT display_name FROM users WHERE id=?', [$userId]);
        $this->removeFromBoard((int) $board['id'], $userId);
        $this->log((int) $board['id'], null, 'member.remove', ['name' => $name]);
        return ['ok' => true];
    }

    private function labelCreate(array $d): array
    {
        $board = $this->editBoard($this->int($d, 'board'));
        $color = (string) ($d['color'] ?? '');
        $this->require(in_array($color, Workspace::LABEL_COLORS, true), 'Choose a label color.', 422);
        $id = $this->db->insert('labels', ['board_id' => $board['id'], 'name' => $this->str($d, 'name', 60), 'color' => $color]);
        $this->touch((int) $board['id']);
        return ['id' => $id];
    }

    private function label(int $id): array
    {
        $label = $this->db->one('SELECT * FROM labels WHERE id=?', [$id]);
        $this->require($label !== null, 'Label not found.', 404);
        $this->editBoard((int) $label['board_id']);
        return $label;
    }

    private function labelUpdate(array $d): array
    {
        $label = $this->label($this->int($d, 'label'));
        $color = (string) ($d['color'] ?? $label['color']);
        $this->require(in_array($color, Workspace::LABEL_COLORS, true), 'Choose a label color.', 422);
        $this->db->run('UPDATE labels SET name=?, color=? WHERE id=?', [$this->str($d, 'name', 60), $color, $label['id']]);
        $this->touch((int) $label['board_id']);
        return ['id' => (int) $label['id']];
    }

    private function labelDelete(array $d): array
    {
        $label = $this->label($this->int($d, 'label'));
        $this->db->run('DELETE FROM labels WHERE id=?', [$label['id']]);
        $this->touch((int) $label['board_id']);
        return ['ok' => true];
    }
}
