<?php
declare(strict_types=1);

namespace Vx\Domain;

trait Notices
{
    /** Notify card members and watchers (never the actor). */
    private function notifyCard(array $card, string $kind, string $category, string $message, array $exclude = []): void
    {
        $ids = array_map('intval', $this->db->col(
            'SELECT user_id FROM card_members WHERE card_id=? UNION SELECT user_id FROM card_watchers WHERE card_id=?',
            [$card['id'], $card['id']],
        ));
        foreach (array_unique($ids) as $userId) {
            if ($userId !== $this->uid && !in_array($userId, $exclude, true)) {
                Notifier::send($this->db, $userId, $this->uid, $kind, $category, $message, (int) $card['board_id'], (int) $card['id']);
            }
        }
    }

    public function unreadCount(): int
    {
        return (int) $this->db->val('SELECT COUNT(*) FROM notifications WHERE user_id=? AND seen=0', [$this->uid]);
    }

    public function notifications(int $before, bool $unreadOnly): array
    {
        return [
            'items' => $this->db->all(
                'SELECT n.id, n.kind, n.category, n.message, n.seen, n.created_at, n.board_id, n.card_id, n.actor_id,
                        u.display_name AS actor, u.avatar
                 FROM notifications n LEFT JOIN users u ON u.id=n.actor_id
                 WHERE n.user_id=?' . ($before > 0 ? ' AND n.id<' . $before : '') . ($unreadOnly ? ' AND n.seen=0' : '') . '
                 ORDER BY n.id DESC LIMIT 30',
                [$this->uid],
            ),
            'unread' => $this->unreadCount(),
        ];
    }

    private function notifRead(array $d): array
    {
        $seen = isset($d['seen']) ? $this->flag($d, 'seen') : 1;
        if (!empty($d['all'])) {
            $this->db->run('UPDATE notifications SET seen=1 WHERE user_id=? AND seen=0', [$this->uid]);
        } else {
            $this->db->run('UPDATE notifications SET seen=? WHERE id=? AND user_id=?', [$seen, $this->int($d, 'id'), $this->uid]);
        }
        return ['unread' => $this->unreadCount()];
    }
}
