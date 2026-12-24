<?php
declare(strict_types=1);

if (PHP_VERSION_ID < 80000) {
    http_response_code(503);
    exit('PMS needs PHP 8.0 or newer (8.2+ recommended).');
}

define('APP_ROOT', dirname(__DIR__));
define('WRITE_PATH', APP_ROOT . '/writable/');

spl_autoload_register(static function (string $class): void {
    if (strncmp($class, 'Vx\\', 3) !== 0) {
        return;
    }
    $file = __DIR__ . '/' . str_replace('\\', '/', substr($class, 3)) . '.php';
    if (is_file($file)) {
        require $file;
    }
});

// Trait files are loaded by the autoloader through Workspace's "use" statement.
Vx\Core\Env::load(APP_ROOT . '/.env');
date_default_timezone_set('UTC');
ini_set('display_errors', Vx\Core\Env::get('APP_DEBUG') === '1' ? '1' : '0');
mb_internal_encoding('UTF-8');
