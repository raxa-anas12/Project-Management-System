<?php
declare(strict_types=1);

namespace Vx\Core;

use PDO;
use PDOStatement;
use RuntimeException;
use Throwable;

/** Thin PDO wrapper. Every query uses prepared statements. */
final class Db
{
    /** Bump when database/schema.sql gains tables or columns; upgrade() brings older databases up to date. */
    public const SCHEMA_VERSION = 7;

    public PDO $pdo;
    public bool $mysql;
    private int $depth = 0;

    public function __construct(string $dsn, ?string $user = null, ?string $pass = null)
    {
        if (str_starts_with($dsn, 'sqlite:') && !in_array($dsn, ['sqlite::memory:', 'sqlite:'], true)) {
            $path = substr($dsn, 7);
            if (!preg_match('~^([a-zA-Z]:)?[\\\\/]~', $path)) {
                $dsn = 'sqlite:' . APP_ROOT . '/' . $path;
            }
        }
        $this->pdo = new PDO($dsn, $user, $pass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
        ]);
        $this->mysql = $this->pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
        if ($this->mysql) {
            $this->pdo->exec("SET NAMES utf8mb4, time_zone = '+00:00'");
        } else {
            $this->pdo->exec('PRAGMA foreign_keys = ON');
            $this->pdo->exec('PRAGMA busy_timeout = 8000');
        }
    }

    public static function fromEnv(): self
    {
        $dsn = Env::get('DB_DSN');
        if ($dsn === '') {
            $name = Env::get('DB_NAME');
            if ($name === '') {
                throw new RuntimeException('Database is not configured. Set DB_HOST, DB_NAME, DB_USER and DB_PASS in .env.');
            }
            $dsn = sprintf(
                'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
                Env::get('DB_HOST', 'localhost'),
                Env::get('DB_PORT', '3306'),
                $name,
            );
        }
        return new self($dsn, Env::get('DB_USER') ?: null, Env::get('DB_PASS') ?: null);
    }

    public static function now(int $offset = 0): string
    {
        return gmdate('Y-m-d H:i:s', time() + $offset);
    }

    public function run(string $sql, array $args = []): PDOStatement
    {
        $statement = $this->pdo->prepare($sql);
        $statement->execute(array_values($args));
        return $statement;
    }

    public function all(string $sql, array $args = []): array
    {
        return $this->run($sql, $args)->fetchAll();
    }

    public function one(string $sql, array $args = []): ?array
    {
        $row = $this->run($sql, $args)->fetch();
        return $row === false ? null : $row;
    }

    public function val(string $sql, array $args = [])
    {
        $value = $this->run($sql, $args)->fetchColumn();
        return $value === false ? null : $value;
    }

    public function col(string $sql, array $args = []): array
    {
        return $this->run($sql, $args)->fetchAll(PDO::FETCH_COLUMN);
    }

    public function insert(string $table, array $values): int
    {
        $keys = implode(',', array_map(fn($k) => "`$k`", array_keys($values)));
        $marks = implode(',', array_fill(0, count($values), '?'));
        $this->run("INSERT INTO `$table` ($keys) VALUES ($marks)", array_values($values));
        return (int) $this->pdo->lastInsertId();
    }

    public function update(string $table, array $values, string $where, array $args = []): int
    {
        if (!$values) {
            return 0;
        }
        $sets = implode(',', array_map(fn($k) => "`$k`=?", array_keys($values)));
        return $this->run("UPDATE `$table` SET $sets WHERE $where", [...array_values($values), ...$args])->rowCount();
    }

    /** Placeholder list for IN (...) clauses. Returns "NULL" for an empty list so the SQL stays valid. */
    public static function in(array $values): string
    {
        return $values ? implode(',', array_fill(0, count($values), '?')) : 'NULL';
    }

    public function tx(callable $work)
    {
        if ($this->depth > 0) {
            return $work();
        }
        // When two people change the same rows at the same moment, MySQL may cancel one transaction
        // (deadlock). Nothing of it was saved, so run it again after a short pause: up to 3 tries.
        for ($try = 1; ; $try++) {
            $this->pdo->beginTransaction();
            $this->depth = 1;
            try {
                $result = $work();
                $this->pdo->commit();
                return $result;
            } catch (Throwable $e) {
                if ($this->pdo->inTransaction()) {
                    $this->pdo->rollBack();
                }
                if ($try >= 3 || !self::isDeadlock($e)) {
                    throw $e;
                }
            } finally {
                $this->depth = 0;
            }
            usleep(random_int(20_000, 60_000) * $try);
        }
    }

    /** MySQL deadlock (1213, SQLSTATE 40001) or SQLite "database is locked". */
    private static function isDeadlock(Throwable $e): bool
    {
        if (!$e instanceof \PDOException) {
            return false;
        }
        $code = (int) ($e->errorInfo[1] ?? 0);
        return $e->getCode() === '40001' || $code === 1213 || ($code === 5 && str_contains($e->getMessage(), 'locked'));
    }

    public function hasTable(string $table): bool
    {
        if ($this->mysql) {
            // SHOW TABLES cannot take a bound parameter with native prepares.
            return (bool) $this->one('SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [$table]);
        }
        return (bool) $this->one("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [$table]);
    }

    /** Runs database/schema.sql. SQLite (tests only) gets a mechanical translation. */
    public function installSchema(): void
    {
        $sql = (string) file_get_contents(APP_ROOT . '/database/schema.sql');
        $sql = preg_replace('/^\s*--.*$/m', '', $sql);
        if (!$this->mysql) {
            $sql = str_ireplace('INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY', 'INTEGER PRIMARY KEY AUTOINCREMENT', $sql);
            $sql = preg_replace('/\)\s*ENGINE=[^;]*;/i', ');', $sql);
            $sql = str_ireplace(['INT UNSIGNED', 'TINYINT', 'MEDIUMTEXT', 'DATETIME'], ['INTEGER', 'INTEGER', 'TEXT', 'TEXT'], $sql);
        }
        foreach (preg_split('/;\s*(\r?\n|$)/', $sql) as $statement) {
            if (trim($statement) === '') {
                continue;
            }
            try {
                $this->pdo->exec($statement);
            } catch (\PDOException $e) {
                // Indexes from an earlier run already exist (MySQL has no CREATE INDEX IF NOT EXISTS).
                if (!preg_match('/^\s*CREATE INDEX/i', $statement)) {
                    throw $e;
                }
            }
        }
    }

    /** Brings a database created by an older version up to date. Cheap when there is nothing to do. */
    public function upgrade(): void
    {
        if ((int) $this->setting('schema_version', '1') >= self::SCHEMA_VERSION) {
            return;
        }
        $this->installSchema(); // CREATE TABLE IF NOT EXISTS adds the new tables
        if (!$this->hasColumn('users', 'push_prefs')) {
            $this->pdo->exec("ALTER TABLE users ADD COLUMN push_prefs VARCHAR(80) NOT NULL DEFAULT 'mentions,assign,comments,due,moves'");
        }
        if (!$this->hasColumn('users', 'perms')) {
            $this->pdo->exec('ALTER TABLE users ADD COLUMN perms TEXT NULL');
        }
        // Version 4: presence, mood/status and profile colour (roles tables come from installSchema above).
        $columns = [
            'presence' => "VARCHAR(10) NOT NULL DEFAULT 'auto'",
            'status_emoji' => 'VARCHAR(16) NULL',
            'status_text' => 'VARCHAR(80) NULL',
            'status_until' => 'DATETIME NULL',
            'profile_color' => 'VARCHAR(7) NULL',
        ];
        foreach ($columns as $column => $type) {
            if (!$this->hasColumn('users', $column)) {
                $this->pdo->exec("ALTER TABLE users ADD COLUMN $column " . ($this->mysql ? $type : str_replace('DATETIME', 'TEXT', $type)));
            }
        }
        // Version 5: files attached to a comment.
        if (!$this->hasColumn('attachments', 'comment_id')) {
            $this->pdo->exec('ALTER TABLE attachments ADD COLUMN comment_id ' . ($this->mysql ? 'INT UNSIGNED' : 'INTEGER') . ' NULL');
            try {
                $this->pdo->exec('CREATE INDEX idx_attachments_comment ON attachments (comment_id)');
            } catch (\PDOException $e) {
                // already there
            }
        }
        // Version 6: Trello ids on imported boards, cards and comments.
        foreach (['boards', 'cards', 'comments'] as $table) {
            if (!$this->hasColumn($table, 'trello_id')) {
                $this->pdo->exec("ALTER TABLE $table ADD COLUMN trello_id VARCHAR(32) NULL");
            }
        }
        foreach (['CREATE INDEX idx_cards_trello ON cards (board_id, trello_id)', 'CREATE INDEX idx_comments_trello ON comments (trello_id)'] as $sql) {
            try {
                $this->pdo->exec($sql);
            } catch (\PDOException $e) {
                // already there
            }
        }
        // Version 7: the brand gradient was renamed to "teal". Boards on a gradient that no longer exists move to it
        // (the app already showed them in teal).
        foreach ($this->all("SELECT DISTINCT background FROM boards WHERE background LIKE 'g:%'") as $row) {
            if (!in_array(substr((string) $row['background'], 2), \Vx\Domain\Workspace::GRADIENTS, true)) {
                $this->run('UPDATE boards SET background=? WHERE background=?', ['g:teal', $row['background']]);
            }
        }
        $this->setSetting('schema_version', (string) self::SCHEMA_VERSION);
    }

    public function hasColumn(string $table, string $column): bool
    {
        if ($this->mysql) {
            return (bool) $this->one(
                'SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?',
                [$table, $column],
            );
        }
        foreach ($this->all('PRAGMA table_info(' . preg_replace('/\W/', '', $table) . ')') as $row) {
            if ($row['name'] === $column) {
                return true;
            }
        }
        return false;
    }

    public function setting(string $key, ?string $default = null): ?string
    {
        $value = $this->val('SELECT v FROM settings WHERE k=?', [$key]);
        return $value === null ? $default : (string) $value;
    }

    public function setSetting(string $key, string $value): void
    {
        if ($this->one('SELECT k FROM settings WHERE k=?', [$key])) {
            $this->run('UPDATE settings SET v=? WHERE k=?', [$value, $key]);
        } else {
            $this->insert('settings', ['k' => $key, 'v' => $value]);
        }
    }
}
