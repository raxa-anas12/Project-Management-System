<?php
declare(strict_types=1);

namespace Vx\Core;

use RuntimeException;

/**
 * Push delivery with no third-party libraries:
 *  - Web Push for browsers and installed web apps (RFC 8030 + RFC 8291 payload encryption + RFC 8292 VAPID)
 *  - Firebase Cloud Messaging HTTP v1 for the Android app
 *  - Apple Push Notification service for the iPhone app
 *
 * send*() return 'ok', 'gone' (the device unsubscribed: forget it) or 'error'.
 */
final class Push
{
    /** DER prefix of a P-256 SubjectPublicKeyInfo; the 65-byte uncompressed point follows. */
    private const P256_SPKI = '3059301306072a8648ce3d020106082a8648ce3d030107034200';

    /** Only real push services are contacted, so a crafted subscription cannot make the server call other hosts. */
    private const WEB_PUSH_HOSTS = [
        'fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com',
        'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com',
    ];

    public const ANDROID_CHANNEL = 'pms_boards';
    public const SOUND = 'pms_chime';

    // ------------------------------------------------------------- helpers

    public static function b64u(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }

    public static function b64d(string $text): string
    {
        $raw = base64_decode(strtr($text, '-_', '+/'), true);
        return $raw === false ? '' : $raw;
    }

    private static function opensslConfig(): array
    {
        // Windows builds of PHP (XAMPP) need an explicit openssl.cnf to create keys.
        foreach ([getenv('OPENSSL_CONF') ?: '', PHP_BINDIR . '/extras/ssl/openssl.cnf', dirname(PHP_BINARY) . '/extras/ssl/openssl.cnf'] as $path) {
            if ($path !== '' && is_file($path)) {
                return ['config' => $path];
            }
        }
        return [];
    }

    /** @return \OpenSSLAsymmetricKey|resource */
    private static function newP256Key()
    {
        $key = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC] + self::opensslConfig());
        if ($key === false) {
            throw new RuntimeException('OpenSSL could not create a P-256 key.');
        }
        return $key;
    }

    private static function rawPublic($key): string
    {
        $ec = openssl_pkey_get_details($key)['ec'];
        return "\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT);
    }

    private static function publicPem(string $raw): string
    {
        return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin(self::P256_SPKI) . $raw), 64, "\n") . "-----END PUBLIC KEY-----\n";
    }

    /** ECDSA P-256 / SHA-256 signature in the raw r||s form JWTs use. */
    private static function es256(string $data, $key): string
    {
        if (!openssl_sign($data, $der, $key, OPENSSL_ALGO_SHA256)) {
            throw new RuntimeException('Could not sign the push token.');
        }
        $pos = 2 + ((ord($der[1]) & 0x80) ? (ord($der[1]) & 0x7f) : 0);
        $parts = [];
        for ($i = 0; $i < 2; $i++) {
            $len = ord($der[$pos + 1]);
            $parts[] = str_pad(ltrim(substr($der, $pos + 2, $len), "\0"), 32, "\0", STR_PAD_LEFT);
            $pos += 2 + $len;
        }
        return $parts[0] . $parts[1];
    }

    public static function jwt(array $header, array $claims, $key): string
    {
        $flags = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE;
        $data = self::b64u(json_encode($header, $flags)) . '.' . self::b64u(json_encode($claims, $flags));
        if ($header['alg'] === 'ES256') {
            $signature = self::es256($data, $key);
        } elseif (!openssl_sign($data, $signature, $key, OPENSSL_ALGO_SHA256)) {
            throw new RuntimeException('Could not sign the push token.');
        }
        return $data . '.' . self::b64u($signature);
    }

    /** @return array{0:int,1:string} status and body */
    private static function http(string $url, array $headers, string $body, bool $http2 = false): array
    {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        ]);
        if ($http2 && defined('CURL_HTTP_VERSION_2_0')) {
            curl_setopt($ch, CURLOPT_HTTP_VERSION, CURL_HTTP_VERSION_2_0);
        }
        $response = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $error = curl_error($ch);
        curl_close($ch);
        if ($response === false) {
            throw new RuntimeException('Push request failed: ' . $error);
        }
        return [$status, (string) $response];
    }

    // ------------------------------------------------------------ web push

    /** The server's VAPID key pair, created once and kept in the settings table. */
    public static function vapid(Db $db): array
    {
        $public = $db->setting('vapid_public');
        $private = $db->setting('vapid_private');
        if (!$public || !$private) {
            $key = self::newP256Key();
            if (!openssl_pkey_export($key, $pem, null, self::opensslConfig())) {
                throw new RuntimeException('OpenSSL could not export the push key.');
            }
            try {
                $db->insert('settings', ['k' => 'vapid_private', 'v' => $pem]);
                $db->insert('settings', ['k' => 'vapid_public', 'v' => self::b64u(self::rawPublic($key))]);
            } catch (\PDOException $e) {
                // Another request created the keys at the same moment: use those.
            }
            $public = (string) $db->setting('vapid_public');
            $private = (string) $db->setting('vapid_private');
        }
        return ['public' => $public, 'private' => $private];
    }

    public static function webEndpointAllowed(string $endpoint): bool
    {
        $parts = parse_url($endpoint);
        if (($parts['scheme'] ?? '') !== 'https' || empty($parts['host']) || isset($parts['user']) || isset($parts['port'])) {
            return false;
        }
        $host = strtolower($parts['host']);
        foreach (self::WEB_PUSH_HOSTS as $allowed) {
            if ($host === $allowed || str_ends_with($host, '.' . $allowed)) {
                return true;
            }
        }
        return false;
    }

    /** RFC 8291 "aes128gcm" encryption of one push message for one browser subscription. */
    /** $salt and $local exist for the RFC 8291 test vector; normal sends leave them out. */
    public static function encrypt(string $payload, string $p256dh, string $auth, ?string $salt = null, $local = null): string
    {
        $uaPublic = self::b64d($p256dh);
        $secret = self::b64d($auth);
        if (strlen($uaPublic) !== 65 || $uaPublic[0] !== "\x04" || strlen($secret) < 16) {
            throw new RuntimeException('The browser subscription keys are not valid.');
        }
        $local ??= self::newP256Key();
        $asPublic = self::rawPublic($local);
        $peer = openssl_pkey_get_public(self::publicPem($uaPublic));
        $shared = $peer ? openssl_pkey_derive($peer, $local, 32) : false;
        if ($shared === false) {
            throw new RuntimeException('Could not agree a key with the browser.');
        }
        $prkKey = hash_hmac('sha256', $shared, $secret, true);
        $ikm = hash_hmac('sha256', "WebPush: info\0" . $uaPublic . $asPublic . "\x01", $prkKey, true);
        $salt ??= random_bytes(16);
        $prk = hash_hmac('sha256', $ikm, $salt, true);
        $cek = substr(hash_hmac('sha256', "Content-Encoding: aes128gcm\0\x01", $prk, true), 0, 16);
        $nonce = substr(hash_hmac('sha256', "Content-Encoding: nonce\0\x01", $prk, true), 0, 12);
        $tag = '';
        $cipher = openssl_encrypt($payload . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag, '', 16);
        if ($cipher === false) {
            throw new RuntimeException('Could not encrypt the push message.');
        }
        return $salt . pack('N', 4096) . chr(65) . $asPublic . $cipher . $tag;
    }

    public static function sendWeb(Db $db, array $sub, array $message): string
    {
        $endpoint = (string) $sub['endpoint'];
        if (!self::webEndpointAllowed($endpoint)) {
            return 'gone';
        }
        $vapid = self::vapid($db);
        $parts = parse_url($endpoint);
        $subject = Env::get('MAIL_FROM') !== '' ? 'mailto:' . Env::get('MAIL_FROM') : 'mailto:admin@example.com';
        if (str_starts_with(Env::appUrl(), 'https://')) {
            $subject = Env::appUrl();
        }
        $jwt = self::jwt(
            ['typ' => 'JWT', 'alg' => 'ES256'],
            ['aud' => $parts['scheme'] . '://' . $parts['host'], 'exp' => time() + 43200, 'sub' => $subject],
            openssl_pkey_get_private($vapid['private']),
        );
        $body = self::encrypt(json_encode($message, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), (string) $sub['p256dh'], (string) $sub['auth']);
        $headers = [
            'Authorization: vapid t=' . $jwt . ', k=' . $vapid['public'],
            'Content-Encoding: aes128gcm',
            'Content-Type: application/octet-stream',
            'TTL: 86400',
            'Urgency: high',
        ];
        if (!empty($message['tag'])) {
            $headers[] = 'Topic: ' . substr(preg_replace('/[^A-Za-z0-9_-]/', '', (string) $message['tag']), 0, 32);
        }
        [$status, $response] = self::http($endpoint, $headers, $body);
        if ($status >= 200 && $status < 300) {
            return 'ok';
        }
        if ($status === 404 || $status === 410) {
            return 'gone';
        }
        Log::error('Web push failed (' . $status . '): ' . mb_substr($response, 0, 200));
        return 'error';
    }

    // ------------------------------------------------- Firebase (Android app)

    private static function serviceAccount(): ?array
    {
        $path = Env::get('FCM_SERVICE_ACCOUNT');
        if ($path === '') {
            return null;
        }
        if (!preg_match('~^([a-zA-Z]:)?[\\\\/]~', $path)) {
            $path = APP_ROOT . '/' . $path;
        }
        $json = is_file($path) ? json_decode((string) file_get_contents($path), true) : null;
        return is_array($json) && !empty($json['project_id']) && !empty($json['client_email']) && !empty($json['private_key']) ? $json : null;
    }

    public static function fcmConfigured(): bool
    {
        return self::serviceAccount() !== null;
    }

    private static function fcmAccessToken(Db $db, array $account): string
    {
        $cached = json_decode((string) $db->setting('fcm_access', ''), true);
        if (is_array($cached) && ($cached['exp'] ?? 0) > time() + 120 && ($cached['who'] ?? '') === $account['client_email']) {
            return (string) $cached['token'];
        }
        $tokenUri = (string) ($account['token_uri'] ?? 'https://oauth2.googleapis.com/token');
        $now = time();
        $assertion = self::jwt(
            ['alg' => 'RS256', 'typ' => 'JWT'],
            ['iss' => $account['client_email'], 'scope' => 'https://www.googleapis.com/auth/firebase.messaging', 'aud' => $tokenUri, 'iat' => $now, 'exp' => $now + 3600],
            openssl_pkey_get_private($account['private_key']),
        );
        [$status, $response] = self::http($tokenUri, ['Content-Type: application/x-www-form-urlencoded'], http_build_query([
            'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            'assertion' => $assertion,
        ]));
        $data = json_decode($response, true);
        if ($status !== 200 || empty($data['access_token'])) {
            throw new RuntimeException('Firebase sign-in failed (' . $status . '). Check the service account file.');
        }
        $db->setSetting('fcm_access', json_encode(['token' => $data['access_token'], 'exp' => $now + (int) ($data['expires_in'] ?? 3600), 'who' => $account['client_email']]));
        return (string) $data['access_token'];
    }

    public static function sendFcm(Db $db, array $sub, array $message): string
    {
        $account = self::serviceAccount();
        if (!$account) {
            return 'error';
        }
        $tag = (string) ($message['tag'] ?? '');
        $body = [
            'message' => [
                'token' => (string) $sub['endpoint'],
                'notification' => ['title' => $message['title'], 'body' => $message['body']],
                'data' => ['url' => (string) ($message['url'] ?? ''), 'tag' => $tag],
                'android' => [
                    'priority' => 'HIGH',
                    'notification' => array_filter([
                        'channel_id' => self::ANDROID_CHANNEL,
                        'sound' => self::SOUND,
                        'icon' => 'ic_stat_pms',
                        'color' => '#08777a',
                        'tag' => $tag ?: null,
                    ]),
                ],
            ],
        ];
        [$status, $response] = self::http(
            'https://fcm.googleapis.com/v1/projects/' . rawurlencode((string) $account['project_id']) . '/messages:send',
            ['Authorization: Bearer ' . self::fcmAccessToken($db, $account), 'Content-Type: application/json'],
            json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        );
        if ($status === 200) {
            return 'ok';
        }
        if ($status === 404 || str_contains($response, 'UNREGISTERED') || ($status === 400 && str_contains($response, 'registration token'))) {
            return 'gone';
        }
        if ($status === 401) {
            $db->setSetting('fcm_access', '');
        }
        Log::error('Firebase push failed (' . $status . '): ' . mb_substr($response, 0, 200));
        return 'error';
    }

    // ------------------------------------------------------- APNs (iPhone app)

    public static function apnsConfigured(): bool
    {
        return Env::get('APNS_KEY_ID') !== '' && Env::get('APNS_TEAM_ID') !== '' && Env::get('APNS_BUNDLE_ID') !== '' && self::apnsKey() !== '';
    }

    private static function apnsKey(): string
    {
        $path = Env::get('APNS_KEY_FILE');
        if ($path === '') {
            return '';
        }
        if (!preg_match('~^([a-zA-Z]:)?[\\\\/]~', $path)) {
            $path = APP_ROOT . '/' . $path;
        }
        return is_file($path) ? (string) file_get_contents($path) : '';
    }

    private static function apnsToken(Db $db): string
    {
        $cached = json_decode((string) $db->setting('apns_jwt', ''), true);
        // Apple wants the token refreshed at most every 20 minutes and at least every hour.
        if (is_array($cached) && ($cached['iat'] ?? 0) > time() - 2400 && ($cached['kid'] ?? '') === Env::get('APNS_KEY_ID')) {
            return (string) $cached['token'];
        }
        $now = time();
        $token = self::jwt(['alg' => 'ES256', 'kid' => Env::get('APNS_KEY_ID')], ['iss' => Env::get('APNS_TEAM_ID'), 'iat' => $now], openssl_pkey_get_private(self::apnsKey()));
        $db->setSetting('apns_jwt', json_encode(['token' => $token, 'iat' => $now, 'kid' => Env::get('APNS_KEY_ID')]));
        return $token;
    }

    public static function sendApns(Db $db, array $sub, array $message): string
    {
        if (!self::apnsConfigured()) {
            return 'error';
        }
        $device = (string) $sub['endpoint'];
        if (!preg_match('/^[0-9a-fA-F]{32,200}$/D', $device)) {
            return 'gone';
        }
        $host = Env::bool('APNS_SANDBOX') ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
        $tag = (string) ($message['tag'] ?? '');
        $headers = [
            'authorization: bearer ' . self::apnsToken($db),
            'apns-topic: ' . Env::get('APNS_BUNDLE_ID'),
            'apns-push-type: alert',
            'apns-priority: 10',
            'content-type: application/json',
        ];
        if ($tag !== '') {
            $headers[] = 'apns-collapse-id: ' . substr($tag, 0, 64);
        }
        $payload = [
            'aps' => array_filter([
                'alert' => ['title' => $message['title'], 'body' => $message['body']],
                'sound' => self::SOUND . '.wav',
                'thread-id' => $tag ?: null,
            ]),
            'url' => (string) ($message['url'] ?? ''),
        ];
        [$status, $response] = self::http($host . '/3/device/' . $device, $headers, json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), true);
        if ($status === 200) {
            return 'ok';
        }
        if ($status === 410 || str_contains($response, 'BadDeviceToken') || str_contains($response, 'Unregistered')) {
            return 'gone';
        }
        if ($status === 403 && str_contains($response, 'ExpiredProviderToken')) {
            $db->setSetting('apns_jwt', '');
        }
        Log::error('Apple push failed (' . $status . '): ' . mb_substr($response, 0, 200));
        return 'error';
    }

    // ------------------------------------------------------------ dispatch

    public static function deliver(Db $db, array $sub, array $message): string
    {
        return match ($sub['kind']) {
            'web' => self::sendWeb($db, $sub, $message),
            'fcm' => self::sendFcm($db, $sub, $message),
            'apns' => self::sendApns($db, $sub, $message),
            default => 'gone',
        };
    }
}
