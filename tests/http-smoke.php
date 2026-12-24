<?php
// End-to-end smoke test over HTTP against an EMPTY database.
//   php tests/http-smoke.php http://127.0.0.1:8091
// Walks through setup, two-step sign-in, boards, cards, comments, search, sync and sign-out.
declare(strict_types=1);

require __DIR__ . '/../app/bootstrap.php';

use Vx\Core\Totp;

$base = rtrim($argv[1] ?? 'http://127.0.0.1:8091', '/') . '/';
$cookies = [];
$csrf = '';
$passed = 0;

function http(string $method, string $url, ?array $json = null): array
{
    global $cookies, $csrf;
    $headers = ['Accept: application/json', 'X-CSRF-Token: ' . $csrf];
    if ($cookies) {
        $headers[] = 'Cookie: ' . implode('; ', array_map(fn($k, $v) => "$k=$v", array_keys($cookies), $cookies));
    }
    $body = null;
    if ($json !== null) {
        $headers[] = 'Content-Type: application/json';
        $body = json_encode($json);
    }
    $context = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $headers), 'content' => $body, 'ignore_errors' => true, 'follow_location' => 0]]);
    $response = file_get_contents($url, false, $context);
    $status = (int) substr($http_response_header[0] ?? 'HTTP/1.1 0', 9, 3);
    foreach ($http_response_header as $line) {
        if (preg_match('/^Set-Cookie:\s*([^=]+)=([^;]*)/i', $line, $m)) {
            $cookies[$m[1]] = $m[2];
        }
    }
    return [$status, (string) $response];
}

function page(): string
{
    global $base, $csrf;
    [, $html] = http('GET', $base);
    if (preg_match('/name="csrf-token" content="([^"]+)"/', $html, $m)) {
        $csrf = $m[1];
    }
    return $html;
}

function op(string $op, ?array $data = null, array $params = []): array
{
    global $base;
    [$status, $body] = http($data === null ? 'GET' : 'POST', $base . '?' . http_build_query(['op' => $op] + $params), $data);
    $json = json_decode($body, true);
    if ($status !== 200) {
        throw new RuntimeException("$op failed with $status: " . substr($body, 0, 300));
    }
    return is_array($json) ? $json : [];
}

function check(bool $ok, string $what): void
{
    global $passed;
    if (!$ok) {
        fwrite(STDERR, "FAIL: $what\n");
        exit(1);
    }
    $passed++;
    echo "  ok  $what\n";
}

$html = page();
check(str_contains($html, 'data-mode="setup"'), 'empty database shows the setup page');
$password = 'smoke-' . bin2hex(random_bytes(8));
op('setup', ['workspace' => 'Smoke Test', 'display_name' => 'Smoke Owner', 'username' => 'smoke', 'email' => '', 'password' => $password]);
page();
$challenge = op('login', ['username' => 'smoke', 'password' => $password]);
check(!empty($challenge['challenge']) && !empty($challenge['secret']), 'owner is asked to enrol two-step sign-in');
$code = Totp::code($challenge['secret'], intdiv(time(), 30));
op('login', ['username' => 'smoke', 'password' => $password, 'otp' => $code]);
check(str_contains(page(), 'data-mode="app"'), 'signs in with the authenticator code');

$state = op('state');
check($state['me']['username'] === 'smoke' && count($state['boards']) === 1, 'state lists the welcome board');
$board = op('boardCreate', ['name' => 'Design', 'visibility' => 'workspace', 'starter' => 1, 'background' => 'g:grape']);
$data = op('board', null, ['board' => $board['id']]);
check(count($data['lists']) === 3, 'new board has starter lists');
[$todo, $doing] = $data['lists'];
$card = op('cardCreate', ['list' => $todo['id'], 'title' => 'Landing page']);
op('cardMove', ['card' => $card['id'], 'list' => $doing['id'], 'index' => 0]);
$detail = op('card', null, ['id' => $card['id']]);
check((int) $detail['list_id'] === (int) $doing['id'], 'card moves freely between lists');
op('commentCreate', ['card' => $card['id'], 'body' => 'First comment']);
op('cardUpdate', ['card' => $card['id'], 'due_at' => gmdate('Y-m-d H:i:s', time() + 3600)]);
$detail = op('card', null, ['id' => $card['id']]);
check(count($detail['comments']) === 1 && $detail['due_at'] !== null, 'comment and due date saved');
$found = op('search', null, ['q' => 'landing']);
check(count($found['cards']) === 1, 'search finds the card');
$sync = op('sync', null, ['board' => $board['id']]);
check(isset($sync['revision'], $sync['unread']), 'live sync returns a revision');
op('notifications');
op('activity', null, ['board' => $board['id']]);
op('logout', []);
[$status] = http('GET', $base . '?op=state');
check($status === 401, 'signed out after logout');
echo "Passed $passed HTTP checks.\n";
