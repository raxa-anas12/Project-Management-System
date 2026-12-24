<?php
declare(strict_types=1);

// The private application lives outside the web root:
//   whole folder uploaded / local checkout: ../app/bootstrap.php
//   hosting package (bin/package.php):      ../pms/app/bootstrap.php (beside public_html)
//   any other name for that folder:         ../<folder>/app/bootstrap.php
$candidates = [__DIR__ . '/../app/bootstrap.php', __DIR__ . '/../pms/app/bootstrap.php'];
foreach (glob(dirname(__DIR__) . '/*/app/bootstrap.php') ?: [] as $found) {
    $candidates[] = $found;
}
foreach ($candidates as $bootstrap) {
    if (is_file($bootstrap)) {
        require $bootstrap;
        Vx\Kernel::handle();
        exit;
    }
}
http_response_code(503);
echo 'Application files not found. Upload the private "pms" folder beside public_html.';
