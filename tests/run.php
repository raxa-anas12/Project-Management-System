<?php
declare(strict_types=1);

// Domain tests against a private in-memory SQLite database:  php tests/run.php
// Set TEST_DB_DSN (+ DB_USER/DB_PASS) to run against an EMPTY disposable MySQL database instead.

require __DIR__ . '/../app/bootstrap.php';

use Vx\Core\Db;
use Vx\Domain\Auth;
use Vx\Domain\Denied;
use Vx\Domain\Jobs;
use Vx\Domain\Workspace;

$db = new Db(getenv('TEST_DB_DSN') ?: 'sqlite::memory:', getenv('DB_USER') ?: null, getenv('DB_PASS') ?: null);
if ($db->hasTable('users') && (int) $db->val('SELECT COUNT(*) FROM users') > 0) {
    fwrite(STDERR, "Refusing to run: use an empty, disposable database.\n");
    exit(1);
}
$_SESSION = [];
$checks = 0;
function check(bool $ok, string $what): void
{
    global $checks;
    if (!$ok) {
        throw new RuntimeException('FAILED: ' . $what);
    }
    $checks++;
}
function denied(callable $fn, string $what): void
{
    try {
        $fn();
    } catch (Denied $e) {
        check(true, $what);
        return;
    }
    throw new RuntimeException('Missing refusal: ' . $what);
}
function as_user(int $id): Workspace
{
    global $db;
    return new Workspace($db, $db->one('SELECT * FROM users WHERE id=?', [$id]));
}

// Setup creates schema, owner and welcome board.
Auth::setup($db, ['workspace' => 'Studio', 'display_name' => 'Olivia Owner', 'username' => 'owner', 'email' => 'owner@example.test', 'password' => 'owner-test-password']);
check((int) $db->val('SELECT COUNT(*) FROM users') === 1, 'owner created');
check((int) $db->val('SELECT COUNT(*) FROM boards') === 1, 'welcome board created');
denied(fn() => Auth::setup($db, ['username' => 'again', 'display_name' => 'x', 'password' => 'again-test-password']), 'setup only once');
$owner = as_user(1);

$mk = function (string $u, string $role = 'member') use ($owner): Workspace {
    $r = $owner->action('userCreate', ['username' => $u, 'display_name' => ucfirst($u), 'password' => 'member-test-password', 'role' => $role, 'email' => "$u@example.test"]);
    return as_user($r['id']);
};
$ali = $mk('ali');
$sara = $mk('sara');
$olga = $mk('olga');
denied(fn() => $ali->action('userCreate', ['username' => 'x1', 'display_name' => 'X', 'password' => 'member-test-password']), 'members cannot add users');

// Boards, visibility and roles.
$design = $ali->action('boardCreate', ['name' => 'Design', 'visibility' => 'private'])['id'];
check(count($ali->board($design)['lists']) === 3, 'starter lists');
check(count($ali->board($design)['labels']) === 6, 'default labels');
denied(fn() => $sara->board($design), 'private board hidden from non-members');
check($owner->board($design)['board']['role'] === 'admin', 'workspace owner is admin everywhere');
$ali->action('memberAdd', ['board' => $design, 'user' => $sara->uid]);
$ali->action('memberAdd', ['board' => $design, 'user' => $olga->uid, 'role' => 'observer']);
check($sara->board($design)['board']['role'] === 'member', 'added member can open board');
check(($sara->notifications(0, false)['items'][0]['kind'] ?? '') === 'board.add', 'board invite notification');

$lists = $ali->board($design)['lists'];
[$todo, $doing, $done] = array_map(fn($l) => (int) $l['id'], $lists);

// Cards and free movement (no workflow restrictions).
$c1 = $sara->action('cardCreate', ['list' => $todo, 'title' => 'Logo concepts'])['id'];
$c2 = $sara->action('cardCreate', ['list' => $todo, 'title' => 'Brand colours'])['id'];
$c3 = $sara->action('cardCreate', ['list' => $todo, 'title' => 'Top card', 'index' => 'top'])['id'];
$order = fn(int $list) => array_map('intval', $db->col('SELECT id FROM cards WHERE list_id=? AND closed=0 ORDER BY position', [$list]));
check($order($todo) === [$c3, $c1, $c2], 'create at top and bottom');
denied(fn() => $olga->action('cardCreate', ['list' => $todo, 'title' => 'Nope']), 'observers cannot create cards');
denied(fn() => $olga->action('cardMove', ['card' => $c1, 'list' => $done, 'index' => 0]), 'observers cannot move');
$sara->action('cardMove', ['card' => $c1, 'list' => $done, 'index' => 0]);
$sara->action('cardMove', ['card' => $c1, 'list' => $todo, 'index' => 3]);
$sara->action('cardMove', ['card' => $c1, 'list' => $todo, 'index' => 0]);
check($order($todo) === [$c1, $c3, $c2], 'reorder within list');
for ($i = 0; $i < 60; $i++) {
    $ali->action('cardMove', ['card' => $c2, 'list' => $todo, 'index' => 1]);
    $ali->action('cardMove', ['card' => $c3, 'list' => $todo, 'index' => 1]);
}
check(count(array_unique($order($todo))) === 3, 'positions survive repeated midpoint inserts');

// Members, labels, watchers and notifications.
$ali->action('cardMember', ['card' => $c1, 'user' => $sara->uid, 'on' => 1]);
check(($sara->notifications(0, true)['items'][0]['kind'] ?? '') === 'card.member', 'assignment notification');
denied(fn() => $ali->action('cardMember', ['card' => $c1, 'user' => as_user(1)->uid === 1 ? 999 : 0, 'on' => 1]), 'unknown user cannot be assigned');
$label = (int) $ali->board($design)['labels'][0]['id'];
$ali->action('cardLabel', ['card' => $c1, 'label' => $label, 'on' => 1]);
$olga->action('cardWatch', ['card' => $c1, 'on' => 1]);
$before = $sara->unreadCount();
$ali->action('comment', ['card' => $c1, 'body' => 'Looks great @sara and @olga!']);
check($sara->unreadCount() === $before + 1, 'mention sends one notification, not two');
$olgaItems = $olga->notifications(0, false)['items'];
check($olgaItems[0]['kind'] === 'mention', 'observer mentioned');
$olga->action('comment', ['card' => $c1, 'body' => 'Observers can comment.']);
$comment = (int) $db->val('SELECT id FROM comments WHERE user_id=? ORDER BY id LIMIT 1', [$ali->uid]);
denied(fn() => $sara->action('commentEdit', ['comment' => $comment, 'body' => 'hijack']), 'only author edits comment');
$ali->action('commentEdit', ['comment' => $comment, 'body' => 'Edited']);
check($ali->card($c1)['comments'][1]['body'] === 'Edited', 'comment edited');
// Files in comments.
$fa = $ali->attachFile($c1, 'shot.png', str_repeat('a', 48), 1200, 'image/png', true);
$fb = $ali->attachFile($c1, 'notes.pdf', str_repeat('b', 48), 3400, 'application/pdf', true);
$fs = $sara->attachFile($c1, 'other.txt', str_repeat('c', 48), 10, 'text/plain', true);
check($ali->card($c1)['cover'] === null || $ali->card($c1)['cover'] !== 'a:' . $fa, 'a comment screenshot does not become the cover');
denied(fn() => $ali->action('comment', ['card' => $c1, 'body' => 'x', 'attachments' => [$fs]]), 'cannot attach someone else\'s file to your comment');
$withFiles = $ali->action('comment', ['card' => $c1, 'body' => '', 'attachments' => [$fa, $fb]])['id'];
$cm = array_values(array_filter($ali->card($c1)['comments'], fn($x) => (int) $x['id'] === (int) $withFiles))[0];
check($cm['body'] === '' && array_map('intval', array_column($cm['files'], 'id')) === [$fa, $fb], 'a comment can be just files, shown in order');
denied(fn() => $ali->action('comment', ['card' => $c1, 'body' => 'again', 'attachments' => [$fa]]), 'a file belongs to one comment');
denied(fn() => $ali->action('comment', ['card' => $c1, 'body' => '']), 'an empty comment needs text or files');
$ali->action('commentDelete', ['comment' => $withFiles]);
check((int) $db->val('SELECT COUNT(*) FROM attachments WHERE id IN (?, ?)', [$fa, $fb]) === 0, 'deleting the comment deletes its files');
$sara->action('attachDelete', ['attachment' => $fs]);
$sara->action('notifRead', ['all' => 1]);
check($sara->unreadCount() === 0, 'mark all read');

// Dates, checklists, cover, copy.
$ali->action('cardUpdate', ['card' => $c1, 'due_at' => '2030-05-01T09:30:00Z', 'description' => '**Bold** brief']);
$card = $ali->card($c1);
check($card['due_at'] === '2030-05-01 09:30:00' && $card['description'] === '**Bold** brief', 'due date and description');
denied(fn() => $ali->action('cardUpdate', ['card' => $c1, 'due_at' => 'not a date']), 'invalid date refused');
$cl = $ali->action('checklistCreate', ['card' => $c1, 'title' => 'Steps'])['id'];
$items = $ali->action('itemCreate', ['checklist' => $cl, 'text' => "Sketch\nRefine\nDeliver"])['ids'];
check(count($items) === 3, 'multi-line checklist items');
$ali->action('itemUpdate', ['item' => $items[0], 'done' => 1]);
$tile = array_values(array_filter($ali->board($design)['cards'], fn($c) => (int) $c['id'] === $c1))[0];
check((int) $tile['check_done'] === 1 && (int) $tile['check_total'] === 3 && (int) $tile['comments'] === 2, 'card badges');
$ali->action('cardUpdate', ['card' => $c1, 'cover' => 'c:purple']);
denied(fn() => $ali->action('cardUpdate', ['card' => $c1, 'cover' => 'a:999']), 'cover must be own image');
$copy = $ali->action('cardCopy', ['card' => $c1, 'list' => $doing, 'title' => 'Logo concepts (copy)'])['id'];
check(count($ali->card($copy)['checklists'][0]['items']) === 3 && $ali->card($copy)['labels'] === [$label], 'copy keeps checklist and labels');
$ali->action('attachLink', ['card' => $c1, 'url' => 'https://example.com/brief', 'name' => 'Brief']);
denied(fn() => $ali->action('attachLink', ['card' => $c1, 'url' => 'javascript:alert(1)']), 'unsafe link refused');

// Cross-board move remaps labels and drops people who cannot see the target.
$dev = $ali->action('boardCreate', ['name' => 'Development', 'visibility' => 'private'])['id'];
$devTodo = (int) $ali->board($dev)['lists'][0]['id'];
$ali->action('cardMove', ['card' => $c1, 'list' => $devTodo, 'index' => 0]);
$moved = $ali->card($c1);
$newLabel = $db->one('SELECT * FROM labels WHERE id=?', [$moved['labels'][0]]);
check((int) $moved['board_id'] === $dev && (int) $newLabel['board_id'] === $dev, 'labels follow card to new board');
check($moved['members'] === [], 'members without access removed');
denied(fn() => $sara->card($c1), 'old board members lose access after move');

// Lists, archive, delete.
$ali->action('listArchive', ['list' => $done]);
check(count($ali->board($design)['lists']) === 2, 'list archived');
$ali->action('listRestore', ['list' => $done]);
$ali->action('cardArchive', ['card' => $c2]);
check(count($ali->archived($design)['cards']) === 1, 'archived card listed');
denied(fn() => $ali->action('cardDelete', ['card' => $c3]), 'delete requires archive first');
$ali->action('cardDelete', ['card' => $c2]);
check(!$db->one('SELECT id FROM cards WHERE id=?', [$c2]), 'card deleted');
$ali->action('listSort', ['list' => $todo, 'by' => 'name']);

// Board roles and workspace visibility.
denied(fn() => $sara->action('boardUpdate', ['board' => $design, 'name' => 'Mine']), 'members cannot rename board');
denied(fn() => $ali->action('memberRemove', ['board' => $design, 'user' => $ali->uid]), 'last admin protected');
$team = $ali->action('boardCreate', ['name' => 'Team', 'visibility' => 'workspace'])['id'];
check($sara->board($team)['board']['role'] === 'viewer', 'workspace boards viewable');
denied(fn() => $sara->action('listCreate', ['board' => $team, 'name' => 'x']), 'viewers cannot edit');
$sara->action('boardJoin', ['board' => $team]);
$sara->action('listCreate', ['board' => $team, 'name' => 'Ideas']);
$ali->action('boardClose', ['board' => $team]);
denied(fn() => $sara->action('listCreate', ['board' => $team, 'name' => 'y']), 'closed board read-only');
$ali->action('boardDelete', ['board' => $team]);
check(!$db->one('SELECT id FROM boards WHERE id=?', [$team]), 'closed board deleted');

// Search and home.
check(count($ali->search('logo')['cards']) >= 1, 'search finds cards');
check(count($sara->search('Logo concepts')['cards']) === 0 || !in_array($c1, array_column($sara->search('Logo')['cards'], 'id')), 'search respects access');

// Due reminders.
$soon = $sara->action('cardCreate', ['list' => $todo, 'title' => 'Due soon'])['id'];
$sara->action('cardMember', ['card' => $soon, 'user' => $sara->uid, 'on' => 1]);
$sara->action('cardUpdate', ['card' => $soon, 'due_at' => gmdate('c', time() + 3600)]);
Jobs::reminders($db);
check(($sara->notifications(0, true)['items'][0]['kind'] ?? '') === 'due.soon', 'due-soon reminder');
Jobs::reminders($db);
check((int) $db->val("SELECT COUNT(*) FROM notifications WHERE kind='due.soon' AND card_id=?", [$soon]) === 1, 'reminder sent once');

// Accounts and security.
denied(fn() => $owner->action('userDeactivate', ['user' => 1]), 'cannot deactivate self');
$owner->action('userDeactivate', ['user' => $olga->uid]);
denied(fn() => $olga->action('comment', ['card' => $c3, 'body' => 'hi']), 'deactivated session rejected');
denied(fn() => $sara->action('passwordChange', ['current' => 'wrong', 'password' => 'another-password-1']), 'password change needs current password');
$sara->action('passwordChange', ['current' => 'member-test-password', 'password' => 'another-password-1']);
denied(fn() => $sara->action('comment', ['card' => $c3, 'body' => 'stale']), 'password change ends other sessions');
$token = Auth::createToken($db, $ali->uid, 'reset', 3600);
Auth::reset($db, ['token' => $token, 'password' => 'reset-password-123']);
denied(fn() => Auth::reset($db, ['token' => $token, 'password' => 'reset-password-456']), 'reset token single use');
check(password_verify('reset-password-123', (string) $db->val('SELECT passhash FROM users WHERE id=?', [$ali->uid])), 'password reset applied');

// Trello import.
$owner = as_user(1);
$export = [
    'name' => 'From Trello', 'desc' => 'Imported', 'prefs' => ['background' => 'green'],
    'members' => [['id' => 'm1', 'username' => 'sara', 'fullName' => 'Sara']],
    'labels' => [['id' => 'l1', 'name' => 'Urgent', 'color' => 'red_dark']],
    'lists' => [['id' => 'L2', 'name' => 'Doing', 'pos' => 2], ['id' => 'L1', 'name' => 'To Do', 'pos' => 1], ['id' => 'L3', 'name' => 'Old', 'pos' => 3, 'closed' => true]],
    'cards' => [
        ['id' => 'C1', 'name' => 'Imported card', 'desc' => 'Hello', 'idList' => 'L1', 'pos' => 1, 'due' => '2031-01-02T03:04:05.000Z', 'idLabels' => ['l1'], 'idMembers' => ['m1'],
            'attachments' => [['name' => 'Spec', 'url' => 'https://example.com/spec']]],
        ['id' => 'C2', 'name' => 'Archived', 'idList' => 'L2', 'pos' => 1, 'closed' => true],
    ],
    'checklists' => [['id' => 'K1', 'idCard' => 'C1', 'name' => 'Todo', 'checkItems' => [['name' => 'One', 'state' => 'complete', 'pos' => 1], ['name' => 'Two', 'state' => 'incomplete', 'pos' => 2]]]],
    'actions' => [['type' => 'commentCard', 'idMemberCreator' => 'zz', 'memberCreator' => ['fullName' => 'Ex Colleague'], 'date' => '2024-01-01T00:00:00Z', 'data' => ['text' => 'Old comment', 'card' => ['id' => 'C1']]]],
];
$result = $owner->action('importTrello', ['_json' => $export]);
check($result['cards'] === 2 && $result['lists'] === 3 && $result['matchedMembers'] === 1, 'import counts');
$imported = $owner->board($result['id']);
check(array_column($imported['lists'], 'name') === ['To Do', 'Doing'], 'import list order and archived list');
$ic = $owner->card((int) $imported['cards'][0]['id']);
check($ic['due_at'] === '2031-01-02 03:04:05' && count($ic['checklists'][0]['items']) === 2 && str_contains($ic['comments'][0]['body'], 'Ex Colleague'), 'import card details');
denied(fn() => $ali->action('importTrello', ['_json' => $export]), 'only admins import');
denied(fn() => $owner->action('importTrello', ['_json' => ['foo' => 1]]), 'invalid export refused');
// Trello API import: ids are kept so all comments can be added in batches, without duplicates.
$hex = fn(string $s) => substr(str_repeat(bin2hex($s), 12), 0, 24);
$tb = $hex('board');
$tc = $hex('card1');
$export2 = ['id' => $tb, 'name' => 'API board', 'lists' => [['id' => $hex('list1'), 'name' => 'To Do', 'pos' => 1]],
    'cards' => [['id' => $tc, 'name' => 'Card A', 'idList' => $hex('list1'), 'pos' => 1]],
    'actions' => [['id' => $hex('act1'), 'type' => 'commentCard', 'idMemberCreator' => 'x', 'memberCreator' => ['fullName' => 'Someone'], 'date' => '2024-01-01T00:00:00Z', 'data' => ['text' => 'From the file', 'card' => ['id' => $tc]]]]];
$r2 = $owner->action('importTrello', ['_json' => $export2]);
check(($owner->trelloBoard($tb)['id'] ?? 0) === $r2['id'] || (int) ($owner->trelloBoard($tb)['id'] ?? 0) === (int) $r2['id'], 'an imported board is found by its Trello id');
$batch = [
    ['id' => $hex('act1'), 'card' => $tc, 'text' => 'From the file', 'date' => '2024-01-01T00:00:00Z', 'fullName' => 'Someone'],
    ['id' => $hex('act2'), 'card' => $tc, 'text' => 'Older comment', 'date' => '2020-05-05T10:00:00Z', 'username' => 'sara', 'fullName' => 'Sara'],
    ['id' => $hex('act3'), 'card' => $tc, 'text' => 'By a stranger', 'date' => '2020-05-04T10:00:00Z', 'fullName' => 'Ex Worker'],
    ['id' => $hex('act4'), 'card' => $hex('nocard'), 'text' => 'Card not here', 'date' => '2020-05-04T10:00:00Z'],
];
$cr = $owner->action('importTrelloComments', ['board' => $r2['id'], 'comments' => $batch]);
check($cr['added'] === 2 && $cr['skipped'] === 2, 'comments added once; unknown cards skipped');
check($owner->action('importTrelloComments', ['board' => $r2['id'], 'comments' => $batch])['added'] === 0, 'running it again adds nothing');
$apiCard = $owner->card((int) $db->val('SELECT id FROM cards WHERE trello_id=?', [$tc]));
$bodies = array_column($apiCard['comments'], 'body');
check(in_array('Older comment', $bodies, true) && (int) array_values(array_filter($apiCard['comments'], fn($x) => $x['body'] === 'Older comment'))[0]['user_id'] === (int) $sara->uid, 'matched people keep their name on comments');
check(count(array_filter($bodies, fn($b) => str_contains($b, '**Ex Worker** (imported from Trello)'))) === 1, 'unmatched people are named in the comment');
denied(fn() => $owner->action('importTrelloComments', ['board' => $result['id'], 'comments' => $batch]), 'only boards from Trello take Trello comments');
denied(fn() => $ali->action('importTrelloComments', ['board' => $r2['id'], 'comments' => $batch]), 'only admins add Trello comments');

// Push notifications: devices, who gets a push, preferences. No network: nothing is delivered here.
$db->upgrade();
check((int) $db->setting('schema_version') === Db::SCHEMA_VERSION, 'schema upgraded');
$db->upgrade(); // a second run changes nothing and does not fail
$pa = $mk('pusha');
$pb = $mk('pushb');
$devices = fn(int $uid) => (int) $db->val('SELECT COUNT(*) FROM push_subscriptions WHERE user_id=?', [$uid]);
$queued = fn(int $uid) => (int) $db->val('SELECT COUNT(*) FROM push_queue WHERE user_id=?', [$uid]);
$fakeKey = rtrim(strtr(base64_encode("\x04" . random_bytes(64)), '+/', '-_'), '=');
$fakeAuth = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
denied(fn() => $pb->action('pushSubscribe', ['kind' => 'web', 'endpoint' => 'https://evil.example/hook', 'p256dh' => $fakeKey, 'auth' => $fakeAuth]), 'web push only to real push services');
denied(fn() => $pb->action('pushSubscribe', ['kind' => 'web', 'endpoint' => 'https://fcm.googleapis.com/fcm/send/x', 'p256dh' => 'short', 'auth' => $fakeAuth]), 'invalid browser keys refused');
denied(fn() => $pb->action('pushSubscribe', ['kind' => 'apns', 'endpoint' => 'not-hex']), 'invalid iPhone token refused');
denied(fn() => $pb->action('pushSubscribe', ['kind' => 'sms', 'endpoint' => 'x']), 'unknown device type refused');
$webSub = ['kind' => 'web', 'endpoint' => 'https://fcm.googleapis.com/fcm/send/device-one', 'p256dh' => $fakeKey, 'auth' => $fakeAuth, 'label' => 'Chrome on Windows'];
$fcmSub = ['kind' => 'fcm', 'endpoint' => 'fcm-token_' . str_repeat('a', 40)];
$pb->action('pushSubscribe', $webSub);
$pb->action('pushSubscribe', $fcmSub);
$pb->action('pushSubscribe', $fcmSub); // the same device again is not a second device
check($devices($pb->uid) === 2, 'devices registered once each');
$pa->action('pushSubscribe', $webSub);
check($devices($pb->uid) === 1 && $devices($pa->uid) === 1, 'a device follows whoever signed in on it last');
check($pb->pushConfig()['devices'] === 1, 'device count in app state');

$pushBoard = $owner->action('boardCreate', ['name' => 'Push board', 'visibility' => 'workspace'])['id'];
$pushList = (int) $owner->board($pushBoard)['lists'][0]['id'];
$pushCard = $owner->action('cardCreate', ['list' => $pushList, 'title' => 'Hero banner'])['id'];
$owner->action('memberAdd', ['board' => $pushBoard, 'user' => $pb->uid]);
check($queued($pb->uid) === 1, 'push queued when added to a board');
$owner->action('cardMember', ['card' => $pushCard, 'user' => $pb->uid, 'on' => 1]);
check($queued($pb->uid) === 2, 'push queued when added to a card');
$row = $db->one('SELECT * FROM push_queue WHERE user_id=? ORDER BY id DESC LIMIT 1', [$pb->uid]);
check($row['url'] === '#/c/' . $pushCard && $row['title'] === 'Push board' && $row['tag'] === 'card-' . $pushCard, 'push opens the card and is titled with the board');
$owner->action('comment', ['card' => $pushCard, 'body' => 'New version is up']);
check($queued($pb->uid) === 3, 'card members get a push for comments');
check($queued($owner->uid) === 0, 'nobody gets a push for their own comment');
$pb->action('profileUpdate', ['push_prefs' => ['mentions', 'bogus']]);
check((string) $db->val('SELECT push_prefs FROM users WHERE id=?', [$pb->uid]) === 'mentions', 'push preferences keep known categories only');
$owner->action('comment', ['card' => $pushCard, 'body' => 'Another comment']);
check($queued($pb->uid) === 3, 'no push for a category the person turned off');
$owner->action('comment', ['card' => $pushCard, 'body' => 'Please check @pushb']);
check($queued($pb->uid) === 4, 'mentions still push');
$pb->action('pushUnsubscribe', $fcmSub);
check($devices($pb->uid) === 0, 'device removed');
denied(fn() => $pb->action('pushTest', []), 'test needs a device');
$pa->action('pushTest', []);
check($queued($pa->uid) === 1, 'test push queued');
// Delivery bookkeeping, using a device type the sender does not know (so no network call is made).
$db->run('DELETE FROM push_subscriptions');
$db->insert('push_subscriptions', ['user_id' => $pa->uid, 'kind' => 'gone', 'endpoint' => 'x', 'endpoint_hash' => hash('sha256', 'gone|x'), 'failures' => 0, 'created_at' => Db::now()]);
Jobs::pushes($db);
check($devices($pa->uid) === 0, 'devices that unsubscribed are forgotten');
check(!Jobs::pushesPending($db), 'queue drained');

// ------------------------------------------------------------ permissions
// Everything on except "Manage roles", which only the owner has until they give it.
$all = array_merge(array_fill_keys(array_keys(Workspace::PERMISSIONS), true), ['roles.manage' => false]);
$pm = $mk('permy');
$padm = $mk('padmin', 'admin');
check($pm->state()['perms'] === $all, 'everything is allowed until the owner changes it');
denied(fn() => $padm->permissionsAdmin(), 'only the owner sees the permissions page');
denied(fn() => $padm->action('permDefaults', ['perms' => ['board.create' => false]]), 'only the owner changes the defaults');
denied(fn() => $pm->action('userPerms', ['user' => $pm->uid, 'perms' => $all]), 'members cannot change their own permissions');
denied(fn() => $owner->action('userPerms', ['user' => $owner->uid, 'perms' => null]), 'the owner always keeps every permission');

$owner->action('permDefaults', ['perms' => ['board.create' => false, 'bogus' => false]]);
check(as_user($pm->uid)->can('board.create') === false, 'default applies to members');
check(!array_key_exists('bogus', as_user($pm->uid)->permsFor($db->one('SELECT * FROM users WHERE id=?', [$pm->uid]))), 'unknown permissions are ignored');
denied(fn() => as_user($pm->uid)->action('boardCreate', ['name' => 'Nope']), 'members without board.create cannot create boards');
check(as_user($padm->uid)->action('boardCreate', ['name' => 'Admin board'])['id'] > 0, 'admins keep every permission by default');
check($owner->action('boardCreate', ['name' => 'Owner board'])['id'] > 0, 'the owner is never limited');

// Extra permission for one person: only the difference from the defaults is stored.
$owner->action('userPerms', ['user' => $pm->uid, 'perms' => $all]);
check(json_decode((string) $db->val('SELECT perms FROM users WHERE id=?', [$pm->uid]), true) === ['board.create' => true], 'only the extra permission is stored');
$pmBoard = as_user($pm->uid)->action('boardCreate', ['name' => 'Perm board', 'visibility' => 'private'])['id'];
$pmList = as_user($pm->uid)->action('listCreate', ['board' => $pmBoard, 'name' => 'Work'])['id'];
$pmCard = as_user($pm->uid)->action('cardCreate', ['list' => $pmList, 'title' => 'First'])['id'];

// Take permissions away from one person.
$owner->action('userPerms', ['user' => $pm->uid, 'perms' => array_merge($all, ['card.create' => false, 'card.delete' => false, 'list.create' => false, 'board.background' => false])]);
$p = as_user($pm->uid);
denied(fn() => $p->action('cardCreate', ['list' => $pmList, 'title' => 'Second']), 'card.create removed');
denied(fn() => $p->action('cardCopy', ['card' => $pmCard, 'list' => $pmList]), 'copying needs card.create');
denied(fn() => $p->action('listCreate', ['board' => $pmBoard, 'name' => 'More']), 'list.create removed');
denied(fn() => $p->action('boardUpdate', ['board' => $pmBoard, 'background' => 'g:aurora']), 'board.background removed');
$p->action('boardUpdate', ['board' => $pmBoard, 'name' => 'Perm board 2']);
check((string) $db->val('SELECT name FROM boards WHERE id=?', [$pmBoard]) === 'Perm board 2', 'other permissions still work');
$p->action('cardUpdate', ['card' => $pmCard, 'title' => 'First, edited']);
$cd = $p->card($pmCard);
check($cd['canEdit'] && !$cd['canCopy'] && !$cd['canDelete'] && $cd['canArchive'], 'card flags follow the permissions');
$p->action('cardArchive', ['card' => $pmCard]);
denied(fn() => $p->action('cardDelete', ['card' => $pmCard]), 'card.delete removed');
$p->action('cardRestore', ['card' => $pmCard]);
check(as_user($pm->uid)->state()['perms']['card.create'] === false, 'state tells the app what is refused');

// Reset to the defaults.
$owner->action('userPerms', ['user' => $pm->uid, 'perms' => null]);
check($db->val('SELECT perms FROM users WHERE id=?', [$pm->uid]) === null, 'reset clears the custom permissions');
denied(fn() => as_user($pm->uid)->action('boardCreate', ['name' => 'Nope again']), 'back on the defaults');
check(as_user($pm->uid)->action('cardCreate', ['list' => $pmList, 'title' => 'Second'])['id'] > 0, 'defaults allow cards again');

// Limiting an admin.
$owner->action('userPerms', ['user' => $padm->uid, 'perms' => array_merge($all, ['list.close' => false])]);
check(json_decode((string) $db->val('SELECT perms FROM users WHERE id=?', [$padm->uid]), true) === ['list.close' => false], 'admin limits stored as differences');
denied(fn() => as_user($padm->uid)->action('listArchive', ['list' => $pmList]), 'limited admin');

// New people can start with their own permissions.
$nu = $owner->action('userCreate', ['username' => 'newperm', 'display_name' => 'New Perm', 'password' => 'member-test-password', 'role' => 'member', 'perms' => array_merge($all, ['board.create' => false, 'attach.upload' => false])])['id'];
check(json_decode((string) $db->val('SELECT perms FROM users WHERE id=?', [$nu]), true) === ['attach.upload' => false], 'new member keeps only the differences');
check(as_user($nu)->can('attach.upload') === false && as_user($nu)->can('card.edit'), 'new member permissions apply');
$nd = $owner->action('userCreate', ['username' => 'newdef', 'display_name' => 'New Default', 'password' => 'member-test-password', 'role' => 'member'])['id'];
check($db->val('SELECT perms FROM users WHERE id=?', [$nd]) === null, 'new members use the defaults when nothing is chosen');
$padm2 = as_user($padm->uid);
$ad = $padm2->action('userCreate', ['username' => 'byadmin', 'display_name' => 'By Admin', 'password' => 'member-test-password', 'perms' => ['card.edit' => false]])['id'];
check($db->val('SELECT perms FROM users WHERE id=?', [$ad]) === null, 'only the owner can set permissions when adding people');
check(count($owner->permissionsAdmin()['people']) === (int) $db->val("SELECT COUNT(*) FROM users WHERE role<>'owner'"), 'permissions page lists everyone but the owner');
$owner->action('permDefaults', ['perms' => $all]);
check(as_user($nd)->can('board.create'), 'defaults restored');

// ------------------------------------------------------------------ roles
$rm = $mk('rolemgr');
$rx = $mk('roleuser');
$row = fn(Workspace $w) => $db->one('SELECT * FROM users WHERE id=?', [$w->uid]);
denied(fn() => as_user($rm->uid)->action('roleCreate', ['name' => 'Design']), 'managing roles needs Manage roles');
denied(fn() => as_user($padm->uid)->action('roleCreate', ['name' => 'Design']), 'admins cannot manage roles until the owner allows it');
denied(fn() => as_user($rm->uid)->rolesAdmin(), 'the Roles page needs Manage roles');
$owner->action('permDefaults', ['perms' => array_merge($all, ['board.create' => false])]);
$design = $owner->action('roleCreate', ['name' => 'Designers', 'color' => '#FF00aa', 'icon' => '🎨', 'perms' => ['board.create', 'roles.manage']])['id'];
$saved = $db->one('SELECT * FROM roles WHERE id=?', [$design]);
check($saved['color'] === '#ff00aa' && $saved['icon'] === '🎨' && $saved['perms'] === '[]', 'role saved as a name, colour and emoji only');
denied(fn() => $owner->action('roleCreate', ['name' => 'designers']), 'role names are unique');
denied(fn() => $owner->action('roleCreate', ['name' => 'Bad', 'icon' => '<b>x</b>']), 'role icon must be an emoji');
$owner->action('roleAssign', ['role' => $design, 'user' => $rm->uid, 'on' => 1]);
check(!as_user($rm->uid)->can('board.create') && !as_user($rm->uid)->can('roles.manage'), 'a role never adds permissions');
check((int) $db->val("SELECT COUNT(*) FROM notifications WHERE user_id=? AND kind='role.add'", [$rm->uid]) === 1, 'people hear when they get a role');
check(((array) as_user($rx->uid)->state()['roles']['roleMap'])[$rm->uid] === [$design], 'everyone sees who has which role');
check(!isset($owner->rolesAdmin()['roles'][0]['perms']) && !isset($owner->permissionsAdmin()['people'][0]['fromRoles']), 'no role permissions are sent to the pages');
// Manage roles is given directly, like any other permission.
$owner->action('userPerms', ['user' => $rm->uid, 'perms' => array_merge(as_user($rm->uid)->permsFor($row($rm)), ['roles.manage' => true])]);
$rmw = as_user($rm->uid);
check($rmw->can('roles.manage') && !$rmw->can('board.create'), 'Manage roles can be given on its own');
$helpers = $rmw->action('roleCreate', ['name' => 'Helpers', 'color' => '#22aa55'])['id'];
as_user($rm->uid)->action('roleAssign', ['role' => $helpers, 'user' => $rx->uid, 'on' => 1]);
check(!as_user($rx->uid)->can('board.create'), 'role managers can give roles, which add nothing');
$cleaners = $owner->action('roleCreate', ['name' => 'Cleaners'])['id'];
as_user($rm->uid)->action('roleUpdate', ['role' => $cleaners, 'name' => 'Tidy crew', 'perms' => ['card.delete']]);
check($db->val('SELECT name FROM roles WHERE id=?', [$cleaners]) === 'Tidy crew' && $db->val('SELECT perms FROM roles WHERE id=?', [$cleaners]) === '[]', 'role managers can rename any role; permissions sent with it are ignored');
// Older roles that still have permissions stored no longer grant them.
$db->run('UPDATE roles SET perms=? WHERE id=?', ['["board.create"]', $helpers]);
check(!as_user($rx->uid)->can('board.create'), 'permissions stored on old roles are ignored');
$owner->action('roleOrder', ['roles' => [$cleaners, $design]]);
check(array_column($owner->roleDirectory()['roles'], 'id') === [$cleaners, $design, $helpers], 'roles can be reordered');
$owner->action('roleAssign', ['role' => $design, 'user' => $rm->uid, 'on' => 0]);
check(as_user($rm->uid)->can('roles.manage'), 'taking a role away leaves directly given permissions alone');
$owner->action('roleDelete', ['role' => $helpers]);
check((int) $db->val('SELECT COUNT(*) FROM user_roles WHERE role_id=?', [$helpers]) === 0, 'deleting a role removes it from everyone');
check($owner->person($rx->uid)['roles'] === [], 'profile lists remaining roles');
$owner->action('roleAssign', ['role' => $design, 'user' => $rx->uid, 'on' => 1]);
check($owner->person($rx->uid)['roles'] === [$design], 'profile lists the role');
$owner->action('permDefaults', ['perms' => $all]);

// ----------------------------------------------------------- status, mood and profile
$rx2 = as_user($rx->uid);
$db->run('UPDATE users SET last_seen=? WHERE id=?', [Db::now(), $rx->uid]);
$r = $rx2->action('statusSet', ['emoji' => '🎧', 'text' => 'Deep work', 'minutes' => 60, 'presence' => 'busy']);
check($r['status']['text'] === 'Deep work' && $r['presence'] === 'busy' && $r['chosen'] === 'busy', 'status and presence saved');
$card = $owner->person($rx->uid);
check($card['status']['emoji'] === '🎧' && $card['presence'] === 'busy' && $card['status']['until'] !== null, 'others see the status');
$db->run('UPDATE users SET status_until=? WHERE id=?', [Db::now(-5), $rx->uid]);
check($owner->person($rx->uid)['status'] === null, 'statuses clear themselves');
as_user($rx->uid)->action('statusSet', ['presence' => 'invisible']);
check($owner->person($rx->uid)['presence'] === 'offline' && $owner->person($rx->uid)['last_seen'] === null, 'invisible people look offline');
check(as_user($rx->uid)->person($rx->uid)['chosen'] === 'invisible', 'you still see your own choice');
check(!array_key_exists('last_seen', $owner->members()[0]) && array_key_exists('presence', $owner->members()[0]), 'directory shows presence, not last seen');
denied(fn() => as_user($rx->uid)->action('statusSet', ['emoji' => '<script>', 'text' => 'x']), 'status emoji checked');
as_user($rx->uid)->action('statusSet', ['emoji' => '', 'text' => '']);
check($owner->person($rx->uid)['status'] === null, 'status cleared');
as_user($rx->uid)->action('profileUpdate', ['bio' => 'Hi there', 'profile_color' => '#123ABC']);
$card = $owner->person($rx->uid);
check($card['bio'] === 'Hi there' && $card['profile_color'] === '#123abc', 'bio and profile colour');

// ----------------------------------------------------------- sign-in limits
// A whole office behind one IP can sign in: only wrong passwords and codes count.
$ip = '203.0.113.7';
$mk('officeone');
$mk('officetwo');
$signIn = function (string $u, string $p, string $from = '') use ($db, $ip) {
    try {
        return @Auth::login($db, ['username' => $u, 'password' => $p], $from ?: $ip);
    } catch (Denied $e) {
        return ['error' => $e->getMessage()];
    }
};
for ($i = 0; $i < 70; $i++) {
    $r = $signIn('officeone', 'member-test-password');
}
check(($r['ok'] ?? false) === true, '70 good sign-ins from one IP are all let in');
for ($i = 0; $i < 10; $i++) {
    $signIn('officetwo', 'wrong-password');
}
check(str_contains($signIn('officetwo', 'member-test-password')['error'] ?? '', 'Too many'), 'an account waits after 10 wrong passwords');
check(($signIn('officeone', 'member-test-password')['ok'] ?? false) === true, 'other people on that IP can still sign in');
for ($i = 0; $i < 60; $i++) {
    $signIn('nobody' . $i, 'wrong-password');
}
check(str_contains($signIn('officeone', 'member-test-password')['error'] ?? '', 'Too many'), 'an IP waits after 60 wrong passwords');
check(($signIn('officeone', 'member-test-password', '198.51.100.1')['ok'] ?? false) === true, 'other IPs are not affected');
$_SESSION = [];

// ----------------------------------------------------------- deadlock retry
$tries = 0;
$out = $db->tx(function () use (&$tries) {
    if (++$tries < 3) {
        $e = new PDOException('SQLSTATE[40001]: Serialization failure: 1213 Deadlock found');
        $e->errorInfo = ['40001', 1213, 'Deadlock found'];
        throw $e;
    }
    return 'saved';
});
check($out === 'saved' && $tries === 3, 'a deadlocked change is retried');
$tries = 0;
try {
    $db->tx(function () use (&$tries) {
        $tries++;
        throw new RuntimeException('boom');
    });
} catch (RuntimeException $e) {
}
check($tries === 1, 'other errors are not retried');

// Branding: teal is the default accent; only the owner can set or remove the workspace logo.
check(as_user(1)->workspaceSettings()['accent'] === '#08777a', 'teal is the default accent');
check(as_user(1)->workspaceSettings()['logo'] === null, 'no logo by default');
$logoAdmin = $mk('logoadmin', 'admin');
$key1 = bin2hex(random_bytes(16));
denied(fn() => $logoAdmin->setLogo($key1), 'admins cannot change the logo');
denied(fn() => $ali->setLogo($key1), 'members cannot change the logo');
denied(fn() => as_user(1)->setLogo('../etc/passwd'), 'logo key must be a storage key');
as_user(1)->setLogo($key1);
check(Workspace::logoKey($db) === $key1 && as_user(1)->workspaceSettings()['logo'] === $key1, 'owner sets the logo');
check($ali->workspaceSettings()['logo'] === $key1, 'everyone sees the logo');
denied(fn() => $logoAdmin->action('logoRemove', []), 'admins cannot remove the logo');
check(as_user(1)->action('logoRemove', [])['logo'] === null && Workspace::logoKey($db) === '', 'owner removes the logo');
$fav = bin2hex(random_bytes(16));
denied(fn() => $logoAdmin->setFavicon($fav), 'admins cannot change the favicon');
denied(fn() => $ali->setFavicon($fav), 'members cannot change the favicon');
denied(fn() => as_user(1)->setBrandImage('avatar', $fav), 'only logo and favicon are brand images');
as_user(1)->setFavicon($fav);
check(Workspace::brandKey($db, 'favicon') === $fav && $ali->workspaceSettings()['favicon'] === $fav, 'owner sets the favicon');
check(Workspace::logoKey($db) === '', 'the favicon does not change the logo');
denied(fn() => $ali->action('faviconRemove', []), 'members cannot remove the favicon');
check(as_user(1)->action('faviconRemove', [])['favicon'] === null && Workspace::brandKey($db, 'favicon') === '', 'owner removes the favicon');

echo "Passed $checks checks.\n";
