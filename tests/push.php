<?php
declare(strict_types=1);

// Push crypto checks (no network):  php tests/push.php
//  1. RFC 8291 section 5 test vector: our Web Push encryption must produce the exact published bytes.
//  2. Round trip: a message encrypted for a fresh browser key decrypts with that key.
//  3. VAPID / APNs tokens (ES256) verify with the public key.

require __DIR__ . '/../app/bootstrap.php';

use Vx\Core\Push;

$checks = 0;
function check(bool $ok, string $what): void
{
    global $checks;
    if (!$ok) {
        throw new RuntimeException('FAILED: ' . $what);
    }
    $checks++;
}

/** PEM for a P-256 private key given the raw scalar and public point. */
function ecPrivatePem(string $d, string $public): string
{
    $der = hex2bin('30770201010420') . $d . hex2bin('a00a06082a8648ce3d030107a144034200') . $public;
    return "-----BEGIN EC PRIVATE KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END EC PRIVATE KEY-----\n";
}

function publicPem(string $raw): string
{
    return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $raw), 64, "\n") . "-----END PUBLIC KEY-----\n";
}

/** Independent RFC 8291 decryption, written from the receiver's side. */
function decrypt(string $body, string $uaPrivatePem, string $uaPublic, string $auth): string
{
    $salt = substr($body, 0, 16);
    $idlen = ord($body[20]);
    $asPublic = substr($body, 21, $idlen);
    $cipher = substr($body, 21 + $idlen);
    $shared = openssl_pkey_derive(openssl_pkey_get_public(publicPem($asPublic)), openssl_pkey_get_private($uaPrivatePem), 32);
    $ikm = hash_hkdf('sha256', $shared, 32, "WebPush: info\0" . $uaPublic . $asPublic, $auth);
    $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
    $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);
    $plain = openssl_decrypt(substr($cipher, 0, -16), 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, substr($cipher, -16));
    if ($plain === false) {
        throw new RuntimeException('decryption failed');
    }
    return rtrim(substr($plain, 0, strrpos($plain, "\x02")), "\0");
}

// 1. RFC 8291 test vector
$asPrivate = Push::b64d('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw');
$asPublic = Push::b64d('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
$body = Push::encrypt(
    'When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    'BTBZMqHH6r4Tts7J_aSIgg',
    Push::b64d('DGv6ra1nlYgDCS1FRnbzlw'),
    openssl_pkey_get_private(ecPrivatePem($asPrivate, $asPublic)),
);
check(Push::b64u($body) === 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN', 'RFC 8291 test vector');
$uaPrivate = Push::b64d('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94');
$uaPublic = Push::b64d('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4');
check(decrypt($body, ecPrivatePem($uaPrivate, $uaPublic), $uaPublic, Push::b64d('BTBZMqHH6r4Tts7J_aSIgg')) === 'When I grow up, I want to be a watermelon', 'RFC vector decrypts');

// 2. Round trip with a fresh "browser" key
$config = [];
foreach ([getenv('OPENSSL_CONF') ?: '', PHP_BINDIR . '/extras/ssl/openssl.cnf', dirname(PHP_BINARY) . '/extras/ssl/openssl.cnf'] as $path) {
    if ($path !== '' && is_file($path)) {
        $config = ['config' => $path];
        break;
    }
}
$browser = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC] + $config);
openssl_pkey_export($browser, $browserPem, null, $config);
$ec = openssl_pkey_get_details($browser)['ec'];
$browserPublic = "\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT);
$auth = random_bytes(16);
$message = json_encode(['title' => 'Design board', 'body' => 'Dana commented on "Hero mockup" ✨', 'url' => '#/c/12', 'tag' => 'card-12']);
$body = Push::encrypt($message, Push::b64u($browserPublic), Push::b64u($auth));
check(decrypt($body, $browserPem, $browserPublic, $auth) === $message, 'round trip with a fresh key');
check(strlen($body) < 4096, 'message fits the 4 KB push limit');

// 3. ES256 tokens verify
$jwt = Push::jwt(['typ' => 'JWT', 'alg' => 'ES256'], ['aud' => 'https://fcm.googleapis.com', 'exp' => time() + 3600, 'sub' => 'https://example.com'], $browser);
[$h, $c, $s] = explode('.', $jwt);
$raw = Push::b64d($s);
check(strlen($raw) === 64, 'raw ES256 signature is 64 bytes');
$int = fn(string $v) => "\x02" . chr(strlen($v = (ord(($v = ltrim($v, "\0") ?: "\0")[0]) & 0x80 ? "\0" . $v : $v))) . $v;
$seq = $int(substr($raw, 0, 32)) . $int(substr($raw, 32));
$der = "\x30" . chr(strlen($seq)) . $seq;
check(openssl_verify("$h.$c", $der, openssl_pkey_get_public(publicPem($browserPublic)), OPENSSL_ALGO_SHA256) === 1, 'ES256 token verifies');

// Endpoint allow-list blocks anything that is not a push service.
check(Push::webEndpointAllowed('https://fcm.googleapis.com/fcm/send/abc'), 'Chrome endpoint allowed');
check(Push::webEndpointAllowed('https://web.push.apple.com/QGx'), 'Safari endpoint allowed');
check(Push::webEndpointAllowed('https://wns2-db5p.notify.windows.com/w/?token=x'), 'Edge endpoint allowed');
check(!Push::webEndpointAllowed('https://evil.example/fcm.googleapis.com'), 'other hosts refused');
check(!Push::webEndpointAllowed('http://fcm.googleapis.com/x'), 'plain http refused');
check(!Push::webEndpointAllowed('https://fcm.googleapis.com.evil.example/x'), 'look-alike host refused');
check(!Push::webEndpointAllowed('https://fcm.googleapis.com:8443/x'), 'custom port refused');

echo "Passed $checks push checks.\n";
