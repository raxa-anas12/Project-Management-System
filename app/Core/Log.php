<?php
declare(strict_types=1);

namespace Vx\Core;

final class Log
{
    public static function error(string $message): void
    {
        $dir = WRITE_PATH . 'logs';
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        $line = '[' . gmdate('Y-m-d H:i:s') . ' UTC] ' . str_replace(["\r", "\n"], ' ', $message) . PHP_EOL;
        @file_put_contents($dir . '/app-' . gmdate('Y-m-d') . '.log', $line, FILE_APPEND | LOCK_EX);
    }
}
