<?php
declare(strict_types=1);

namespace Vx\Domain;

use Throwable;
use Vx\Core\Db;
use Vx\Core\Log;
use Vx\Core\Mailer;
use Vx\Core\Push;

/** Background work: due-date reminders, outgoing e-mail and push messages. Run by cron and after requests. */
final class Jobs
{
    public static function run(Db $db, int $emailLimit = 25): array
    {
        $db->upgrade();
        return ['reminders' => self::reminders($db), 'emails' => self::emails($db, $emailLimit), 'pushes' => self::pushes($db, 200)];
    }

    /** Delivers queued push messages to every device of the recipient. */
    public static function pushes(Db $db, int $limit = 50): int
    {
        $rows = $db->all('SELECT * FROM push_queue WHERE sent_at IS NULL AND attempts<3 ORDER BY id LIMIT ' . max(1, $limit));
        $delivered = 0;
        foreach ($rows as $row) {
            $claimed = $db->run('UPDATE push_queue SET attempts=attempts+1 WHERE id=? AND attempts=? AND sent_at IS NULL', [$row['id'], $row['attempts']])->rowCount();
            if (!$claimed) {
                continue;
            }
            $message = ['title' => $row['title'], 'body' => $row['body'], 'url' => $row['url'], 'tag' => $row['tag']];
            $failed = false;
            foreach ($db->all('SELECT * FROM push_subscriptions WHERE user_id=?', [$row['user_id']]) as $sub) {
                try {
                    $result = Push::deliver($db, $sub, $message);
                } catch (Throwable $e) {
                    Log::error('Push to device #' . $sub['id'] . ' failed: ' . $e->getMessage());
                    $result = 'error';
                }
                if ($result === 'ok') {
                    $db->run('UPDATE push_subscriptions SET last_ok=?, failures=0 WHERE id=?', [Db::now(), $sub['id']]);
                    $delivered++;
                } elseif ($result === 'gone' || (int) $sub['failures'] >= 20) {
                    $db->run('DELETE FROM push_subscriptions WHERE id=?', [$sub['id']]);
                } else {
                    $db->run('UPDATE push_subscriptions SET failures=failures+1 WHERE id=?', [$sub['id']]);
                    $failed = true;
                }
            }
            // A message is retried (three tries in all) only while some device keeps failing.
            if (!$failed || (int) $row['attempts'] >= 2) {
                $db->run('UPDATE push_queue SET sent_at=? WHERE id=?', [Db::now(), $row['id']]);
            }
        }
        $db->run('DELETE FROM push_queue WHERE created_at<?', [Db::now(-7 * 86400)]);
        return $delivered;
    }

    public static function pushesPending(Db $db): bool
    {
        return (bool) $db->one('SELECT id FROM push_queue WHERE sent_at IS NULL AND attempts<3 LIMIT 1');
    }

    /** Runs at most once a minute when triggered by web traffic. */
    public static function maybeRun(Db $db): void
    {
        try {
            $last = (int) $db->setting('jobs_last', '0');
            if (time() - $last < 60) {
                return;
            }
            $db->setSetting('jobs_last', (string) time());
            self::run($db, 5);
        } catch (Throwable $e) {
            Log::error('Background jobs failed: ' . $e->getMessage());
        }
    }

    public static function reminders(Db $db): int
    {
        $now = Db::now();
        $soon = Db::now(86400);
        $cards = $db->all(
            'SELECT c.id, c.title, c.board_id, c.due_at, c.reminded, b.name AS board_name
             FROM cards c JOIN lists l ON l.id=c.list_id JOIN boards b ON b.id=c.board_id
             WHERE c.closed=0 AND l.closed=0 AND b.closed=0 AND c.due_complete=0 AND c.due_at IS NOT NULL
               AND ((c.reminded<1 AND c.due_at<=? AND c.due_at>?) OR (c.reminded<2 AND c.due_at<=?))
             LIMIT 200',
            [$soon, $now, $now],
        );
        $sent = 0;
        foreach ($cards as $card) {
            $overdue = $card['due_at'] <= $now;
            $db->tx(function () use ($db, $card, $overdue, &$sent) {
                $db->run('UPDATE cards SET reminded=? WHERE id=?', [$overdue ? 2 : 1, $card['id']]);
                $users = array_map('intval', $db->col('SELECT user_id FROM card_members WHERE card_id=?', [$card['id']]));
                if (!$users) {
                    $users = array_map('intval', $db->col('SELECT user_id FROM card_watchers WHERE card_id=?', [$card['id']]));
                }
                $when = gmdate('M j, H:i', strtotime($card['due_at'] . ' UTC')) . ' UTC';
                $message = $overdue
                    ? '"' . $card['title'] . '" on ' . $card['board_name'] . ' is overdue (was due ' . $when . ')'
                    : '"' . $card['title'] . '" on ' . $card['board_name'] . ' is due soon (' . $when . ')';
                foreach (array_unique($users) as $userId) {
                    Notifier::send($db, $userId, null, $overdue ? 'due.overdue' : 'due.soon', 'due', $message, (int) $card['board_id'], (int) $card['id']);
                    $sent++;
                }
            });
        }
        return $sent;
    }

    public static function emails(Db $db, int $limit): int
    {
        if (!Mailer::configured()) {
            return 0;
        }
        $rows = $db->all('SELECT * FROM email_queue WHERE sent_at IS NULL AND attempts<5 ORDER BY id LIMIT ' . max(1, $limit));
        $sent = 0;
        foreach ($rows as $row) {
            // Claim the row first so overlapping runs do not send twice.
            $claimed = $db->run('UPDATE email_queue SET attempts=attempts+1 WHERE id=? AND attempts=? AND sent_at IS NULL', [$row['id'], $row['attempts']])->rowCount();
            if (!$claimed) {
                continue;
            }
            try {
                Mailer::send($row['to_email'], $row['subject'], $row['body_text'], $row['body_html']);
                $db->run('UPDATE email_queue SET sent_at=?, last_error=NULL WHERE id=?', [Db::now(), $row['id']]);
                $sent++;
            } catch (Throwable $e) {
                $db->run('UPDATE email_queue SET last_error=? WHERE id=?', [mb_substr($e->getMessage(), 0, 250), $row['id']]);
                Log::error('E-mail #' . $row['id'] . ' failed: ' . $e->getMessage());
            }
        }
        $db->run('DELETE FROM email_queue WHERE sent_at IS NOT NULL AND sent_at<?', [Db::now(-30 * 86400)]);
        $db->run('DELETE FROM upload_receipts WHERE created_at<?', [Db::now(-7 * 86400)]);
        return $sent;
    }
}
