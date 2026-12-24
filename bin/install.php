<?php
// Create the tables and the owner account from the command line:
//   php bin/install.php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/../app/bootstrap.php';

use Vx\Core\Db;
use Vx\Domain\Auth;

function ask(string $label, bool $secret = false): string
{
    echo $label . ': ';
    if ($secret && DIRECTORY_SEPARATOR === '/') {
        system('stty -echo');
        $value = trim((string) fgets(STDIN));
        system('stty echo');
        echo PHP_EOL;
        return $value;
    }
    return trim((string) fgets(STDIN));
}

try {
    $db = Db::fromEnv();
    if ($db->hasTable('users') && (int) $db->val('SELECT COUNT(*) FROM users') > 0) {
        echo "This workspace is already set up.\n";
        exit(0);
    }
    $data = [
        'workspace' => ask('Workspace name'),
        'display_name' => ask('Your full name'),
        'username' => ask('Username'),
        'email' => ask('E-mail (optional)'),
        'password' => ask('Password (12+ characters)', true),
    ];
    Auth::setup($db, $data);
    echo "Done. Open the site and sign in as @{$data['username']}.\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'Setup failed: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
