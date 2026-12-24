<?php
declare(strict_types=1);

namespace Vx\Domain;

use Vx\Core\Db;
use Vx\Core\Env;
use Vx\Core\Mailer;

/** Stores in-app notifications and queues the matching e-mail and push messages the recipient wants. */
final class Notifier
{
    /** category => users column holding the e-mail preference */
    public const EMAIL_PREFS = [
        'mentions' => 'email_mentions',
        'assign' => 'email_assign',
        'comments' => 'email_comments',
        'due' => 'email_due',
        'moves' => 'email_moves',
    ];

    public const PUSH_CATEGORIES = ['mentions', 'assign', 'comments', 'due', 'moves'];

    public static function send(Db $db, int $userId, ?int $actorId, string $kind, string $category, string $message, ?int $boardId, ?int $cardId): void
    {
        if ($actorId !== null && $userId === $actorId) {
            return;
        }
        $user = $db->one('SELECT * FROM users WHERE id=? AND active=1', [$userId]);
        if (!$user) {
            return;
        }
        if ($boardId !== null && !self::canView($db, $user, $boardId)) {
            return;
        }
        $message = mb_substr($message, 0, 500);
        $db->insert('notifications', [
            'user_id' => $userId,
            'actor_id' => $actorId,
            'board_id' => $boardId,
            'card_id' => $cardId,
            'kind' => $kind,
            'category' => $category,
            'message' => $message,
            'seen' => 0,
            'created_at' => Db::now(),
        ]);
        $pref = self::EMAIL_PREFS[$category] ?? null;
        if ($pref && !empty($user[$pref]) && !empty($user['email']) && Mailer::configured()) {
            $link = Env::appUrl() . ($cardId ? '#/c/' . $cardId : ($boardId ? '#/b/' . $boardId : ''));
            self::queue($db, (string) $user['email'], $message, $message, $link, 'Open in PMS');
        }
        $wantsPush = in_array($category, explode(',', (string) ($user['push_prefs'] ?? '')), true);
        if ($wantsPush && $db->one('SELECT 1 FROM push_subscriptions WHERE user_id=? LIMIT 1', [$userId])) {
            $title = $boardId ? (string) $db->val('SELECT name FROM boards WHERE id=?', [$boardId]) : '';
            self::queuePush($db, $userId, $title ?: $db->setting('workspace_name', 'PMS'), $message, $cardId ? '#/c/' . $cardId : ($boardId ? '#/b/' . $boardId : ''), $cardId ? 'card-' . $cardId : $kind);
        }
    }

    public static function queuePush(Db $db, int $userId, string $title, string $body, string $url, string $tag): void
    {
        $db->insert('push_queue', [
            'user_id' => $userId,
            'title' => mb_substr($title, 0, 200),
            'body' => mb_substr($body, 0, 500),
            'url' => mb_substr($url, 0, 255),
            'tag' => mb_substr($tag, 0, 64),
            'attempts' => 0,
            'created_at' => Db::now(),
        ]);
    }

    public static function canView(Db $db, array $user, int $boardId): bool
    {
        if (in_array($user['role'], ['owner', 'admin'], true)) {
            return true;
        }
        $board = $db->one('SELECT visibility FROM boards WHERE id=?', [$boardId]);
        if (!$board) {
            return false;
        }
        return $board['visibility'] === 'workspace'
            || (bool) $db->one('SELECT 1 FROM board_members WHERE board_id=? AND user_id=?', [$boardId, $user['id']]);
    }

    public static function queue(Db $db, string $to, string $subject, string $message, string $link, string $linkLabel): void
    {
        $workspace = $db->setting('workspace_name', 'PMS');
        $e = fn(string $s) => htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $html = '<!doctype html><html><body style="margin:0;background:#f4f4f7;font-family:Segoe UI,Arial,sans-serif;color:#202129">'
            . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">'
            . '<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e2e2ea;border-radius:14px">'
            . '<tr><td style="padding:22px 28px;border-bottom:1px solid #ececf2;font-weight:700;font-size:16px">' . $e($workspace) . '</td></tr>'
            . '<tr><td style="padding:26px 28px;font-size:15px;line-height:1.55">' . nl2br($e($message)) . '</td></tr>'
            . '<tr><td style="padding:0 28px 28px"><a href="' . $e($link) . '" style="display:inline-block;background:#08777a;color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:9px;font-weight:600">' . $e($linkLabel) . '</a></td></tr>'
            . '<tr><td style="padding:16px 28px;border-top:1px solid #ececf2;font-size:12px;color:#7a7b86">You can change e-mail notifications in your profile settings.</td></tr>'
            . '</table></td></tr></table></body></html>';
        $text = $message . "\n\n" . $linkLabel . ': ' . $link . "\n\n— " . $workspace;
        $db->insert('email_queue', [
            'to_email' => $to,
            'subject' => '[' . mb_substr($workspace, 0, 60) . '] ' . mb_substr($subject, 0, 160),
            'body_text' => $text,
            'body_html' => $html,
            'attempts' => 0,
            'created_at' => Db::now(),
        ]);
    }
}
