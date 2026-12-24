<?php
// Build the two release zips:
//   php bin/package.php
//
// dist/pms-github.zip   The source for GitHub: the web app, tests, README.md, .env.example and an empty
//                       writable/ folder. No .env, database, uploads, logs, keys, docs or mobile apps.
// dist/pms-hosting.zip  Ready to upload to shared hosting (Hostinger and similar). Two folders that go side by side:
//                         public_html/  -> the web root (only index.php and assets)
//                         pms/          -> the private application, never reachable from the web
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
if (!class_exists(ZipArchive::class)) {
    fwrite(STDERR, "The PHP zip extension is required.\n");
    exit(1);
}

$root = dirname(__DIR__);
$dist = $root . '/dist';
@mkdir($dist, 0775, true);

/** Never shipped, whatever the folder: secrets, local data and editor files. */
const NEVER = ['.env', '*.sqlite', '*.sqlite-*', 'dev-login.txt', '*.log', '.DS_Store', 'Thumbs.db', '*.p8', 'google-services.json', 'GoogleService-Info.plist'];

function build(string $target, callable $fill): void
{
    @unlink($target);
    $zip = new ZipArchive();
    if ($zip->open($target, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
        fwrite(STDERR, "Cannot create $target\n");
        exit(1);
    }
    $count = 0;
    $add = static function (string $from, string $to) use ($zip, &$count): void {
        foreach (NEVER as $pattern) {
            if (fnmatch($pattern, basename($from))) {
                return;
            }
        }
        $zip->addFile($from, $to);
        $count++;
    };
    $addTree = static function (string $dir, string $prefix, array $skip = []) use ($add): void {
        $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS));
        foreach ($it as $file) {
            $relative = str_replace('\\', '/', substr($file->getPathname(), strlen($dir) + 1));
            foreach ($skip as $pattern) {
                if (fnmatch($pattern, $relative)) {
                    continue 2;
                }
            }
            $add($file->getPathname(), $prefix . $relative);
        }
    };
    $fill($zip, $add, $addTree);
    $zip->close();
    printf("Built %s (%d files, %.1f KB)\n", str_replace('\\', '/', $target), $count, filesize($target) / 1024);
}

/** Empty writable/ folder: deny-all rules plus the four subfolders the app writes to. */
$writable = static function (ZipArchive $zip, string $prefix) use ($root): void {
    $zip->addFile("$root/writable/.htaccess", "{$prefix}writable/.htaccess");
    foreach (['logs', 'sessions', 'uploads', 'keys'] as $folder) {
        $zip->addFromString("{$prefix}writable/$folder/.gitkeep", '');
    }
};

// ------------------------------------------------------------------ GitHub source
build("$dist/pms-github.zip", static function (ZipArchive $zip, callable $add, callable $addTree) use ($root, $writable): void {
    foreach (['app', 'bin', 'database', 'public', 'tests'] as $folder) {
        $addTree("$root/$folder", "pms/$folder/");
    }
    foreach (['README.md', 'LICENSE', '.env.example', '.gitignore', '.htaccess'] as $file) {
        $add("$root/$file", "pms/$file");
    }
    $writable($zip, 'pms/');
});

// ------------------------------------------------------------------ Shared hosting
build("$dist/pms-hosting.zip", static function (ZipArchive $zip, callable $add, callable $addTree) use ($root, $writable): void {
    $addTree("$root/public", 'public_html/');
    foreach (['app', 'bin', 'database'] as $folder) {
        $addTree("$root/$folder", "pms/$folder/", ['serve.ps1', 'serve-lan.ps1', 'router.php', 'package.php']);
    }
    foreach (['.env.example', 'README.md', 'LICENSE'] as $file) {
        $add("$root/$file", "pms/$file");
    }
    // Deny-all rules in case the folder ever ends up inside the web root.
    $zip->addFromString('pms/.htaccess', "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Deny from all\n</IfModule>\n");
    $writable($zip, 'pms/');
});
