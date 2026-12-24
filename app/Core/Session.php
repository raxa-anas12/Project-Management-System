<?php
declare(strict_types=1);

namespace Vx\Core;

final class Session
{
    public const IDLE_SECONDS = 28800; // 8 hours
    public const REMEMBER_SECONDS = 2592000; // 30 days for "Keep me signed in on this device"

    private static bool $https = false;

    public static function start(bool $https): void
    {
        self::$https = $https;
        $dir = WRITE_PATH . 'sessions';
        if (is_dir($dir) && is_writable($dir)) {
            session_save_path($dir);
        }
        ini_set('session.use_strict_mode', '1');
        ini_set('session.use_only_cookies', '1');
        ini_set('session.use_trans_sid', '0');
        ini_set('session.gc_maxlifetime', (string) self::REMEMBER_SECONDS);
        session_name($https ? '__Host-vxb' : 'vxb_session');
        session_set_cookie_params([
            'lifetime' => 0,
            'path' => '/',
            'secure' => $https,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        session_start();
        $idle = !empty($_SESSION['remember']) ? self::REMEMBER_SECONDS : self::IDLE_SECONDS;
        if (isset($_SESSION['uid']) && time() - (int) ($_SESSION['active'] ?? 0) > $idle) {
            $_SESSION = [];
            session_regenerate_id(true);
        }
        $_SESSION['active'] = time();
        $_SESSION['csrf'] ??= bin2hex(random_bytes(32));
        self::persist();
    }

    /** A remembered session keeps its cookie for 30 days after the last visit instead of until the browser closes. */
    private static function persist(): void
    {
        if (!empty($_SESSION['remember']) && session_status() === PHP_SESSION_ACTIVE && !headers_sent()) {
            setcookie(session_name(), session_id(), [
                'expires' => time() + self::REMEMBER_SECONDS,
                'path' => '/',
                'secure' => self::$https,
                'httponly' => true,
                'samesite' => 'Lax',
            ]);
        }
    }

    public static function signIn(int $uid, int $version, bool $remember = false): void
    {
        session_regenerate_id(true);
        $_SESSION = [
            'uid' => $uid,
            'version' => $version,
            'csrf' => bin2hex(random_bytes(32)),
            'active' => time(),
            'remember' => $remember,
        ];
        self::persist();
    }

    public static function signOut(): void
    {
        $_SESSION = [];
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_regenerate_id(true);
            session_destroy();
        }
    }
}
