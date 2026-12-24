<?php
// Run every 5 minutes from Hostinger's cron jobs:
//   /usr/bin/php /home/USER/domains/your-domain.com/pms/bin/cron.php
// Sends queued e-mail and due-date reminders.
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/../app/bootstrap.php';

use Vx\Core\Db;
use Vx\Domain\Jobs;

$db = Db::fromEnv();
if (!$db->hasTable('users')) {
    fwrite(STDERR, "The workspace is not set up yet.\n");
    exit(1);
}
$result = Jobs::run($db, 100);
echo gmdate('Y-m-d H:i:s') . ' UTC ' . json_encode($result) . PHP_EOL;
