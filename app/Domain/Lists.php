<?php
declare(strict_types=1);

namespace Vx\Domain;

use Vx\Core\Db;

trait Lists
{
    private function listRow(int $id): array
    {
        $list = $this->db->one('SELECT * FROM lists WHERE id=?', [$id]);
        $this->require($list !== null, 'This list is unavailable.', 404);
        return $list;
    }

    /** Position for a list at $index on a board, renumbering when the gaps get too small. */
    private function listSlot(int $boardId, int $index, int $exclude = 0): float
    {
        $positions = $this->db->col('SELECT position FROM lists WHERE board_id=? AND closed=0 AND id<>? ORDER BY position, id', [$boardId, $exclude]);
        $slot = Workspace::slot($positions, $index);
        if ($slot === null) {
            $ids = $this->db->col('SELECT id FROM lists WHERE board_id=? AND closed=0 AND id<>? ORDER BY position, id', [$boardId, $exclude]);
            foreach ($ids as $i => $id) {
                $this->db->run('UPDATE lists SET position=? WHERE id=?', [($i + 1) * Workspace::STEP, $id]);
            }
            $slot = Workspace::slot(array_map(fn($i) => ($i + 1) * Workspace::STEP, array_keys($ids)), $index);
        }
        return (float) $slot;
    }

    private function listCreate(array $d): array
    {
        $board = $this->editBoard($this->int($d, 'board'));
        $name = $this->str($d, 'name', 160, true, 'List name');
        $count = (int) $this->db->val('SELECT COUNT(*) FROM lists WHERE board_id=? AND closed=0', [$board['id']]);
        $index = isset($d['index']) ? $this->int($d, 'index') : $count;
        $id = $this->db->insert('lists', [
            'board_id' => $board['id'],
            'name' => $name,
            'position' => $this->listSlot((int) $board['id'], $index),
            'closed' => 0,
            'created_at' => Db::now(),
        ]);
        $this->log((int) $board['id'], null, 'list.create', ['name' => $name]);
        return ['id' => $id];
    }

    private function listUpdate(array $d): array
    {
        $list = $this->listRow($this->int($d, 'list'));
        $this->editBoard((int) $list['board_id']);
        $name = $this->str($d, 'name', 160, true, 'List name');
        $this->db->run('UPDATE lists SET name=? WHERE id=?', [$name, $list['id']]);
        if ($name !== $list['name']) {
            $this->log((int) $list['board_id'], null, 'list.rename', ['from' => $list['name'], 'to' => $name]);
        }
        return ['id' => (int) $list['id']];
    }

    private function listMove(array $d): array
    {
        $list = $this->listRow($this->int($d, 'list'));
        $from = $this->editBoard((int) $list['board_id']);
        $targetId = isset($d['board']) ? $this->int($d, 'board') : (int) $list['board_id'];
        $target = $targetId === (int) $from['id'] ? $from : $this->editBoard($targetId);
        $position = $this->listSlot((int) $target['id'], $this->int($d, 'index'), (int) $list['id']);
        $this->db->run('UPDATE lists SET position=?, board_id=? WHERE id=?', [$position, $target['id'], $list['id']]);
        if ((int) $target['id'] !== (int) $from['id']) {
            $cardIds = array_map('intval', $this->db->col('SELECT id FROM cards WHERE list_id=?', [$list['id']]));
            $this->db->run('UPDATE cards SET board_id=? WHERE list_id=?', [$target['id'], $list['id']]);
            $this->rehomeCards($cardIds, (int) $from['id'], (int) $target['id']);
            $this->log((int) $from['id'], null, 'list.moveOut', ['name' => $list['name'], 'board' => $target['name']]);
            $this->log((int) $target['id'], null, 'list.moveIn', ['name' => $list['name'], 'board' => $from['name']]);
        } else {
            $this->touch((int) $from['id']);
        }
        return ['id' => (int) $list['id']];
    }

    private function listArchive(array $d): array
    {
        $list = $this->listRow($this->int($d, 'list'));
        $this->editBoard((int) $list['board_id']);
        $this->db->run('UPDATE lists SET closed=1 WHERE id=?', [$list['id']]);
        $this->log((int) $list['board_id'], null, 'list.archive', ['name' => $list['name']]);
        return ['id' => (int) $list['id']];
    }

    private function listRestore(array $d): array
    {
        $list = $this->listRow($this->int($d, 'list'));
        $this->editBoard((int) $list['board_id']);
        $count = (int) $this->db->val('SELECT COUNT(*) FROM lists WHERE board_id=? AND closed=0', [$list['board_id']]);
        $this->db->run('UPDATE lists SET closed=0, position=? WHERE id=?', [$this->listSlot((int) $list['board_id'], $count, (int) $list['id']), $list['id']]);
        $this->log((int) $list['board_id'], null, 'list.restore', ['name' => $list['name']]);
        return ['id' => (int) $list['id']];
    }

    private function listArchiveCards(array $d): array
    {
        $list = $this->listRow($this->int($d, 'list'));
        $this->editBoard((int) $list['board_id']);
        $count = $this->db->run('UPDATE cards SET closed=1, updated_at=? WHERE list_id=? AND closed=0', [Db::now(), $list['id']])->rowCount();
        $this->log((int) $list['board_id'], null, 'list.archiveCards', ['name' => $list['name'], 'count' => $count]);
        return ['count' => $count];
    }

    private function listSort(array $d): array
    {
        $list = $this->listRow($this->int($d, 'list'));
        $this->editBoard((int) $list['board_id']);
        $order = [
            'newest' => 'created_at DESC, id DESC',
            'oldest' => 'created_at, id',
            'due' => '(due_at IS NULL), due_at, id',
            'name' => 'title, id',
        ][$d['by'] ?? ''] ?? null;
        $this->require($order !== null, 'Choose how to sort.', 422);
        $ids = $this->db->col("SELECT id FROM cards WHERE list_id=? AND closed=0 ORDER BY $order", [$list['id']]);
        foreach ($ids as $i => $id) {
            $this->db->run('UPDATE cards SET position=? WHERE id=?', [($i + 1) * Workspace::STEP, $id]);
        }
        $this->touch((int) $list['board_id']);
        return ['ok' => true];
    }
}
