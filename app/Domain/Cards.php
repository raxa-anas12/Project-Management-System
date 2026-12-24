<?php
declare(strict_types=1);

namespace Vx\Domain;

use Vx\Core\Db;

trait Cards
{
    private function cardSlot(int $listId, int $index, int $exclude = 0): float
    {
        $sql = 'FROM cards WHERE list_id=? AND closed=0 AND id<>? ORDER BY position, id';
        $slot = Workspace::slot($this->db->col("SELECT position $sql", [$listId, $exclude]), $index);
        if ($slot === null) {
            $ids = $this->db->col("SELECT id $sql", [$listId, $exclude]);
            foreach ($ids as $i => $id) {
                $this->db->run('UPDATE cards SET position=? WHERE id=?', [($i + 1) * Workspace::STEP, $id]);
            }
            $slot = Workspace::slot(array_map(fn($i) => ($i + 1) * Workspace::STEP, array_keys($ids)), $index);
        }
        return (float) $slot;
    }

    private function openList(int $listId): array
    {
        $list = $this->listRow($listId);
        $this->require(!(int) $list['closed'], 'That list is archived.', 422);
        $board = $this->editBoard((int) $list['board_id']);
        $list['board_name'] = $board['name'];
        return $list;
    }

    private function cardCreate(array $d): array
    {
        $list = $this->openList($this->int($d, 'list'));
        $title = $this->str($d, 'title', 255, true, 'Card title');
        $count = (int) $this->db->val('SELECT COUNT(*) FROM cards WHERE list_id=? AND closed=0', [$list['id']]);
        $index = ($d['index'] ?? null) === 'top' ? 0 : (isset($d['index']) ? $this->int($d, 'index') : $count);
        $now = Db::now();
        $id = $this->db->insert('cards', [
            'board_id' => $list['board_id'],
            'list_id' => $list['id'],
            'title' => $title,
            'description' => '',
            'position' => $this->cardSlot((int) $list['id'], $index),
            'due_complete' => 0,
            'reminded' => 0,
            'closed' => 0,
            'created_by' => $this->uid,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        $this->log((int) $list['board_id'], $id, 'card.create', ['title' => $title, 'list' => $list['name']]);
        return ['id' => $id];
    }

    private function cardUpdate(array $d): array
    {
        $card = $this->editCard($this->int($d, 'card'));
        $id = (int) $card['id'];
        $board = (int) $card['board_id'];
        $values = [];
        if (array_key_exists('title', $d)) {
            $values['title'] = $this->str($d, 'title', 255, true, 'Card title');
            if ($values['title'] !== $card['title']) {
                $this->log($board, $id, 'card.rename', ['from' => $card['title'], 'to' => $values['title']]);
            }
        }
        if (array_key_exists('description', $d)) {
            $values['description'] = $this->str($d, 'description', 50000);
            if ($values['description'] !== (string) $card['description']) {
                $this->log($board, $id, 'card.desc', ['title' => $card['title']]);
            }
        }
        if (array_key_exists('start_at', $d)) {
            $values['start_at'] = $this->date($d, 'start_at');
        }
        if (array_key_exists('due_at', $d)) {
            $values['due_at'] = $this->date($d, 'due_at');
            if ($values['due_at'] !== $card['due_at']) {
                $values['reminded'] = 0;
                $this->log($board, $id, 'card.due', ['title' => $card['title'], 'due' => $values['due_at']]);
                if ($values['due_at']) {
                    $this->notifyCard($card, 'card.due', 'due', $this->user['display_name'] . ' set "' . $card['title'] . '" to be due ' . gmdate('M j, Y H:i', strtotime($values['due_at'] . ' UTC')) . ' UTC');
                }
            }
        }
        if (array_key_exists('due_complete', $d)) {
            $values['due_complete'] = $this->flag($d, 'due_complete');
            if ($values['due_complete'] !== (int) $card['due_complete']) {
                $this->log($board, $id, $values['due_complete'] ? 'card.complete' : 'card.incomplete', ['title' => $card['title']]);
                if ($values['due_complete']) {
                    $this->notifyCard($card, 'card.complete', 'moves', $this->user['display_name'] . ' marked "' . $card['title'] . '" as complete');
                }
            }
        }
        if (array_key_exists('cover', $d)) {
            $cover = (string) $d['cover'];
            if ($cover === '') {
                $values['cover'] = null;
            } elseif (preg_match('/^c:([a-z]+)$/D', $cover, $m)) {
                $this->require(in_array($m[1], Workspace::LABEL_COLORS, true), 'Choose a cover color.', 422);
                $values['cover'] = $cover;
            } elseif (preg_match('/^a:(\d+)$/D', $cover, $m)) {
                $this->require(
                    (bool) $this->db->one("SELECT 1 FROM attachments WHERE id=? AND card_id=? AND storage_key IS NOT NULL AND mime IN ('image/jpeg','image/png','image/webp','image/gif')", [(int) $m[1], $id]),
                    'Choose an image attached to this card.',
                    422,
                );
                $values['cover'] = $cover;
            } else {
                throw new Denied('Choose a valid cover.', 422);
            }
        }
        $values['updated_at'] = Db::now();
        $this->db->update('cards', $values, 'id=?', [$id]);
        $this->touch($board);
        return ['id' => $id];
    }

    private function cardMove(array $d): array
    {
        $card = $this->editCard($this->int($d, 'card'));
        $list = $this->openList($this->int($d, 'list'));
        $id = (int) $card['id'];
        $fromBoard = (int) $card['board_id'];
        $toBoard = (int) $list['board_id'];
        $position = $this->cardSlot((int) $list['id'], $this->int($d, 'index'), $id);
        $this->db->run('UPDATE cards SET list_id=?, board_id=?, position=?, updated_at=? WHERE id=?', [$list['id'], $toBoard, $position, Db::now(), $id]);
        if ($fromBoard !== $toBoard) {
            $this->rehomeCards([$id], $fromBoard, $toBoard);
            $this->log($fromBoard, null, 'card.moveOut', ['title' => $card['title'], 'board' => $list['board_name']]);
            $this->log($toBoard, $id, 'card.moveIn', ['title' => $card['title'], 'board' => $card['board_name'], 'list' => $list['name']]);
            $card['board_id'] = $toBoard;
            $this->notifyCard($card, 'card.move', 'moves', $this->user['display_name'] . ' moved "' . $card['title'] . '" to ' . $list['board_name'] . ' › ' . $list['name']);
        } elseif ((int) $list['id'] !== (int) $card['list_id']) {
            $this->log($fromBoard, $id, 'card.move', ['title' => $card['title'], 'from' => $card['list_name'], 'to' => $list['name']]);
            $this->notifyCard($card, 'card.move', 'moves', $this->user['display_name'] . ' moved "' . $card['title'] . '" from ' . $card['list_name'] . ' to ' . $list['name']);
        } else {
            $this->touch($fromBoard);
        }
        return ['id' => $id, 'position' => $position];
    }

    /** After cards change board: map labels by name+color, drop members who cannot see the new board. */
    private function rehomeCards(array $cardIds, int $fromBoard, int $toBoard): void
    {
        if (!$cardIds) {
            return;
        }
        $in = Db::in($cardIds);
        $rows = $this->db->all("SELECT cl.card_id, l.id, l.name, l.color FROM card_labels cl JOIN labels l ON l.id=cl.label_id WHERE cl.card_id IN ($in) AND l.board_id<>?", [...$cardIds, $toBoard]);
        foreach ($rows as $row) {
            $target = $this->db->val('SELECT id FROM labels WHERE board_id=? AND name=? AND color=? ORDER BY id LIMIT 1', [$toBoard, $row['name'], $row['color']]);
            if (!$target) {
                $target = $this->db->insert('labels', ['board_id' => $toBoard, 'name' => $row['name'], 'color' => $row['color']]);
            }
            $this->db->run('DELETE FROM card_labels WHERE card_id=? AND label_id=?', [$row['card_id'], $row['id']]);
            if (!$this->db->one('SELECT 1 FROM card_labels WHERE card_id=? AND label_id=?', [$row['card_id'], $target])) {
                $this->db->insert('card_labels', ['card_id' => $row['card_id'], 'label_id' => $target]);
            }
        }
        foreach (['card_members', 'card_watchers'] as $table) {
            $this->db->run(
                "DELETE FROM $table WHERE card_id IN ($in) AND user_id NOT IN (SELECT user_id FROM board_members WHERE board_id=?)
                 AND user_id NOT IN (SELECT id FROM users WHERE role IN ('owner','admin'))",
                [...$cardIds, $toBoard],
            );
        }
        $this->touch($fromBoard);
        $this->touch($toBoard);
    }

    private function cardCopy(array $d): array
    {
        $source = $this->viewCard($this->int($d, 'card'));
        $list = $this->openList($this->int($d, 'list'));
        $title = $this->str($d, 'title', 255, true, 'Card title');
        $now = Db::now();
        $id = $this->db->insert('cards', [
            'board_id' => $list['board_id'],
            'list_id' => $list['id'],
            'title' => $title,
            'description' => $source['description'],
            'position' => $this->cardSlot((int) $list['id'], $this->int($d, 'index')),
            'start_at' => $source['start_at'],
            'due_at' => $source['due_at'],
            'due_complete' => 0,
            'reminded' => 0,
            'cover' => str_starts_with((string) $source['cover'], 'c:') ? $source['cover'] : null,
            'closed' => 0,
            'created_by' => $this->uid,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        if (!isset($d['labels']) || $this->flag($d, 'labels')) {
            foreach ($this->db->col('SELECT label_id FROM card_labels WHERE card_id=?', [$source['id']]) as $label) {
                $this->db->insert('card_labels', ['card_id' => $id, 'label_id' => $label]);
            }
        }
        if (!isset($d['members']) || $this->flag($d, 'members')) {
            foreach ($this->db->col('SELECT user_id FROM card_members WHERE card_id=?', [$source['id']]) as $member) {
                $this->db->insert('card_members', ['card_id' => $id, 'user_id' => $member]);
            }
        }
        if (!isset($d['checklists']) || $this->flag($d, 'checklists')) {
            foreach ($this->db->all('SELECT * FROM checklists WHERE card_id=? ORDER BY position, id', [$source['id']]) as $checklist) {
                $newList = $this->db->insert('checklists', ['card_id' => $id, 'title' => $checklist['title'], 'position' => $checklist['position']]);
                foreach ($this->db->all('SELECT * FROM checklist_items WHERE checklist_id=? ORDER BY position, id', [$checklist['id']]) as $item) {
                    $this->db->insert('checklist_items', ['checklist_id' => $newList, 'text' => $item['text'], 'done' => 0, 'position' => $item['position']]);
                }
            }
        }
        if ((int) $list['board_id'] !== (int) $source['board_id']) {
            $this->rehomeCards([$id], (int) $source['board_id'], (int) $list['board_id']);
        }
        $this->log((int) $list['board_id'], $id, 'card.copy', ['title' => $title, 'source' => $source['title']]);
        return ['id' => $id];
    }

    private function cardArchive(array $d): array
    {
        $card = $this->editCard($this->int($d, 'card'));
        $this->db->run('UPDATE cards SET closed=1, updated_at=? WHERE id=?', [Db::now(), $card['id']]);
        $this->log((int) $card['board_id'], (int) $card['id'], 'card.archive', ['title' => $card['title']]);
        $this->notifyCard($card, 'card.archive', 'moves', $this->user['display_name'] . ' archived "' . $card['title'] . '"');
        return ['id' => (int) $card['id']];
    }

    private function cardRestore(array $d): array
    {
        $card = $this->editCard($this->int($d, 'card'), true);
        $this->require(!(int) $card['list_closed'], 'Its list "' . $card['list_name'] . '" is archived. Restore the list first.', 422);
        $this->db->run('UPDATE cards SET closed=0, updated_at=? WHERE id=?', [Db::now(), $card['id']]);
        $this->log((int) $card['board_id'], (int) $card['id'], 'card.restore', ['title' => $card['title']]);
        return ['id' => (int) $card['id']];
    }

    private function cardDelete(array $d): array
    {
        $card = $this->editCard($this->int($d, 'card'), true);
        $this->require((int) $card['closed'] === 1, 'Archive the card before deleting it.', 422);
        $this->pendingUnlinks = array_merge(
            $this->pendingUnlinks,
            $this->db->col('SELECT storage_key FROM attachments WHERE card_id=? AND storage_key IS NOT NULL', [$card['id']]),
        );
        $this->db->run('DELETE FROM cards WHERE id=?', [$card['id']]);
        $this->log((int) $card['board_id'], null, 'card.delete', ['title' => $card['title']]);
        return ['deleted' => true];
    }

    private function cardLabel(array $d): array
    {
        $card = $this->editCard($this->int($d, 'card'));
        $label = $this->int($d, 'label');
        $this->require((bool) $this->db->one('SELECT 1 FROM labels WHERE id=? AND board_id=?', [$label, $card['board_id']]), 'Label not found.', 404);
        $this->db->run('DELETE FROM card_labels WHERE card_id=? AND label_id=?', [$card['id'], $label]);
        if ($this->flag($d, 'on')) {
            $this->db->insert('card_labels', ['card_id' => $card['id'], 'label_id' => $label]);
        }
        $this->db->run('UPDATE cards SET updated_at=? WHERE id=?', [Db::now(), $card['id']]);
        $this->touch((int) $card['board_id']);
        return ['ok' => true];
    }

    private function cardMember(array $d): array
    {
        $card = $this->editCard($this->int($d, 'card'));
        $userId = $this->int($d, 'user');
        $user = $this->db->one('SELECT * FROM users WHERE id=? AND active=1', [$userId]);
        $this->require($user !== null, 'Choose an active member.', 422);
        $onBoard = (bool) $this->db->one('SELECT 1 FROM board_members WHERE board_id=? AND user_id=?', [$card['board_id'], $userId]);
        $exists = (bool) $this->db->one('SELECT 1 FROM card_members WHERE card_id=? AND user_id=?', [$card['id'], $userId]);
        if ($this->flag($d, 'on')) {
            $this->require($onBoard || in_array($user['role'], ['owner', 'admin'], true), 'Add this person to the board first.', 422);
            if (!$exists) {
                $this->db->insert('card_members', ['card_id' => $card['id'], 'user_id' => $userId]);
                $this->log((int) $card['board_id'], (int) $card['id'], 'card.memberAdd', ['title' => $card['title'], 'name' => $user['display_name'], 'self' => $userId === $this->uid]);
                Notifier::send(
                    $this->db, $userId, $this->uid, 'card.member', 'assign',
                    $this->user['display_name'] . ' added you to "' . $card['title'] . '" on ' . $card['board_name'],
                    (int) $card['board_id'], (int) $card['id'],
                );
            }
        } elseif ($exists) {
            $this->db->run('DELETE FROM card_members WHERE card_id=? AND user_id=?', [$card['id'], $userId]);
            $this->log((int) $card['board_id'], (int) $card['id'], 'card.memberRemove', ['title' => $card['title'], 'name' => $user['display_name'], 'self' => $userId === $this->uid]);
            Notifier::send(
                $this->db, $userId, $this->uid, 'card.member', 'assign',
                $this->user['display_name'] . ' removed you from "' . $card['title'] . '"',
                (int) $card['board_id'], (int) $card['id'],
            );
        }
        return ['ok' => true];
    }

    private function cardWatch(array $d): array
    {
        $card = $this->viewCard($this->int($d, 'card'));
        $this->db->run('DELETE FROM card_watchers WHERE card_id=? AND user_id=?', [$card['id'], $this->uid]);
        $on = $this->flag($d, 'on');
        if ($on) {
            $this->db->insert('card_watchers', ['card_id' => $card['id'], 'user_id' => $this->uid]);
        }
        $this->touch((int) $card['board_id']);
        return ['watching' => (bool) $on];
    }
}
