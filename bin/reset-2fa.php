<?php
// Turn off two-step sign-in for a user who lost their authenticator:
//   php bin/reset-2fa.php USERNAME
// Owners and admins are asked to enrol again at their next sign-in.
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/../app/bootstrap.php';

use Vx\Core\Db;

$username = strtolower(trim((string) ($argv[1] ?? '')));
if ($username === '') {
    fwrite(STDERR, "Usage: php bin/reset-2fa.php USERNAME\n");
    exit(1);
}
$db = Db::fromEnv();
$user = $db->one('SELECT id, version FROM users WHERE username=?', [$username]);
if (!$user) {
    fwrite(STDERR, "No user @$username.\n");
    exit(1);
}
$db->run('UPDATE users SET otp_secret=NULL, otp_last=0, version=? WHERE id=?', [(int) $user['version'] + 1, $user['id']]);
echo "Two-step sign-in was reset for @$username. They are signed out everywhere.\n";
