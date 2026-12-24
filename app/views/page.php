<?php
/** @var string $mode @var string $csrf @var string $workspace */
$e = static fn($v) => htmlspecialchars((string) $v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$theme = $theme ?? 'dark';
// Cache-busting: asset URLs carry the file's modification time.
$asset = static function (string $path) use ($e): string {
    foreach ([dirname((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')), APP_ROOT . '/public'] as $root) {
        if (is_file($root . '/' . $path)) {
            return $e($path . '?v=' . filemtime($root . '/' . $path));
        }
    }
    return $e($path);
};
// The owner's uploaded logo when there is one, otherwise the "PMS" text badge.
$logo = isset($logo) && preg_match('/^[a-f0-9]{32}$/D', (string) $logo) ? (string) $logo : '';
// The browser tab icon: the owner's favicon, else the logo, else the PMS icon.
$favicon = isset($favicon) && preg_match('/^[a-f0-9]{32}$/D', (string) $favicon) ? (string) $favicon : '';
$mark = static function (string $size) use ($logo, $e, $workspace): string {
    return $logo !== ''
        ? '<img class="brand-logo ' . $size . '" src="?op=logo&amp;k=' . $logo . '" alt="' . $e($workspace) . '">'
        : '<span class="pms-mark ' . $size . '">PMS</span>';
};
$titles = [
    'install' => 'Welcome to PMS',
    'setup' => 'Create your workspace',
    'locked' => 'Workspace setup',
    'dberror' => 'Connect your database',
    'login' => 'Welcome back',
    'reset' => !empty($invite) ? 'Join the workspace' : 'Choose a new password',
];
?><!doctype html>
<html lang="en" data-theme="<?= $e($theme) ?>">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<meta name="csrf-token" content="<?= $e($csrf) ?>">
<meta name="referrer" content="same-origin">
<title><?= $e($workspace) ?></title>
<?php if ($favicon !== ''): ?><link rel="icon" href="?op=favicon&amp;k=<?= $e($favicon) ?>"><?php elseif ($logo !== ''): ?><link rel="icon" href="?op=logo&amp;k=<?= $e($logo) ?>"><?php else: ?><link rel="icon" href="<?= $asset('assets/img/pms-mark.svg') ?>" type="image/svg+xml"><?php endif; ?>
<meta name="theme-color" content="#0a0a0a">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="assets/icons/apple-touch-icon.png">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="PMS">
<link rel="stylesheet" href="<?= $asset('assets/css/app.css') ?>">
<link rel="stylesheet" href="<?= $asset('assets/css/board.css') ?>">
</head>
<body data-mode="<?= $e($mode) ?>">
<?php if ($mode === 'app'): ?>
<div id="app" class="app-shell" aria-busy="true">
  <div class="boot-splash"><?= $mark('xl') ?><div class="boot-bar"><span></span></div></div>
</div>
<?php else: ?>
<main class="auth-page">
  <div class="auth-orbs" aria-hidden="true"><span></span><span></span><span></span></div>
  <div class="auth-layout">
    <section class="auth-art">
      <div class="brand"><span class="logo"><?= $mark('lg') ?></span></div>
      <div class="art-title">Plan it.<br>Move it.<br>Ship it<span>.</span></div>
      <div class="art-cards" aria-hidden="true">
        <div class="art-list"><i></i><b style="--w:70%"></b><b style="--w:45%"></b><b style="--w:60%"></b></div>
        <div class="art-list"><i></i><b style="--w:55%"></b><b class="lift" style="--w:80%"></b></div>
        <div class="art-list"><i></i><b style="--w:65%"></b></div>
      </div>
    </section>
    <section class="auth-card">
      <span class="logo auth-logo"><?= $mark('md') ?></span>
      <h1><?= $e($titles[$mode] ?? 'PMS') ?></h1>
      <?php if ($mode === 'dberror'): ?>
        <p>The app cannot reach its MySQL database. Open the private <code>.env</code> file and check <code>DB_HOST</code>, <code>DB_NAME</code>, <code>DB_USER</code> and <code>DB_PASS</code>, then reload this page.</p>
      <?php elseif ($mode === 'locked'): ?>
        <p>The database is connected, but there is no owner account yet. To create it here, add a random secret of at least 32 characters as <code>SETUP_KEY</code> in the private <code>.env</code> file and reload this page. You can also run <code>php bin/install.php</code> on the server, or delete <code>.env</code> and reload to start the installer again.</p>
      <?php elseif ($mode === 'install'): ?>
        <?php $drivers = $drivers ?? []; $hasMysql = in_array('mysql', $drivers, true); $hasSqlite = in_array('sqlite', $drivers, true); $useSqlite = $hasSqlite && (!$hasMysql || !empty($local)); ?>
        <p class="auth-step">Step 1 of 2 · Database</p>
        <p class="auth-sub">Choose where PMS keeps your boards and cards. You only do this once.</p>
        <form class="stack auth-form install-form" data-op="install" autocomplete="off">
          <div class="db-choice" role="radiogroup" aria-label="Database">
            <?php if ($hasMysql): ?><label class="choice"><input type="radio" name="engine" value="mysql"<?= $useSqlite ? '' : ' checked' ?>><span><strong>MySQL</strong><small>Recommended on web hosting. Create an empty database and user in your hosting panel first.</small></span></label><?php endif; ?>
            <?php if ($hasSqlite): ?><label class="choice"><input type="radio" name="engine" value="sqlite"<?= $useSqlite ? ' checked' : '' ?>><span><strong>Quick start</strong><small>No database server needed: everything is kept in one private file. Good for trying PMS or a small team.</small></span></label><?php endif; ?>
          </div>
          <?php if ($hasMysql): ?>
          <div class="mysql-fields stack">
            <div class="form-grid"><label>Host<input name="db_host" value="localhost" maxlength="190" spellcheck="false"></label><label>Port<input name="db_port" value="3306" inputmode="numeric" maxlength="5"></label></div>
            <label>Database name<input name="db_name" maxlength="64" spellcheck="false"></label>
            <div class="form-grid"><label>Database user<input name="db_user" maxlength="190" spellcheck="false"></label><label>Database password<input name="db_pass" type="password" autocomplete="new-password" maxlength="190"></label></div>
          </div>
          <?php endif; ?>
          <?php if (!$hasMysql && !$hasSqlite): ?><p class="form-error">This server's PHP has neither MySQL (pdo_mysql) nor SQLite (pdo_sqlite) support. Turn one of them on in your PHP settings and reload.</p><?php endif; ?>
          <p class="form-error" role="alert"></p>
          <button class="button primary big" type="submit"<?= $hasMysql || $hasSqlite ? '' : ' disabled' ?>>Continue</button>
        </form>
      <?php elseif ($mode === 'setup'): ?>
        <?php if (!empty($step)): ?><p class="auth-step">Step 2 of 2 · Owner account</p><?php endif; ?>
        <p>Create the owner account. The database tables are created automatically.</p>
        <form class="stack auth-form" data-op="setup" autocomplete="on">
          <?php if (!empty($needsKey)): ?><label>Setup key<input name="setup_key" type="password" autocomplete="off" required></label><?php endif; ?>
          <label>Workspace name<input name="workspace" maxlength="80" placeholder="Your team" required></label>
          <div class="form-grid">
            <label>Your name<input name="display_name" autocomplete="name" maxlength="100" required></label>
            <label>Username<input name="username" autocomplete="username" maxlength="48" pattern="[A-Za-z0-9_.\-]{3,48}" required></label>
          </div>
          <label>E-mail (for notifications and password resets)<input name="email" type="email" autocomplete="email" maxlength="190"></label>
          <label>Password<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="72" required></label>
          <p class="form-error" role="alert"></p>
          <button class="button primary big" type="submit">Create workspace</button>
        </form>
      <?php elseif ($mode === 'reset'): ?>
        <?php if (empty($token)): ?>
          <p>This link has expired or was already used. Ask an admin for a new invitation, or request a new reset link from the sign-in page.</p>
          <a class="button" href="./">Go to sign in</a>
        <?php else: ?>
          <p><?= !empty($invite) ? 'Hi ' . $e($tokenUser['display_name']) . '! Choose a password to activate your account' : 'Choose a new password for' ?> <strong>@<?= $e($tokenUser['username']) ?></strong>.</p>
          <form class="stack auth-form" data-op="reset">
            <input type="hidden" name="token" value="<?= $e($token) ?>">
            <label>New password<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="72" required></label>
            <label>Repeat password<input name="password2" type="password" autocomplete="new-password" minlength="12" maxlength="72" required></label>
            <p class="form-error" role="alert"></p>
            <button class="button primary big" type="submit">Save password</button>
          </form>
        <?php endif; ?>
      <?php else: ?>
        <p class="auth-sub">Sign in to your team workspace.</p>
        <form class="stack auth-form" data-op="login" id="login-form">
          <label>Username or e-mail<input name="username" autocomplete="username" maxlength="190" required autofocus></label>
          <label>Password<input name="password" type="password" autocomplete="current-password" maxlength="72" required></label>
          <label class="check-row"><input type="checkbox" name="remember" checked> Keep me signed in on this device</label>
          <div id="otp"></div>
          <p class="form-error" role="alert"></p>
          <button class="button primary big" type="submit">Sign in</button>
          <button class="text-button" type="button" data-auth="forgot">Forgot your password?</button>
        </form>
        <form class="stack auth-form" data-op="forgot" id="forgot-form" hidden>
          <p>Enter your username or e-mail. If the account has an e-mail address, we will send a reset link.</p>
          <label>Username or e-mail<input name="username" autocomplete="username" maxlength="190" required></label>
          <p class="form-error" role="alert"></p>
          <button class="button primary big" type="submit">Send reset link</button>
          <button class="text-button" type="button" data-auth="login">Back to sign in</button>
        </form>
      <?php endif; ?>
    </section>
  </div>
</main>
<?php endif; ?>
<div id="toasts" role="status" aria-live="polite"></div>
<script type="module" src="<?= $asset('assets/js/main.js') ?>"></script>
</body>
</html>
