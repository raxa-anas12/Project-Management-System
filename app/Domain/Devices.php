<?php
declare(strict_types=1);

namespace Vx\Domain;

use Throwable;
use Vx\Core\Db;
use Vx\Core\Log;
use Vx\Core\Push;

/** Phones, installed apps and browsers that receive push notifications for the signed-in user. */
trait Devices
{

    /** What the app needs to offer push on this device. */
    public function pushConfig(): array
    {
        $vapid = null;
        try {
            $vapid = Push::vapid($this->db)['public'];
        } catch (Throwable $e) {
            Log::error('Web push keys unavailable: ' . $e->getMessage());
        }
        return [
            'vapid' => $vapid,
            'fcm' => Push::fcmConfigured(),
            'apns' => Push::apnsConfigured(),
            'devices' => (int) $this->db->val('SELECT COUNT(*) FROM push_subscriptions WHERE user_id=?', [$this->uid]),
        ];
    }

    private static function deviceHash(string $kind, string $endpoint): string
    {
        return hash('sha256', $kind . '|' . $endpoint);
    }

    private function pushSubscribe(array $d): array
    {
        $kind = (string) ($d['kind'] ?? '');
        $this->require(in_array($kind, ['web', 'fcm', 'apns'], true), 'Unknown device type.', 422);
        $endpoint = trim(is_string($d['endpoint'] ?? null) ? $d['endpoint'] : '');
        $this->require($endpoint !== '' && strlen($endpoint) <= 1000, 'The device address is missing.', 422);
        $values = [
            'user_id' => $this->uid,
            'kind' => $kind,
            'endpoint' => $endpoint,
            'label' => $this->str($d, 'label', 120) ?: null,
            'failures' => 0,
            'p256dh' => null,
            'auth' => null,
        ];
        if ($kind === 'web') {
            $this->require(Push::webEndpointAllowed($endpoint), 'This browser uses a push service that is not supported.', 422);
            $p256dh = is_string($d['p256dh'] ?? null) ? $d['p256dh'] : '';
            $auth = is_string($d['auth'] ?? null) ? $d['auth'] : '';
            $this->require(strlen(Push::b64d($p256dh)) === 65 && strlen(Push::b64d($auth)) >= 16, 'The browser sent invalid push keys.', 422);
            $values['p256dh'] = $p256dh;
            $values['auth'] = $auth;
        } elseif ($kind === 'fcm') {
            $this->require((bool) preg_match('/^[A-Za-z0-9_:.\-]{20,1000}$/D', $endpoint), 'The Android device token is not valid.', 422);
        } else {
            $this->require((bool) preg_match('/^[0-9a-fA-F]{32,200}$/D', $endpoint), 'The iPhone device token is not valid.', 422);
        }
        $hash = self::deviceHash($kind, $endpoint);
        // A device belongs to whoever signed in on it last.
        if ($this->db->one('SELECT id FROM push_subscriptions WHERE endpoint_hash=?', [$hash])) {
            $this->db->update('push_subscriptions', $values, 'endpoint_hash=?', [$hash]);
        } else {
            $this->db->insert('push_subscriptions', $values + ['endpoint_hash' => $hash, 'created_at' => Db::now()]);
        }
        $ids = array_map('intval', $this->db->col('SELECT id FROM push_subscriptions WHERE user_id=? ORDER BY id DESC', [$this->uid]));
        if (count($ids) > 20) {
            $old = array_slice($ids, 20);
            $this->db->run('DELETE FROM push_subscriptions WHERE id IN (' . Db::in($old) . ')', $old);
        }
        return ['ok' => true, 'devices' => min(count($ids), 20)];
    }

    private function pushUnsubscribe(array $d): array
    {
        $kind = (string) ($d['kind'] ?? '');
        $endpoint = trim(is_string($d['endpoint'] ?? null) ? $d['endpoint'] : '');
        if ($endpoint !== '') {
            $this->db->run('DELETE FROM push_subscriptions WHERE endpoint_hash=? AND user_id=?', [self::deviceHash($kind, $endpoint), $this->uid]);
        }
        return ['ok' => true, 'devices' => (int) $this->db->val('SELECT COUNT(*) FROM push_subscriptions WHERE user_id=?', [$this->uid])];
    }

    private function pushTest(array $d): array
    {
        $devices = (int) $this->db->val('SELECT COUNT(*) FROM push_subscriptions WHERE user_id=?', [$this->uid]);
        $this->require($devices > 0, 'Turn on push notifications on this device first.', 422);
        Notifier::queuePush(
            $this->db,
            $this->uid,
            (string) $this->db->setting('workspace_name', 'PMS'),
            'Push notifications are working. You will hear about comments, mentions and due dates here.',
            '#/',
            'test',
        );
        return ['ok' => true, 'devices' => $devices];
    }
}
