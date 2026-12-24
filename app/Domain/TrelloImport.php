<?php
declare(strict_types=1);

namespace Vx\Domain;

use Vx\Core\Db;

/**
 * Imports a board exported from Trello (Board menu › Print, export and share › Export as JSON).
 * Brings across lists, cards, labels, checklists, due dates, comments, link attachments,
 * archived state and members (matched to existing users by username or full name).
 */
trait TrelloImport
{
    private function importTrello(array $d): array
    {
        $this->require($this->isAdmin(), 'Only workspace admins can import boards.');
        // Big boards (thousands of cards and links) need more than the usual 30 seconds.
        if (function_exists('set_time_limit')) {
            @set_time_limit(300);
        }
        $addLink = $this->db->pdo->prepare('INSERT INTO attachments (card_id, user_id, name, url, size_bytes, created_at) VALUES (?, ?, ?, ?, 0, ?)');
        $json = $d['_json'] ?? null;
        $this->require(is_array($json) && isset($json['name'], $json['lists'], $json['cards']) && is_array($json['lists']) && is_array($json['cards']),
            'This does not look like a Trello board export (JSON).', 422);
        $now = Db::now();
        $name = mb_substr(trim((string) $json['name']), 0, 120) ?: 'Imported board';
        $colorMap = [
            'green' => 'green', 'yellow' => 'yellow', 'orange' => 'orange', 'red' => 'red', 'purple' => 'purple',
            'blue' => 'blue', 'sky' => 'sky', 'lime' => 'lime', 'pink' => 'pink', 'black' => 'black',
        ];
        $bgColors = [
            'blue' => '#0c66e4', 'orange' => '#c25100', 'green' => '#1f845a', 'red' => '#c9372c', 'purple' => '#6e5dc6',
            'pink' => '#ae4787', 'lime' => '#5b7f24', 'sky' => '#227d9b', 'grey' => '#626f86',
        ];
        $bgKey = (string) ($json['prefs']['background'] ?? '');
        $background = isset($bgColors[$bgKey]) ? 'c:' . $bgColors[$bgKey] : Workspace::DEFAULT_BACKGROUND;

        $boardId = $this->db->insert('boards', [
            'trello_id' => self::trelloId($json['id'] ?? null),
            'name' => $name,
            'description' => mb_substr((string) ($json['desc'] ?? ''), 0, 20000),
            'background' => $background,
            'visibility' => 'workspace',
            'closed' => 0,
            'revision' => 1,
            'created_by' => $this->uid,
            'created_at' => $now,
        ]);
        $this->db->insert('board_members', ['board_id' => $boardId, 'user_id' => $this->uid, 'role' => 'admin', 'added_at' => $now]);

        // Match Trello members to existing workspace users.
        $users = $this->db->all('SELECT id, username, display_name FROM users WHERE active=1');
        $byUsername = [];
        $byName = [];
        foreach ($users as $u) {
            $byUsername[strtolower($u['username'])] = (int) $u['id'];
            $byName[mb_strtolower($u['display_name'])] = (int) $u['id'];
        }
        $memberMap = [];
        foreach ((array) ($json['members'] ?? []) as $m) {
            if (!is_array($m) || empty($m['id'])) {
                continue;
            }
            $id = $byUsername[strtolower((string) ($m['username'] ?? ''))] ?? $byName[mb_strtolower((string) ($m['fullName'] ?? ''))] ?? null;
            if ($id) {
                $memberMap[$m['id']] = $id;
                if ($id !== $this->uid && !$this->db->one('SELECT 1 FROM board_members WHERE board_id=? AND user_id=?', [$boardId, $id])) {
                    $this->db->insert('board_members', ['board_id' => $boardId, 'user_id' => $id, 'role' => 'member', 'added_at' => $now]);
                }
            }
        }

        $labelMap = [];
        foreach ((array) ($json['labels'] ?? []) as $label) {
            if (!is_array($label) || empty($label['id'])) {
                continue;
            }
            $base = preg_replace('/_(dark|light)$/', '', (string) ($label['color'] ?? ''));
            $labelMap[$label['id']] = $this->db->insert('labels', [
                'board_id' => $boardId,
                'name' => mb_substr((string) ($label['name'] ?? ''), 0, 60),
                'color' => $colorMap[$base] ?? 'black',
            ]);
        }

        $lists = array_values(array_filter($json['lists'], 'is_array'));
        usort($lists, fn($a, $b) => ($a['pos'] ?? 0) <=> ($b['pos'] ?? 0));
        $listMap = [];
        foreach ($lists as $i => $list) {
            $listMap[$list['id'] ?? ''] = $this->db->insert('lists', [
                'board_id' => $boardId,
                'name' => mb_substr(trim((string) ($list['name'] ?? 'List')), 0, 160) ?: 'List',
                'position' => ($i + 1) * Workspace::STEP,
                'closed' => empty($list['closed']) ? 0 : 1,
                'created_at' => $now,
            ]);
        }

        $toDate = function ($value): ?string {
            if (!is_string($value) || $value === '') {
                return null;
            }
            $time = strtotime($value);
            return $time ? gmdate('Y-m-d H:i:s', $time) : null;
        };

        $cards = array_values(array_filter($json['cards'], 'is_array'));
        usort($cards, fn($a, $b) => ($a['pos'] ?? 0) <=> ($b['pos'] ?? 0));
        $cardMap = [];
        $counter = [];
        $links = 0;
        foreach ($cards as $card) {
            $listId = $listMap[$card['idList'] ?? ''] ?? null;
            if (!$listId) {
                continue;
            }
            $counter[$listId] = ($counter[$listId] ?? 0) + 1;
            $id = $this->db->insert('cards', [
                'board_id' => $boardId,
                'list_id' => $listId,
                'title' => mb_substr(trim((string) ($card['name'] ?? 'Card')), 0, 255) ?: 'Card',
                'description' => mb_substr((string) ($card['desc'] ?? ''), 0, 50000),
                'position' => $counter[$listId] * Workspace::STEP,
                'start_at' => $toDate($card['start'] ?? null),
                'due_at' => $toDate($card['due'] ?? null),
                'due_complete' => empty($card['dueComplete']) ? 0 : 1,
                'reminded' => 2,
                'closed' => empty($card['closed']) ? 0 : 1,
                'created_by' => $this->uid,
                'created_at' => $now,
                'updated_at' => $now,
                'trello_id' => self::trelloId($card['id'] ?? null),
            ]);
            $cardMap[$card['id'] ?? ''] = $id;
            foreach (array_unique((array) ($card['idLabels'] ?? [])) as $label) {
                if (isset($labelMap[$label])) {
                    $this->db->insert('card_labels', ['card_id' => $id, 'label_id' => $labelMap[$label]]);
                }
            }
            foreach (array_unique((array) ($card['idMembers'] ?? [])) as $member) {
                if (isset($memberMap[$member])) {
                    $this->db->insert('card_members', ['card_id' => $id, 'user_id' => $memberMap[$member]]);
                }
            }
            foreach ((array) ($card['attachments'] ?? []) as $attachment) {
                $url = (string) ($attachment['url'] ?? '');
                if (is_array($attachment) && preg_match('~^https?://~i', $url) && strlen($url) <= 2000) {
                    $addLink->execute([$id, $this->uid, mb_substr((string) ($attachment['name'] ?? $url), 0, 255) ?: 'Link', $url, $toDate($attachment['date'] ?? null) ?? $now]);
                    $links++;
                }
            }
        }

        $checklists = array_values(array_filter((array) ($json['checklists'] ?? []), 'is_array'));
        usort($checklists, fn($a, $b) => ($a['pos'] ?? 0) <=> ($b['pos'] ?? 0));
        $itemCount = 0;
        foreach ($checklists as $i => $checklist) {
            $cardId = $cardMap[$checklist['idCard'] ?? ''] ?? null;
            if (!$cardId) {
                continue;
            }
            $listId = $this->db->insert('checklists', [
                'card_id' => $cardId,
                'title' => mb_substr((string) ($checklist['name'] ?? 'Checklist'), 0, 160) ?: 'Checklist',
                'position' => ($i + 1) * Workspace::STEP,
            ]);
            $items = array_values(array_filter((array) ($checklist['checkItems'] ?? []), 'is_array'));
            usort($items, fn($a, $b) => ($a['pos'] ?? 0) <=> ($b['pos'] ?? 0));
            foreach ($items as $j => $item) {
                $this->db->insert('checklist_items', [
                    'checklist_id' => $listId,
                    'text' => mb_substr((string) ($item['name'] ?? ''), 0, 500) ?: '—',
                    'done' => ($item['state'] ?? '') === 'complete' ? 1 : 0,
                    'position' => ($j + 1) * Workspace::STEP,
                ]);
                $itemCount++;
            }
        }

        $comments = 0;
        $actions = array_reverse(array_values(array_filter((array) ($json['actions'] ?? []), 'is_array')));
        foreach ($actions as $action) {
            if (($action['type'] ?? '') !== 'commentCard') {
                continue;
            }
            $cardId = $cardMap[$action['data']['card']['id'] ?? ''] ?? null;
            $text = (string) ($action['data']['text'] ?? '');
            if (!$cardId || $text === '') {
                continue;
            }
            $author = $memberMap[$action['idMemberCreator'] ?? ''] ?? null;
            if (!$author) {
                $who = (string) ($action['memberCreator']['fullName'] ?? 'Trello user');
                $text = '**' . $who . '** (imported from Trello): ' . $text;
            }
            $this->db->insert('comments', [
                'card_id' => $cardId,
                'user_id' => $author ?? $this->uid,
                'body' => mb_substr($text, 0, 16000),
                'created_at' => $toDate($action['date'] ?? null) ?? $now,
                'trello_id' => self::trelloId($action['id'] ?? null),
            ]);
            $comments++;
        }

        $this->log($boardId, null, 'board.import', ['name' => $name, 'cards' => count($cardMap)]);
        return [
            'id' => $boardId,
            'lists' => count($listMap),
            'cards' => count($cardMap),
            'checklistItems' => $itemCount,
            'comments' => $comments,
            'links' => $links,
            'matchedMembers' => count(array_unique($memberMap)),
        ];
    }

    /** A Trello object id (24 hex characters), or null. */
    private static function trelloId(mixed $value): ?string
    {
        return is_string($value) && preg_match('/^[a-f0-9]{24}$/D', $value) ? $value : null;
    }

    /** A board imported from Trello earlier (so comments can be added to it instead of importing again). */
    public function trelloBoard(string $trelloId): ?array
    {
        $this->require($this->isAdmin(), 'Only workspace admins can import boards.');
        $id = self::trelloId($trelloId);
        if (!$id) {
            return null;
        }
        $row = $this->db->one('SELECT id, name, closed FROM boards WHERE trello_id=? ORDER BY id DESC LIMIT 1', [$id]);
        if (!$row) {
            return null;
        }
        $row['comments'] = (int) $this->db->val('SELECT COUNT(*) FROM comments x JOIN cards c ON c.id=x.card_id WHERE c.board_id=? AND x.trello_id IS NOT NULL', [$row['id']]);
        return $row;
    }

    /**
     * Adds one batch (up to 2,000) of Trello comments to a board imported from Trello. Comments are
     * matched to cards by their Trello id; ones already imported are skipped, so it is safe to run again.
     */
    private function importTrelloComments(array $d): array
    {
        $this->require($this->isAdmin(), 'Only workspace admins can import boards.');
        if (function_exists('set_time_limit')) {
            @set_time_limit(300);
        }
        $boardId = $this->int($d, 'board');
        $board = $this->db->one('SELECT id, trello_id FROM boards WHERE id=?', [$boardId]);
        $this->require($board !== null && $board['trello_id'] !== null, 'That board was not imported from Trello.', 422);
        $rows = array_values(array_filter(is_array($d['comments'] ?? null) ? $d['comments'] : [], 'is_array'));
        $this->require(count($rows) <= 2000, 'Send at most 2,000 comments at a time.', 422);
        if (!$rows) {
            return ['added' => 0, 'skipped' => 0];
        }
        $cardIds = array_values(array_unique(array_filter(array_map(fn($r) => self::trelloId($r['card'] ?? null), $rows))));
        $cards = [];
        foreach (array_chunk($cardIds, 500) as $chunk) {
            foreach ($this->db->all('SELECT id, trello_id FROM cards WHERE board_id=? AND trello_id IN (' . Db::in($chunk) . ')', [$boardId, ...$chunk]) as $c) {
                $cards[$c['trello_id']] = (int) $c['id'];
            }
        }
        $actionIds = array_values(array_unique(array_filter(array_map(fn($r) => self::trelloId($r['id'] ?? null), $rows))));
        $have = [];
        foreach (array_chunk($actionIds, 500) as $chunk) {
            foreach ($this->db->col('SELECT trello_id FROM comments WHERE trello_id IN (' . Db::in($chunk) . ')', $chunk) as $t) {
                $have[$t] = true;
            }
        }
        $byUsername = [];
        $byName = [];
        foreach ($this->db->all('SELECT id, username, display_name FROM users WHERE active=1') as $u) {
            $byUsername[strtolower($u['username'])] = (int) $u['id'];
            $byName[mb_strtolower($u['display_name'])] = (int) $u['id'];
        }
        $now = Db::now();
        $add = $this->db->pdo->prepare('INSERT INTO comments (card_id, user_id, body, created_at, trello_id) VALUES (?, ?, ?, ?, ?)');
        $added = 0;
        $skipped = 0;
        foreach ($rows as $r) {
            $tid = self::trelloId($r['id'] ?? null);
            $cardId = $cards[(string) ($r['card'] ?? '')] ?? null;
            $text = (string) ($r['text'] ?? '');
            if (!$tid || !$cardId || $text === '' || isset($have[$tid])) {
                $skipped++;
                continue;
            }
            $have[$tid] = true;
            $author = $byUsername[strtolower((string) ($r['username'] ?? ''))] ?? $byName[mb_strtolower((string) ($r['fullName'] ?? ''))] ?? null;
            if (!$author) {
                $text = '**' . (trim((string) ($r['fullName'] ?? '')) ?: 'Trello user') . '** (imported from Trello): ' . $text;
            }
            $time = strtotime((string) ($r['date'] ?? ''));
            $add->execute([$cardId, $author ?? $this->uid, mb_substr($text, 0, 16000), $time ? gmdate('Y-m-d H:i:s', $time) : $now, $tid]);
            $added++;
        }
        if ($added) {
            $this->touch($boardId);
        }
        return ['added' => $added, 'skipped' => $skipped];
    }
}
