<?php
declare(strict_types=1);

namespace Vx\Core;

use RuntimeException;

/**
 * Minimal SMTP client (SSL on 465 or STARTTLS on 587) with AUTH LOGIN.
 * Hostinger: MAIL_HOST=smtp.hostinger.com, MAIL_PORT=465, MAIL_ENCRYPTION=ssl.
 */
final class Mailer
{
    /** @var resource|null */
    private $socket = null;

    public static function configured(): bool
    {
        return Env::get('MAIL_HOST') !== '' && Env::get('MAIL_FROM') !== '';
    }

    public static function send(string $to, string $subject, string $text, string $html): void
    {
        (new self())->deliver($to, $subject, $text, $html);
    }

    private static function clean(string $value): string
    {
        return trim(str_replace(["\r", "\n", "\0"], '', $value));
    }

    private function deliver(string $to, string $subject, string $text, string $html): void
    {
        $to = self::clean($to);
        if (!filter_var($to, FILTER_VALIDATE_EMAIL)) {
            throw new RuntimeException('Invalid recipient address.');
        }
        $host = Env::get('MAIL_HOST');
        $port = Env::int('MAIL_PORT', 465);
        $encryption = strtolower(Env::get('MAIL_ENCRYPTION', $port === 465 ? 'ssl' : 'tls'));
        $from = self::clean(Env::get('MAIL_FROM'));
        $fromName = self::clean(Env::get('MAIL_FROM_NAME', 'PMS'));
        $context = stream_context_create(['ssl' => [
            'verify_peer' => true,
            'verify_peer_name' => true,
            'peer_name' => $host,
        ]]);
        $remote = ($encryption === 'ssl' ? 'ssl://' : 'tcp://') . $host . ':' . $port;
        $socket = @stream_socket_client($remote, $errno, $errstr, 20, STREAM_CLIENT_CONNECT, $context);
        if (!$socket) {
            throw new RuntimeException("SMTP connection failed: $errstr ($errno)");
        }
        $this->socket = $socket;
        stream_set_timeout($socket, 20);
        try {
            $this->expect([220]);
            $helo = self::clean(parse_url(Env::appUrl(), PHP_URL_HOST) ?: 'localhost');
            $this->command("EHLO $helo", [250]);
            if ($encryption === 'tls') {
                $this->command('STARTTLS', [220]);
                if (!stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) {
                    throw new RuntimeException('SMTP STARTTLS negotiation failed.');
                }
                $this->command("EHLO $helo", [250]);
            }
            $user = Env::get('MAIL_USERNAME', $from);
            $pass = Env::get('MAIL_PASSWORD');
            if ($pass !== '') {
                $this->command('AUTH LOGIN', [334]);
                $this->command(base64_encode($user), [334]);
                $this->command(base64_encode($pass), [235], true);
            }
            $this->command("MAIL FROM:<$from>", [250]);
            $this->command("RCPT TO:<$to>", [250, 251]);
            $this->command('DATA', [354]);
            $boundary = 'vx' . bin2hex(random_bytes(12));
            $domain = substr(strrchr($from, '@') ?: '@localhost', 1);
            $headers = [
                'Date: ' . date('r'),
                'From: ' . self::encode($fromName) . " <$from>",
                "To: <$to>",
                'Subject: ' . self::encode(self::clean($subject)),
                'Message-ID: <' . bin2hex(random_bytes(16)) . "@$domain>",
                'MIME-Version: 1.0',
                "Content-Type: multipart/alternative; boundary=\"$boundary\"",
                'Auto-Submitted: auto-generated',
            ];
            $body = implode("\r\n", $headers) . "\r\n\r\n"
                . "--$boundary\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
                . chunk_split(base64_encode($text))
                . "--$boundary\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
                . chunk_split(base64_encode($html))
                . "--$boundary--\r\n";
            // Dot-stuffing per RFC 5321.
            $body = preg_replace('/^\./m', '..', $body);
            fwrite($socket, $body . "\r\n.\r\n");
            $this->expect([250]);
            $this->command('QUIT', [221, 250]);
        } finally {
            fclose($socket);
            $this->socket = null;
        }
    }

    private static function encode(string $value): string
    {
        return preg_match('/[^\x20-\x7e]/', $value) ? '=?UTF-8?B?' . base64_encode($value) . '?=' : $value;
    }

    private function command(string $line, array $codes, bool $secret = false): string
    {
        fwrite($this->socket, $line . "\r\n");
        return $this->expect($codes, $secret ? 'AUTH' : strtok($line, ' '));
    }

    private function expect(array $codes, string $step = 'greeting'): string
    {
        $response = '';
        while (($line = fgets($this->socket, 1024)) !== false) {
            $response .= $line;
            if (strlen($line) < 4 || $line[3] === ' ') {
                break;
            }
        }
        $code = (int) substr($response, 0, 3);
        if (!in_array($code, $codes, true)) {
            throw new RuntimeException("SMTP $step failed: " . trim(substr($response, 0, 200)));
        }
        return $response;
    }
}
