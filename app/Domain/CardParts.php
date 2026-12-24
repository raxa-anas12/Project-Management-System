<?php
declare(strict_types=1);

namespace Vx\Domain;

use Vx\Core\Db;

/** Checklists, comments and attachments. */
trait CardParts
{
    private function checklistRow(int $id): array
    {
        $checklist = $this->db->one('SELECT * FROM checklists WHERE id=?', [$id]);
        $this->require($checklist !== null, 'Checklist not found.', 404);
        $checklist['card'] = $this->editCard((int) $checklist['card_id']);
        return $checklist;
    }

    private function checklistCreate(array $d): array
    {
        $card = $this->editCard($this->int($d, 'card'));
        $title = $this->str($d, 'title', 160, true, 'Checklist title');
        $max = (float) $this->db->val('SELECT COALESCE(MAX(position), 0) FROM checklists WHERE card_id=?', [$card['id']]);
        $id = $this->db->insert('checklists', ['card_id' => $card['id'], 'title' => $title, 'position' => $max + Workspace::STEP]);
        $this->log((int) $card['board_id'], (int) $card['id'], 'checklist.add', ['title' => $card['title'], 'name' => $title]);
        return ['id' => $id];
    }

    private function checklistUpdate(array $d): array
    {
        $checklist = $this->checklistRow($this->int($d, 'checklist'));
        $this->db->run('UPDATE checklists SET title=? WHERE id=?', [$this->str($d, 'title', 160, true, 'Checklist title'), $checklist['id']]);
        $this->touch((int) $checklist['card']['board_id']);
        return ['ok' => true];
    }

    private function checklistDelete(array $d): array
    {
        $checklist = $this->checklistRow($this->int($d, 'checklist'));
        $this->db->run('DELETE FROM checklists WHERE id=?', [$checklist['id']]);
        $this->log((int) $checklist['card']['board_id'], (int) $checklist['card_id'], 'checklist.remove', ['title' => $checklist['card']['title'], 'name' => $checklist['title']]);
        return ['ok' => true];
    }

    private function itemCreate(array $d): array
    {
        $checklist = $this->checklistRow($this->int($d, 'checklist'));
        $text = $this->str($d, 'text', 5000, true, 'Item');
        $lines = array_values(array_filter(array_map('trim', preg_split('/\r?\n/', $text)), fn($l) => $l !== ''));
        $this->require(count($lines) <= 100, 'Add up to 100 items at once.', 422);
        $max = (float) $this->db->val('SELECT COALESCE(MAX(position), 0) FROM checklist_items WHERE checklist_id=?', [$checklist['id']]);
        $ids = [];
        foreach ($lines as $line) {
            $this->require(mb_strlen($line) <= 500, 'Checklist items must be 500 characters or fewer.', 422);
            $max += Workspace::STEP;
            $ids[] = $this->db->insert('checklist_items', ['checklist_id' => $checklist['id'], 'text' => $line, 'done' => 0, 'position' => $max]);
        }
        $this->touch((int) $checklist['card']['board_id']);
        return ['ids' => $ids];
    }

    private function itemRow(int $id): array
    {
        $item = $this->db->one('SELECT i.*, k.card_id FROM checklist_items i JOIN checklists k ON k.id=i.checklist_id WHERE i.id=?', [$id]);
        $this->require($item !== null, 'Checklist item not found.', 404);
        $item['card'] = $this->editCard((int) $item['card_id']);
        return $item;
    }

    private function itemUpdate(array $d): array
    {
        $item = $this->itemRow($this->int($d, 'item'));
        $values = [];
        if (array_key_exists('text', $d)) {
            $values['text'] = $this->str($d, 'text', 500, true, 'Item');
        }
        if (array_key_exists('done', $d)) {
            $values['done'] = $this->flag($d, 'done');
            if ($values['done'] && !(int) $item['done']) {
                $this->log((int) $item['card']['board_id'], (int) $item['card_id'], 'item.done', ['title' => $item['card']['title'], 'text' => $item['text']]);
            }
        }
        $this->db->update('checklist_items', $values, 'id=?', [$item['id']]);
        $this->touch((int) $item['card']['board_id']);
        return ['ok' => true];
    }

    private function itemDelete(array $d): array
    {
        $item = $this->itemRow($this->int($d, 'item'));
        $this->db->run('DELETE FROM checklist_items WHERE id=?', [$item['id']]);
        $this->touch((int) $item['card']['board_id']);
        return ['ok' => true];
    }

    /** Active users named with @username who can see the board. */
    private function mentions(string $text, int $boardId): array
    {
        if (!preg_match_all('/(?<![\w@.])@([a-zA-Z0-9_.-]{3,48})/', $text, $m)) {
            return [];
        }
        $names = array_values(array_unique(array_map('strtolower', $m[1])));
        $users = $this->db->all('SELECT * FROM users WHERE active=1 AND username IN (' . Db::in($names) . ')', $names);
        return array_values(array_filter($users, fn($u) => Notifier::canView($this->db, $u, $boardId)));
    }

    private function commentCreate(array $d): array
    {
        $card = $this->commentCard($this->int($d, 'card'));
        $files = $this->commentFiles($d, (int) $card['id']);
        $body = $this->str($d, 'body', 16000, !$files, 'Comment');
        $id = $this->db->insert('comments', ['card_id' => $card['id'], 'user_id' => $this->uid, 'body' => $body, 'created_at' => Db::now()]);
        if ($files) {
            $this->db->run('UPDATE attachments SET comment_id=? WHERE id IN (' . Db::in($files) . ')', [$id, ...$files]);
        }
        $summary = $body !== '' ? $body : (count($files) === 1 ? 'Shared a file' : 'Shared ' . count($files) . ' files');
        $this->log((int) $card['board_id'], (int) $card['id'], 'card.comment', ['title' => $card['title'], 'excerpt' => mb_substr($summary, 0, 140), 'comment' => $id]);
        $excerpt = mb_strlen($summary) > 160 ? mb_substr($summary, 0, 157) . '…' : $summary;
        $mentioned = [];
        foreach ($this->mentions($body, (int) $card['board_id']) as $user) {
            $mentioned[] = (int) $user['id'];
            Notifier::send(
                $this->db, (int) $user['id'], $this->uid, 'mention', 'mentions',
                $this->user['display_name'] . ' mentioned you on "' . $card['title'] . '": ' . $excerpt,
                (int) $card['board_id'], (int) $card['id'],
            );
        }
        $this->notifyCard($card, 'comment', 'comments', $this->user['display_name'] . ' commented on "' . $card['title'] . '": ' . $excerpt, $mentioned);
        $this->db->run('UPDATE cards SET updated_at=? WHERE id=?', [Db::now(), $card['id']]);
        return ['id' => $id];
    }

    /**
     * Files to show in a new comment: ones this person just uploaded to the same card that are not
     * in another comment yet. Up to 10.
     */
    private function commentFiles(array $d, int $cardId): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', is_array($d['attachments'] ?? null) ? $d['attachments'] : []))));
        if (!$ids) {
            return [];
        }
        $this->require(count($ids) <= 10, 'You can attach up to 10 files to one comment.', 422);
        $found = array_map('intval', $this->db->col(
            'SELECT id FROM attachments WHERE card_id=? AND user_id=? AND comment_id IS NULL AND id IN (' . Db::in($ids) . ')',
            [$cardId, $this->uid, ...$ids],
        ));
        $this->require(count($found) === count($ids), 'One of the files is no longer available. Remove it and try again.', 422);
        return $ids;
    }

    private function commentRow(int $id): array
    {
        $comment = $this->db->one('SELECT * FROM comments WHERE id=?', [$id]);
        $this->require($comment !== null, 'Comment not found.', 404);
        $comment['card'] = $this->commentCard((int) $comment['card_id']);
        return $comment;
    }

    private function commentEdit(array $d): array
    {
        $comment = $this->commentRow($this->int($d, 'comment'));
        $this->require((int) $comment['user_id'] === $this->uid, 'Only the author can edit a comment.');
        $hasFiles = (bool) $this->db->val('SELECT 1 FROM attachments WHERE comment_id=?', [$comment['id']]);
        $this->db->run('UPDATE comments SET body=?, edited_at=? WHERE id=?', [$this->str($d, 'body', 16000, !$hasFiles, 'Comment'), Db::now(), $comment['id']]);
        $this->touch((int) $comment['card']['board_id']);
        return ['ok' => true];
    }

    private function commentDelete(array $d): array
    {
        $comment = $this->commentRow($this->int($d, 'comment'));
        $this->require(
            (int) $comment['user_id'] === $this->uid || $comment['card']['role'] === 'admin',
            'Only the author or a board admin can delete a comment.',
        );
        foreach ($this->db->all('SELECT id, storage_key FROM attachments WHERE comment_id=?', [$comment['id']]) as $file) {
            $this->db->run('UPDATE cards SET cover=NULL WHERE id=? AND cover=?', [$comment['card_id'], 'a:' . $file['id']]);
            if ($file['storage_key']) {
                $this->pendingUnlinks[] = $file['storage_key'];
            }
        }
        $this->db->run('DELETE FROM attachments WHERE comment_id=?', [$comment['id']]);
        $this->db->run('DELETE FROM comments WHERE id=?', [$comment['id']]);
        $this->db->run("DELETE FROM activity WHERE kind='card.comment' AND card_id=? AND data LIKE ?", [$comment['card_id'], '%"comment":' . (int) $comment['id'] . '}%']);
        $this->touch((int) $comment['card']['board_id']);
        return ['ok' => true];
    }

    private function attachLink(array $d): array
    {
        $card = $this->editCard($this->int($d, 'card'));
        $url = $this->str($d, 'url', 2000, true, 'Link');
        $scheme = strtolower((string) parse_url($url, PHP_URL_SCHEME));
        $this->require((bool) filter_var($url, FILTER_VALIDATE_URL) && in_array($scheme, ['http', 'https'], true), 'Enter a link starting with http:// or https://', 422);
        $name = $this->str($d, 'name', 255) ?: (string) parse_url($url, PHP_URL_HOST);
        $id = $this->db->insert('attachments', [
            'card_id' => $card['id'], 'user_id' => $this->uid, 'name' => $name, 'url' => $url,
            'size_bytes' => 0, 'created_at' => Db::now(),
        ]);
        $this->log((int) $card['board_id'], (int) $card['id'], 'attach.add', ['title' => $card['title'], 'name' => $name]);
        return ['id' => $id];
    }

    /**
     * Called by the upload endpoint after the file is assembled. Files sent with a comment are quiet:
     * the comment itself tells people, and a screenshot in a comment does not become the card cover.
     */
    public function attachFile(int $cardId, string $name, string $key, int $size, string $mime, bool $forComment = false): int
    {
        return $this->db->tx(function () use ($cardId, $name, $key, $size, $mime, $forComment) {
            $card = $this->editCard($cardId);
            $id = $this->db->insert('attachments', [
                'card_id' => $card['id'], 'user_id' => $this->uid, 'name' => $name, 'storage_key' => $key,
                'mime' => $mime, 'size_bytes' => $size, 'created_at' => Db::now(),
            ]);
            if ($forComment) {
                $this->touch((int) $card['board_id']);
                return $id;
            }
            $this->log((int) $card['board_id'], (int) $card['id'], 'attach.add', ['title' => $card['title'], 'name' => $name]);
            $this->notifyCard($card, 'attach', 'comments', $this->user['display_name'] . ' attached "' . $name . '" to "' . $card['title'] . '"');
            $isImage = in_array($mime, ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], true);
            if ($isImage && empty($card['cover'])) {
                $this->db->run('UPDATE cards SET cover=? WHERE id=?', ['a:' . $id, $card['id']]);
            }
            return $id;
        });
    }

    private function attachmentRow(int $id): array
    {
        $attachment = $this->db->one('SELECT * FROM attachments WHERE id=?', [$id]);
        $this->require($attachment !== null, 'Attachment not found.', 404);
        $attachment['card'] = $this->editCard((int) $attachment['card_id']);
        $this->require(
            (int) $attachment['user_id'] === $this->uid || $attachment['card']['role'] === 'admin',
            'Only the uploader or a board admin can change this attachment.',
        );
        return $attachment;
    }

    private function attachRename(array $d): array
    {
        $attachment = $this->attachmentRow($this->int($d, 'attachment'));
        $this->db->run('UPDATE attachments SET name=? WHERE id=?', [$this->str($d, 'name', 255, true, 'Name'), $attachment['id']]);
        $this->touch((int) $attachment['card']['board_id']);
        return ['ok' => true];
    }

    private function attachDelete(array $d): array
    {
        $attachment = $this->attachmentRow($this->int($d, 'attachment'));
        $this->db->run('DELETE FROM attachments WHERE id=?', [$attachment['id']]);
        $this->db->run('UPDATE cards SET cover=NULL WHERE id=? AND cover=?', [$attachment['card_id'], 'a:' . $attachment['id']]);
        if ($attachment['storage_key']) {
            $this->pendingUnlinks[] = $attachment['storage_key'];
        }
        $this->log((int) $attachment['card']['board_id'], (int) $attachment['card_id'], 'attach.remove', ['title' => $attachment['card']['title'], 'name' => $attachment['name']]);
        return ['ok' => true];
    }
}
