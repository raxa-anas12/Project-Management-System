<?php
declare(strict_types=1);

namespace Vx\Core;

/** RFC 6238 time-based one-time passwords (compatible with Google Authenticator, Authy, 1Password…). */
final class Totp
{
    private const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

    public static function secret(): string
    {
        $text = '';
        for ($i = 0; $i < 32; $i++) {
            $text .= self::ALPHABET[random_int(0, 31)];
        }
        return $text;
    }

    public static function code(string $secret, int $step): string
    {
        $bits = '';
        foreach (str_split(strtoupper($secret)) as $ch) {
            $pos = strpos(self::ALPHABET, $ch);
            if ($pos !== false) {
                $bits .= str_pad(decbin($pos), 5, '0', STR_PAD_LEFT);
            }
        }
        $raw = '';
        foreach (str_split($bits, 8) as $byte) {
            if (strlen($byte) === 8) {
                $raw .= chr((int) bindec($byte));
            }
        }
        $hash = hash_hmac('sha1', pack('N2', 0, $step), $raw, true);
        $offset = ord($hash[19]) & 15;
        $number = unpack('N', substr($hash, $offset, 4))[1] & 0x7fffffff;
        return str_pad((string) ($number % 1000000), 6, '0', STR_PAD_LEFT);
    }

    /** Returns the matching time step, or null. Accepts one step of clock drift either way. */
    public static function verify(string $secret, string $code, int $lastStep = 0): ?int
    {
        $code = preg_replace('/\s+/', '', $code);
        if (!preg_match('/^\d{6}$/D', $code)) {
            return null;
        }
        $now = intdiv(time(), 30);
        $match = null;
        foreach ([$now - 1, $now, $now + 1] as $step) {
            if (hash_equals(self::code($secret, $step), $code)) {
                $match = $step;
            }
        }
        return $match !== null && $match > $lastStep ? $match : null;
    }

    public static function uri(string $secret, string $account, string $issuer): string
    {
        return 'otpauth://totp/' . rawurlencode($issuer . ':' . $account) . '?secret=' . $secret . '&issuer=' . rawurlencode($issuer);
    }
}
