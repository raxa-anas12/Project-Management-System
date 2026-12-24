<?php
declare(strict_types=1);

namespace Vx\Domain;

use DateTime;
use DateTimeZone;
use Throwable;
use Vx\Core\Db;
use Vx\Core\Env;
use Vx\Core\Mailer;

/**
 * The signed-in user's view of the workspace. Every read and write checks permissions here.
 *
 * Workspace roles: owner, admin, member. Owners and admins act as board admins on every board.
 * Board roles: admin (manage board + members), member (edit content), observer (view + comment).
 * Workspace-visible boards can be viewed by every member ("viewer") and joined.
 */
final class Workspace
{
    use Boards, Lists, Cards, CardParts, People, Notices, TrelloImport, Devices, Permissions, Roles;

    public const GRADIENTS = ['teal', 'noir', 'ocean', 'sunset', 'forest', 'grape', 'ember', 'midnight', 'aurora', 'slate', 'rose', 'sand'];
    public const IMAGES = ['stars', 'mist'];
    public const DEFAULT_BACKGROUND = 'c:#000000';
    /** Largest board background image, in MB. Kept as uploaded (no recompression) so it stays sharp. */
    public const BACKGROUND_MAX_MB = 20;
    /** Largest workspace logo, in MB. Only the owner can upload one; without it the app shows the "PMS" text. */
    public const LOGO_MAX_MB = 2;
    /** Largest workspace favicon (browser tab icon), in MB. Owner only; without it the tab shows the logo, then the PMS icon. */
    public const FAVICON_MAX_MB = 1;
    /** Owner-uploaded brand images: setting key => [largest size in MB, accepted types]. Stored as uploads/<kind>-<key>. */
    public const BRAND_IMAGES = [
        'logo' => [self::LOGO_MAX_MB, ['image/png', 'image/jpeg', 'image/webp']],
        'favicon' => [self::FAVICON_MAX_MB, ['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon']],
    ];
    public const LABEL_COLORS = ['green', 'yellow', 'orange', 'red', 'purple', 'blue', 'sky', 'lime', 'pink', 'black'];
    public const STEP = 65536.0;

    /** key => [group, label, hint]. Labels read as "can …" and are used in error messages. */
    public const PERMISSIONS = [
        'board.create' => ['Boards', 'Create boards', 'Start new boards from the sidebar, Home or the Create menu.'],
        'board.edit' => ['Boards', 'Rename boards and edit descriptions', 'Also needs board admin on that board.'],
        'board.background' => ['Boards', 'Change board backgrounds', 'Colours, gradients and uploaded photos. Also needs board admin.'],
        'board.visibility' => ['Boards', 'Change board visibility', 'Private or visible to the whole workspace. Also needs board admin.'],
        'board.share' => ['Boards', 'Add and remove board members', 'Invite people to a board and change their board role. Also needs board admin.'],
        'board.close' => ['Boards', 'Close, reopen and delete boards', 'Also needs board admin.'],
        'board.labels' => ['Boards', 'Create, edit and delete labels', 'The coloured labels of a board.'],
        'list.create' => ['Lists', 'Create lists', ''],
        'list.edit' => ['Lists', 'Rename, move and sort lists', 'Includes dragging lists to a new place.'],
        'list.close' => ['Lists', 'Close and restore lists', ''],
        'card.create' => ['Cards', 'Create and copy cards', ''],
        'card.edit' => ['Cards', 'Edit cards', 'Title, description, dates, labels, members, checklists and cover.'],
        'card.move' => ['Cards', 'Move cards', 'Drag cards to another place or list, or move them to another board.'],
        'card.archive' => ['Cards', 'Archive and restore cards', ''],
        'card.delete' => ['Cards', 'Delete cards permanently', 'Only archived cards can be deleted.'],
        'comment.create' => ['Comments & files', 'Write comments', 'Includes editing their own comments.'],
        'attach.upload' => ['Comments & files', 'Add attachments', 'Upload files and add links to cards.'],
        'attach.delete' => ['Comments & files', 'Remove attachments', ''],
        'roles.manage' => ['Workspace', 'Manage roles', 'Create, edit and delete roles and give them to people. Roles are names and colours only, so this never gives anyone more permissions.'],
    ];

    /** Permissions nobody but the owner has until the owner gives them (by default, by role or per person). */
    public const PERMS_OFF_BY_DEFAULT = ['roles.manage'];

    /** Which permission each action needs (checked before the action runs). Actions not listed need none. */
    private const OP_PERMS = [
        'boardCreate' => 'board.create', 'importTrello' => 'board.create', 'importTrelloComments' => 'board.create',
        'boardClose' => 'board.close', 'boardReopen' => 'board.close', 'boardDelete' => 'board.close',
        'memberAdd' => 'board.share', 'memberRole' => 'board.share',
        'labelCreate' => 'board.labels', 'labelUpdate' => 'board.labels', 'labelDelete' => 'board.labels',
        'listCreate' => 'list.create',
        'listUpdate' => 'list.edit', 'listMove' => 'list.edit', 'listSort' => 'list.edit',
        'listArchive' => 'list.close', 'listRestore' => 'list.close', 'listArchiveCards' => 'card.archive',
        'cardCreate' => 'card.create', 'cardCopy' => 'card.create',
        'cardUpdate' => 'card.edit', 'cardLabel' => 'card.edit', 'cardMember' => 'card.edit',
        'checklistCreate' => 'card.edit', 'checklistUpdate' => 'card.edit', 'checklistDelete' => 'card.edit',
        'itemCreate' => 'card.edit', 'itemUpdate' => 'card.edit', 'itemDelete' => 'card.edit',
        'cardMove' => 'card.move',
        'cardArchive' => 'card.archive', 'cardRestore' => 'card.archive',
        'cardDelete' => 'card.delete',
        'comment' => 'comment.create', 'commentCreate' => 'comment.create', 'commentEdit' => 'comment.create',
        'attachLink' => 'attach.upload', 'attachRename' => 'attach.upload',
        'attachDelete' => 'attach.delete',
        'roleCreate' => 'roles.manage', 'roleUpdate' => 'roles.manage', 'roleDelete' => 'roles.manage',
        'roleOrder' => 'roles.manage', 'roleAssign' => 'roles.manage',
    ];

    public Db $db;
    public array $user;
    public int $uid;


    /** op => method. Every write runs in one transaction. */
    private const ACTIONS = [
        'boardCreate' => 'boardCreate', 'boardUpdate' => 'boardUpdate', 'boardStar' => 'boardStar',
        'boardClose' => 'boardClose', 'boardReopen' => 'boardReopen', 'boardDelete' => 'boardDelete',
        'boardJoin' => 'boardJoin', 'boardLeave' => 'boardLeave',
        'memberAdd' => 'memberAdd', 'memberRole' => 'memberRole', 'memberRemove' => 'memberRemove',
        'labelCreate' => 'labelCreate', 'labelUpdate' => 'labelUpdate', 'labelDelete' => 'labelDelete',
        'listCreate' => 'listCreate', 'listUpdate' => 'listUpdate', 'listMove' => 'listMove',
        'listArchive' => 'listArchive', 'listRestore' => 'listRestore', 'listArchiveCards' => 'listArchiveCards',
        'listSort' => 'listSort',
        'cardCreate' => 'cardCreate', 'cardUpdate' => 'cardUpdate', 'cardMove' => 'cardMove',
        'cardCopy' => 'cardCopy', 'cardArchive' => 'cardArchive', 'cardRestore' => 'cardRestore',
        'cardDelete' => 'cardDelete', 'cardLabel' => 'cardLabel', 'cardMember' => 'cardMember',
        'cardWatch' => 'cardWatch',
        'checklistCreate' => 'checklistCreate', 'checklistUpdate' => 'checklistUpdate',
        'checklistDelete' => 'checklistDelete', 'itemCreate' => 'itemCreate', 'itemUpdate' => 'itemUpdate',
        'itemDelete' => 'itemDelete',
        'comment' => 'commentCreate', 'commentCreate' => 'commentCreate', 'commentEdit' => 'commentEdit', 'commentDelete' => 'commentDelete',
        'attachLink' => 'attachLink', 'attachRename' => 'attachRename', 'attachDelete' => 'attachDelete',
        'notifRead' => 'notifRead',
        'userCreate' => 'userCreate', 'userUpdate' => 'userUpdate', 'userDeactivate' => 'userDeactivate',
        'userReactivate' => 'userReactivate', 'userInvite' => 'userInvite',
        'profileUpdate' => 'profileUpdate', 'passwordChange' => 'passwordChange',
        'twofaStart' => 'twofaStart', 'twofaEnable' => 'twofaEnable', 'twofaDisable' => 'twofaDisable',
        'settingsUpdate' => 'settingsUpdate', 'mailTest' => 'mailTest', 'logoRemove' => 'logoRemove', 'faviconRemove' => 'faviconRemove',
        'importTrello' => 'importTrello', 'importTrelloComments' => 'importTrelloComments',
        'pushSubscribe' => 'pushSubscribe', 'pushUnsubscribe' => 'pushUnsubscribe', 'pushTest' => 'pushTest',
        'permDefaults' => 'permDefaults', 'userPerms' => 'userPerms',
        'roleCreate' => 'roleCreate', 'roleUpdate' => 'roleUpdate', 'roleDelete' => 'roleDelete',
        'roleOrder' => 'roleOrder', 'roleAssign' => 'roleAssign', 'statusSet' => 'statusSet',
    ];

    public function __construct(Db $db, array $user)
    {
        $this->db = $db;
        $this->user = $user;
        $this->uid = (int) $user['id'];
    }

    // ---------------------------------------------------------------- helpers

    public function require(bool $ok, string $message, int $status = 403): void
    {
        if (!$ok) {
            throw new Denied($message, $status);
        }
    }

    public function isOwner(): bool
    {
        return $this->user['role'] === 'owner';
    }

    public function isAdmin(): bool
    {
        return in_array($this->user['role'], ['owner', 'admin'], true);
    }

    public function str(array $d, string $key, int $max, bool $required = false, string $label = ''): string
    {
        $value = $d[$key] ?? '';
        $value = is_scalar($value) ? (string) $value : '';
        $value = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $value);
        $value = trim($value ?? '');
        $label = $label ?: ucfirst(str_replace('_', ' ', $key));
        $this->require(!$required || $value !== '', "$label is required.", 422);
        $this->require(mb_strlen($value) <= $max, "$label must be $max characters or fewer.", 422);
        return $value;
    }

    public function int(array $d, string $key): int
    {
        $value = $d[$key] ?? 0;
        return is_numeric($value) ? (int) $value : 0;
    }

    public function flag(array $d, string $key): int
    {
        $value = $d[$key] ?? false;
        return ($value === true || $value === 1 || $value === '1' || $value === 'true' || $value === 'on') ? 1 : 0;
    }

    /** Accepts '', null, 'Y-m-d H:i:s' or ISO-8601 and returns a UTC 'Y-m-d H:i:s' string or null. */
    public function date(array $d, string $key): ?string
    {
        $value = $d[$key] ?? null;
        if ($value === null || $value === '') {
            return null;
        }
        $this->require(is_string($value) && strlen($value) <= 40, 'Choose a valid date.', 422);
        try {
            $date = new DateTime($value, new DateTimeZone('UTC'));
        } catch (Throwable $e) {
            throw new Denied('Choose a valid date.', 422);
        }
        $date->setTimezone(new DateTimeZone('UTC'));
        $year = (int) $date->format('Y');
        $this->require($year >= 2000 && $year <= 2100, 'Choose a date between 2000 and 2100.', 422);
        return $date->format('Y-m-d H:i:s');
    }

    public function publicUser(array $u): array
    {
        return [
            'id' => (int) $u['id'],
            'username' => $u['username'],
            'display_name' => $u['display_name'],
            'avatar' => $u['avatar'] ?? null,
        ];
    }

    public function touch(int $boardId): void
    {
        $this->db->run('UPDATE boards SET revision=revision+1 WHERE id=?', [$boardId]);
    }

    public function log(int $boardId, ?int $cardId, string $kind, array $data = []): void
    {
        $this->db->insert('activity', [
            'board_id' => $boardId,
            'card_id' => $cardId,
            'user_id' => $this->uid,
            'kind' => $kind,
            'data' => json_encode($data, JSON_UNESCAPED_UNICODE),
            'created_at' => Db::now(),
        ]);
        $this->touch($boardId);
    }

    // ------------------------------------------------------------ permissions

    public function roleOn(array $board): ?string
    {
        if ($this->isAdmin()) {
            return 'admin';
        }
        $member = $this->db->val('SELECT role FROM board_members WHERE board_id=? AND user_id=?', [(int) $board['id'], $this->uid]);
        return $member ?: (($board['visibility'] ?? '') === 'workspace' ? 'viewer' : null);
    }

    public function forgetRoles(): void
    {

    }

    public function viewBoard(int $id): array
    {
        $board = $this->db->one('SELECT * FROM boards WHERE id=?', [$id]);
        $this->require($board !== null && $this->roleOn($board) !== null, 'This board is unavailable.', 404);
        $board['role'] = $this->roleOn($board);
        return $board;
    }

    public function editBoard(int $id): array
    {
        $board = $this->viewBoard($id);
        $this->require(in_array($board['role'], ['admin', 'member'], true), 'You can view this board but not change it.');
        $this->require(!(int) $board['closed'], 'This board is closed. Reopen it to make changes.');
        return $board;
    }

    public function manageBoard(int $id, bool $allowClosed = false): array
    {
        $board = $this->viewBoard($id);
        $this->require($board['role'] === 'admin', 'Only board admins can do that.');
        $this->require($allowClosed || !(int) $board['closed'], 'This board is closed. Reopen it first.');
        return $board;
    }

    public function viewCard(int $id): array
    {
        $card = $this->db->one(
            'SELECT c.*, l.name AS list_name, l.closed AS list_closed, b.name AS board_name, b.visibility, b.closed AS board_closed
             FROM cards c JOIN lists l ON l.id=c.list_id JOIN boards b ON b.id=c.board_id WHERE c.id=?',
            [$id],
        );
        $this->require($card !== null, 'This card is unavailable.', 404);
        $role = $this->roleOn(['id' => $card['board_id'], 'visibility' => $card['visibility']]);
        $this->require($role !== null, 'This card is unavailable.', 404);
        $card['role'] = $role;
        return $card;
    }

    public function editCard(int $id, bool $allowArchived = false): array
    {
        $card = $this->viewCard($id);
        $this->require(in_array($card['role'], ['admin', 'member'], true), 'You can view this card but not change it.');
        $this->require(!(int) $card['board_closed'], 'This board is closed. Reopen it to make changes.');
        $this->require($allowArchived || !(int) $card['closed'], 'This card is archived. Send it back to the board first.');
        return $card;
    }

    public function commentCard(int $id): array
    {
        $card = $this->viewCard($id);
        $this->require(in_array($card['role'], ['admin', 'member', 'observer'], true), 'Join this board to comment.');
        $this->require(!(int) $card['board_closed'], 'This board is closed.');
        return $card;
    }

    /** Board ids the user can open. */
    public function visibleBoardIds(): array
    {
        if ($this->isAdmin()) {
            return array_map('intval', $this->db->col('SELECT id FROM boards'));
        }
        return array_map('intval', $this->db->col(
            "SELECT b.id FROM boards b LEFT JOIN board_members m ON m.board_id=b.id AND m.user_id=?
             WHERE m.user_id IS NOT NULL OR b.visibility='workspace'",
            [$this->uid],
        ));
    }

    // ------------------------------------------------------------------ reads

    public function state(): array
    {
        $me = $this->user;
        $me['twofa'] = !empty($me['otp_secret']);
        unset($me['passhash'], $me['otp_secret'], $me['otp_last'], $me['perms']);
        $me['status'] = self::statusOf($me);
        return [
            'me' => $me,
            'workspace' => $this->workspaceSettings(),
            'boards' => $this->boardSummaries(),
            'unread' => $this->unreadCount(),
            'mail' => Mailer::configured(),
            'isAdmin' => $this->isAdmin(),
            'perms' => $this->permsFor($this->user),
            'roles' => $this->roleDirectory(),
            'maxUploadMb' => self::maxUploadMb(),
            'push' => $this->pushConfig(),
        ];
    }

    public static function maxUploadMb(): int
    {
        return max(1, min(1024, Env::int('MAX_UPLOAD_MB', 100)));
    }

    public function workspaceSettings(): array
    {
        $rows = $this->db->all('SELECT k, v FROM settings');
        $s = array_column($rows, 'v', 'k');
        return [
            'name' => $s['workspace_name'] ?? 'PMS',
            'accent' => $s['accent'] ?? '#08777a',
            'wallpaper' => $s['wallpaper'] ?? 'plain',
            'opacity' => (int) ($s['opacity'] ?? 88),
            'blur' => (int) ($s['blur'] ?? 14),
            'logo' => preg_match('/^[a-f0-9]{32}$/D', (string) ($s['logo'] ?? '')) ? $s['logo'] : null,
            'favicon' => preg_match('/^[a-f0-9]{32}$/D', (string) ($s['favicon'] ?? '')) ? $s['favicon'] : null,
        ];
    }

    /** Storage key of an uploaded brand image ('logo' or 'favicon', served as ?op=<kind>&k=KEY), or '' when there is none. */
    public static function brandKey(Db $db, string $kind): string
    {
        if (!isset(self::BRAND_IMAGES[$kind])) {
            return '';
        }
        $key = (string) $db->setting($kind, '');
        return preg_match('/^[a-f0-9]{32}$/D', $key) ? $key : '';
    }

    /** Storage key of the uploaded workspace logo, or '' for the "PMS" text. */
    public static function logoKey(Db $db): string
    {
        return self::brandKey($db, 'logo');
    }

    public function boardSummaries(): array
    {
        $rows = $this->db->all(
            "SELECT b.id, b.name, b.background, b.visibility, b.closed, m.role AS member_role, p.starred, p.viewed_at,
                    (SELECT COUNT(*) FROM cards c JOIN lists l ON l.id=c.list_id WHERE c.board_id=b.id AND c.closed=0 AND l.closed=0) AS card_count
             FROM boards b
             LEFT JOIN board_members m ON m.board_id=b.id AND m.user_id=?
             LEFT JOIN board_prefs p ON p.board_id=b.id AND p.user_id=?
             " . ($this->isAdmin() ? '' : "WHERE m.user_id IS NOT NULL OR b.visibility='workspace'") . "
             ORDER BY b.name",
            [$this->uid, $this->uid],
        );
        foreach ($rows as &$row) {
            $row['id'] = (int) $row['id'];
            $row['closed'] = (int) $row['closed'];
            $row['starred'] = (int) ($row['starred'] ?? 0);
            $row['card_count'] = (int) $row['card_count'];
            $row['member'] = $row['member_role'] !== null;
            $row['role'] = $this->isAdmin() ? 'admin' : ($row['member_role'] ?: 'viewer');
            unset($row['member_role']);
        }
        return $rows;
    }

    public function home(): array
    {
        $cards = $this->db->all(
            'SELECT c.id, c.title, c.due_at, c.due_complete, c.board_id, b.name AS board_name, b.background, l.name AS list_name
             FROM card_members cm JOIN cards c ON c.id=cm.card_id JOIN lists l ON l.id=c.list_id JOIN boards b ON b.id=c.board_id
             WHERE cm.user_id=? AND c.closed=0 AND l.closed=0 AND b.closed=0
             ORDER BY (c.due_at IS NULL), c.due_at, c.id DESC LIMIT 60',
            [$this->uid],
        );
        return ['boards' => $this->boardSummaries(), 'cards' => $cards];
    }

    public function board(int $id): array
    {
        $board = $this->viewBoard($id);
        $now = Db::now();
        if ($this->db->one('SELECT 1 FROM board_prefs WHERE user_id=? AND board_id=?', [$this->uid, $id])) {
            $this->db->run('UPDATE board_prefs SET viewed_at=? WHERE user_id=? AND board_id=?', [$now, $this->uid, $id]);
        } else {
            $this->db->insert('board_prefs', ['user_id' => $this->uid, 'board_id' => $id, 'starred' => 0, 'viewed_at' => $now]);
        }
        $board['starred'] = (int) $this->db->val('SELECT starred FROM board_prefs WHERE user_id=? AND board_id=?', [$this->uid, $id]);
        $board['member'] = (bool) $this->db->one('SELECT 1 FROM board_members WHERE board_id=? AND user_id=?', [$id, $this->uid]);
        $lists = $this->db->all('SELECT id, name, position FROM lists WHERE board_id=? AND closed=0 ORDER BY position, id', [$id]);
        $cards = $this->db->all(
            "SELECT c.id, c.list_id, c.title, c.position, c.start_at, c.due_at, c.due_complete, c.cover,
                    CASE WHEN c.description IS NULL OR c.description='' THEN 0 ELSE 1 END AS has_desc,
                    (SELECT COUNT(*) FROM comments x WHERE x.card_id=c.id) AS comments,
                    (SELECT COUNT(*) FROM attachments a WHERE a.card_id=c.id) AS attachments,
                    (SELECT COUNT(*) FROM checklist_items i JOIN checklists k ON k.id=i.checklist_id WHERE k.card_id=c.id) AS check_total,
                    (SELECT COUNT(*) FROM checklist_items i JOIN checklists k ON k.id=i.checklist_id WHERE k.card_id=c.id AND i.done=1) AS check_done,
                    (SELECT COUNT(*) FROM card_watchers w WHERE w.card_id=c.id AND w.user_id=?) AS watching
             FROM cards c JOIN lists l ON l.id=c.list_id
             WHERE c.board_id=? AND c.closed=0 AND l.closed=0 ORDER BY c.position, c.id",
            [$this->uid, $id],
        );
        $labels = [];
        foreach ($this->db->all(
            'SELECT cl.card_id, cl.label_id FROM card_labels cl JOIN cards c ON c.id=cl.card_id WHERE c.board_id=? AND c.closed=0',
            [$id],
        ) as $row) {
            $labels[$row['card_id']][] = (int) $row['label_id'];
        }
        $members = [];
        foreach ($this->db->all(
            'SELECT cm.card_id, cm.user_id FROM card_members cm JOIN cards c ON c.id=cm.card_id WHERE c.board_id=? AND c.closed=0',
            [$id],
        ) as $row) {
            $members[$row['card_id']][] = (int) $row['user_id'];
        }
        foreach ($cards as &$card) {
            $card['labels'] = $labels[$card['id']] ?? [];
            $card['members'] = $members[$card['id']] ?? [];
        }
        return [
            'board' => $board,
            'lists' => $lists,
            'cards' => $cards,
            'labels' => $this->db->all('SELECT id, name, color FROM labels WHERE board_id=? ORDER BY id', [$id]),
            'members' => $this->boardMembers($id),
        ];
    }

    public function boardMembers(int $boardId): array
    {
        return array_map(fn(array $u) => self::publicPerson($u), $this->db->all(
            'SELECT u.id, u.username, u.display_name, u.avatar, m.role, u.presence, u.status_emoji, u.status_text, u.status_until, u.last_seen
             FROM board_members m JOIN users u ON u.id=m.user_id
             WHERE m.board_id=? AND u.active=1 ORDER BY u.display_name',
            [$boardId],
        ));
    }

    public function archived(int $boardId): array
    {
        $this->viewBoard($boardId);
        return [
            'cards' => $this->db->all(
                'SELECT c.id, c.title, c.list_id, l.name AS list_name, c.updated_at FROM cards c JOIN lists l ON l.id=c.list_id
                 WHERE c.board_id=? AND c.closed=1 ORDER BY c.updated_at DESC LIMIT 200',
                [$boardId],
            ),
            'lists' => $this->db->all('SELECT id, name FROM lists WHERE board_id=? AND closed=1 ORDER BY id DESC', [$boardId]),
        ];
    }

    public function card(int $id): array
    {
        $card = $this->viewCard($id);
        $card['labels'] = array_map('intval', $this->db->col('SELECT label_id FROM card_labels WHERE card_id=?', [$id]));
        $card['members'] = array_map('intval', $this->db->col('SELECT user_id FROM card_members WHERE card_id=?', [$id]));
        $card['watching'] = (bool) $this->db->one('SELECT 1 FROM card_watchers WHERE card_id=? AND user_id=?', [$id, $this->uid]);
        $checklists = $this->db->all('SELECT id, title, position FROM checklists WHERE card_id=? ORDER BY position, id', [$id]);
        $items = [];
        if ($checklists) {
            $ids = array_column($checklists, 'id');
            foreach ($this->db->all(
                'SELECT id, checklist_id, text, done, position FROM checklist_items WHERE checklist_id IN (' . Db::in($ids) . ') ORDER BY position, id',
                $ids,
            ) as $item) {
                $items[$item['checklist_id']][] = $item;
            }
        }
        foreach ($checklists as &$list) {
            $list['items'] = $items[$list['id']] ?? [];
        }
        unset($list);
        $card['checklists'] = $checklists;
        $card['attachments'] = $this->db->all(
            'SELECT a.id, a.name, a.url, a.mime, a.size_bytes, a.user_id, a.created_at, a.comment_id, a.storage_key IS NOT NULL AS is_file, u.display_name AS uploader
             FROM attachments a LEFT JOIN users u ON u.id=a.user_id WHERE a.card_id=? ORDER BY a.id DESC',
            [$id],
        );
        $card['comments'] = $this->db->all(
            'SELECT x.id, x.user_id, x.body, x.created_at, x.edited_at, u.display_name AS author, u.username, u.avatar
             FROM comments x LEFT JOIN users u ON u.id=x.user_id WHERE x.card_id=? ORDER BY x.id DESC',
            [$id],
        );
        $byComment = [];
        foreach (array_reverse($card['attachments']) as $a) {
            if (!empty($a['comment_id'])) {
                $byComment[(int) $a['comment_id']][] = $a;
            }
        }
        foreach ($card['comments'] as &$comment) {
            $comment['files'] = $byComment[(int) $comment['id']] ?? [];
        }
        unset($comment);
        $card['activity'] = $this->db->all(
            "SELECT a.id, a.user_id, a.kind, a.data, a.created_at, u.display_name AS actor, u.avatar
             FROM activity a LEFT JOIN users u ON u.id=a.user_id WHERE a.card_id=? AND a.kind<>'card.comment' ORDER BY a.id DESC LIMIT 100",
            [$id],
        );
        $worker = in_array($card['role'], ['admin', 'member'], true) && !(int) $card['board_closed'];
        $card['canEdit'] = $worker && $this->can('card.edit');
        $card['canMove'] = $worker && $this->can('card.move');
        $card['canArchive'] = $worker && $this->can('card.archive');
        $card['canDelete'] = $worker && $this->can('card.delete');
        $card['canAttach'] = $worker && $this->can('attach.upload');
        $card['canAttachDelete'] = $worker && $this->can('attach.delete');
        $card['canCopy'] = $this->can('card.create');
        $card['canComment'] = in_array($card['role'], ['admin', 'member', 'observer'], true) && !(int) $card['board_closed'] && $this->can('comment.create');
        return $card;
    }

    public function activity(int $boardId, int $before): array
    {
        $this->viewBoard($boardId);
        return $this->db->all(
            'SELECT a.id, a.card_id, a.user_id, a.kind, a.data, a.created_at, u.display_name AS actor, u.avatar
             FROM activity a LEFT JOIN users u ON u.id=a.user_id WHERE a.board_id=?' . ($before > 0 ? ' AND a.id<' . $before : '') . ' ORDER BY a.id DESC LIMIT 40',
            [$boardId],
        );
    }

    public function search(string $q): array
    {
        $q = trim(mb_substr($q, 0, 100));
        if (mb_strlen($q) < 2) {
            return ['boards' => [], 'cards' => []];
        }
        $ids = $this->visibleBoardIds();
        if (!$ids) {
            return ['boards' => [], 'cards' => []];
        }
        // "!" is the LIKE escape character: a backslash would need different quoting in MySQL and SQLite.
        $like = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $q) . '%';
        $in = Db::in($ids);
        $cards = $this->db->all(
            "SELECT c.id, c.title, c.board_id, c.due_at, c.due_complete, b.name AS board_name, b.background, l.name AS list_name
             FROM cards c JOIN boards b ON b.id=c.board_id JOIN lists l ON l.id=c.list_id
             WHERE c.board_id IN ($in) AND c.closed=0 AND l.closed=0 AND (c.title LIKE ? ESCAPE '!' OR c.description LIKE ? ESCAPE '!')
             ORDER BY c.updated_at DESC LIMIT 20",
            [...$ids, $like, $like],
        );
        $boards = $this->db->all(
            "SELECT id, name, background FROM boards WHERE id IN ($in) AND name LIKE ? ESCAPE '!' ORDER BY name LIMIT 8",
            [...$ids, $like],
        );
        return ['boards' => $boards, 'cards' => $cards];
    }

    // ---------------------------------------------------------------- writes

    public function action(string $op, array $d): array
    {
        $this->require(isset(self::ACTIONS[$op]), 'Unknown action.', 404);
        $method = self::ACTIONS[$op];
        $files = [];
        $result = $this->db->tx(function () use ($op, $method, $d, &$files) {
            $this->pendingUnlinks = [];
            $current = $this->db->one('SELECT * FROM users WHERE id=? AND active=1', [$this->uid]);
            $this->require(
                $current !== null && (int) $current['version'] === (int) $this->user['version'],
                'Your session has ended. Sign in again.',
                401,
            );
            $this->user = $current;
            $this->forgetRoles();
            $this->checkOpPerm($op);
            $out = $this->{$method}($d);
            $files = $this->pendingUnlinks;
            return is_array($out) ? $out : ['ok' => true];
        });
        // Remove stored files only after the database change has committed.
        foreach ($files as $key) {
            self::unlinkUpload($key);
        }
        $this->pendingUnlinks = [];
        return $result;
    }

    /** Sets an uploaded image (already saved as uploads/bg-<key>) as the board background, replacing any previous one. */
    public function setBoardImage(int $boardId, string $key): void
    {
        $this->require((bool) preg_match('/^[a-f0-9]{32}$/D', $key), 'Invalid image.', 422);
        $old = null;
        $this->db->tx(function () use ($boardId, $key, &$old) {
            $this->assertSession();
            $board = $this->manageBoard($boardId);
            $this->need('board.background');
            $old = (string) $board['background'];
            $this->db->update('boards', ['background' => 'u:' . $key], 'id=?', [$boardId]);
            $this->touch($boardId);
        });
        if ($old && preg_match('/^u:([a-f0-9]{32})$/D', $old, $m) && $m[1] !== $key) {
            self::unlinkUpload('bg-' . $m[1]);
        }
    }

    /** Storage keys to delete after commit. */
    public array $pendingUnlinks = [];

    public static function uploadsDir(): string
    {
        return rtrim(Env::get('UPLOAD_DIR', WRITE_PATH . 'uploads'), '/\\') . '/';
    }

    public static function unlinkUpload(?string $key): void
    {
        if ($key && preg_match('/^([a-f0-9]{48}|(bg|logo|favicon)-[a-f0-9]{32})$/D', $key) && is_file(self::uploadsDir() . $key)) {
            @unlink(self::uploadsDir() . $key);
        }
    }

    /** Fractional ordering: returns a position that places an item at $index among $positions (sorted, mover excluded). */
    public static function slot(array $positions, int $index): ?float
    {
        $positions = array_values(array_map('floatval', $positions));
        $count = count($positions);
        $index = max(0, min($count, $index));
        $prev = $index > 0 ? $positions[$index - 1] : null;
        $next = $index < $count ? $positions[$index] : null;
        if ($prev === null && $next === null) {
            return self::STEP;
        }
        if ($prev === null) {
            $value = $next / 2;
            return $value > 0.0001 ? $value : null;
        }
        if ($next === null) {
            return $prev + self::STEP;
        }
        $value = ($prev + $next) / 2;
        return ($value - $prev > 0.0001 && $next - $value > 0.0001) ? $value : null;
    }
}
