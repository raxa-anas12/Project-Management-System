<?php
// Router for PHP's built-in server (bin/serve.ps1): serve real files, send the rest to index.php.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$file = realpath(__DIR__ . '/../public' . $path);
if ($path !== '/' && $file && is_file($file) && str_starts_with($file, realpath(__DIR__ . '/../public'))) {
    return false;
}
$_SERVER['SCRIPT_NAME'] = '/index.php';
require __DIR__ . '/../public/index.php';
