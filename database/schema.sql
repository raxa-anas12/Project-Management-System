-- PMS database schema for MySQL 5.7+ / MariaDB 10.3+.
-- Option A: let the setup page create these tables automatically (the database user needs CREATE privileges).
-- Option B: select your empty database in phpMyAdmin and import this file.
-- No accounts or sample data are included. The first owner account is created on the setup page.

CREATE TABLE IF NOT EXISTS `users` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `username` VARCHAR(48) NOT NULL,
  `email` VARCHAR(190) NULL,
  `display_name` VARCHAR(100) NOT NULL,
  `passhash` VARCHAR(255) NOT NULL,
  `role` VARCHAR(16) NOT NULL DEFAULT 'member',
  `active` TINYINT NOT NULL DEFAULT 1,
  `version` INT UNSIGNED NOT NULL DEFAULT 1,
  `avatar` VARCHAR(64) NULL,
  `bio` VARCHAR(500) NULL,
  `theme` VARCHAR(8) NOT NULL DEFAULT 'dark',
  `otp_secret` VARCHAR(64) NULL,
  `otp_last` BIGINT NOT NULL DEFAULT 0,
  `email_mentions` TINYINT NOT NULL DEFAULT 1,
  `email_assign` TINYINT NOT NULL DEFAULT 1,
  `email_comments` TINYINT NOT NULL DEFAULT 1,
  `email_due` TINYINT NOT NULL DEFAULT 1,
  `email_moves` TINYINT NOT NULL DEFAULT 0,
  `push_prefs` VARCHAR(80) NOT NULL DEFAULT 'mentions,assign,comments,due,moves',
  `perms` TEXT NULL,
  `presence` VARCHAR(10) NOT NULL DEFAULT 'auto',
  `status_emoji` VARCHAR(16) NULL,
  `status_text` VARCHAR(80) NULL,
  `status_until` DATETIME NULL,
  `profile_color` VARCHAR(7) NULL,
  `created_at` DATETIME NOT NULL,
  `last_seen` DATETIME NULL,
  UNIQUE (`username`),
  UNIQUE (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Workspace roles made by the owner (or people allowed to manage roles). Labels only (name, colour, emoji): they never grant permissions.
CREATE TABLE IF NOT EXISTS `roles` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `name` VARCHAR(40) NOT NULL,
  `color` VARCHAR(7) NOT NULL DEFAULT '#99a1b3',
  `icon` VARCHAR(16) NULL,
  `position` INT NOT NULL DEFAULT 0,
  `perms` TEXT NULL,
  `created_at` DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_roles` (
  `user_id` INT UNSIGNED NOT NULL,
  `role_id` INT UNSIGNED NOT NULL,
  `added_at` DATETIME NOT NULL,
  PRIMARY KEY (`user_id`, `role_id`),
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `boards` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `name` VARCHAR(120) NOT NULL,
  `description` TEXT NULL,
  `background` VARCHAR(40) NOT NULL DEFAULT 'c:#000000',
  `visibility` VARCHAR(12) NOT NULL DEFAULT 'workspace',
  `closed` TINYINT NOT NULL DEFAULT 0,
  `revision` INT UNSIGNED NOT NULL DEFAULT 1,
  `created_by` INT UNSIGNED NULL,
  `created_at` DATETIME NOT NULL,
  `trello_id` VARCHAR(32) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `board_members` (
  `board_id` INT UNSIGNED NOT NULL,
  `user_id` INT UNSIGNED NOT NULL,
  `role` VARCHAR(12) NOT NULL DEFAULT 'member',
  `added_at` DATETIME NOT NULL,
  PRIMARY KEY (`board_id`, `user_id`),
  FOREIGN KEY (`board_id`) REFERENCES `boards` (`id`) ON DELETE CASCADE,
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `board_prefs` (
  `user_id` INT UNSIGNED NOT NULL,
  `board_id` INT UNSIGNED NOT NULL,
  `starred` TINYINT NOT NULL DEFAULT 0,
  `viewed_at` DATETIME NULL,
  PRIMARY KEY (`user_id`, `board_id`),
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  FOREIGN KEY (`board_id`) REFERENCES `boards` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `lists` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `board_id` INT UNSIGNED NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `position` DOUBLE NOT NULL DEFAULT 0,
  `closed` TINYINT NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL,
  FOREIGN KEY (`board_id`) REFERENCES `boards` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cards` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `board_id` INT UNSIGNED NOT NULL,
  `list_id` INT UNSIGNED NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `description` MEDIUMTEXT NULL,
  `position` DOUBLE NOT NULL DEFAULT 0,
  `start_at` DATETIME NULL,
  `due_at` DATETIME NULL,
  `due_complete` TINYINT NOT NULL DEFAULT 0,
  `reminded` TINYINT NOT NULL DEFAULT 0,
  `cover` VARCHAR(40) NULL,
  `closed` TINYINT NOT NULL DEFAULT 0,
  `created_by` INT UNSIGNED NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  `trello_id` VARCHAR(32) NULL,
  FOREIGN KEY (`board_id`) REFERENCES `boards` (`id`) ON DELETE CASCADE,
  FOREIGN KEY (`list_id`) REFERENCES `lists` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `labels` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `board_id` INT UNSIGNED NOT NULL,
  `name` VARCHAR(60) NOT NULL DEFAULT '',
  `color` VARCHAR(16) NOT NULL,
  FOREIGN KEY (`board_id`) REFERENCES `boards` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `card_labels` (
  `card_id` INT UNSIGNED NOT NULL,
  `label_id` INT UNSIGNED NOT NULL,
  PRIMARY KEY (`card_id`, `label_id`),
  FOREIGN KEY (`card_id`) REFERENCES `cards` (`id`) ON DELETE CASCADE,
  FOREIGN KEY (`label_id`) REFERENCES `labels` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `card_members` (
  `card_id` INT UNSIGNED NOT NULL,
  `user_id` INT UNSIGNED NOT NULL,
  PRIMARY KEY (`card_id`, `user_id`),
  FOREIGN KEY (`card_id`) REFERENCES `cards` (`id`) ON DELETE CASCADE,
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `card_watchers` (
  `card_id` INT UNSIGNED NOT NULL,
  `user_id` INT UNSIGNED NOT NULL,
  PRIMARY KEY (`card_id`, `user_id`),
  FOREIGN KEY (`card_id`) REFERENCES `cards` (`id`) ON DELETE CASCADE,
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `checklists` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `card_id` INT UNSIGNED NOT NULL,
  `title` VARCHAR(160) NOT NULL,
  `position` DOUBLE NOT NULL DEFAULT 0,
  FOREIGN KEY (`card_id`) REFERENCES `cards` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `checklist_items` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `checklist_id` INT UNSIGNED NOT NULL,
  `text` VARCHAR(500) NOT NULL,
  `done` TINYINT NOT NULL DEFAULT 0,
  `position` DOUBLE NOT NULL DEFAULT 0,
  FOREIGN KEY (`checklist_id`) REFERENCES `checklists` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `comments` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `card_id` INT UNSIGNED NOT NULL,
  `user_id` INT UNSIGNED NOT NULL,
  `body` TEXT NOT NULL,
  `created_at` DATETIME NOT NULL,
  `edited_at` DATETIME NULL,
  `trello_id` VARCHAR(32) NULL,
  FOREIGN KEY (`card_id`) REFERENCES `cards` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `attachments` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `card_id` INT UNSIGNED NOT NULL,
  `user_id` INT UNSIGNED NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `storage_key` VARCHAR(64) NULL,
  `url` VARCHAR(2000) NULL,
  `mime` VARCHAR(100) NULL,
  `size_bytes` BIGINT NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL,
  `comment_id` INT UNSIGNED NULL,
  FOREIGN KEY (`card_id`) REFERENCES `cards` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `activity` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `board_id` INT UNSIGNED NOT NULL,
  `card_id` INT UNSIGNED NULL,
  `user_id` INT UNSIGNED NULL,
  `kind` VARCHAR(32) NOT NULL,
  `data` TEXT NULL,
  `created_at` DATETIME NOT NULL,
  FOREIGN KEY (`board_id`) REFERENCES `boards` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notifications` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `user_id` INT UNSIGNED NOT NULL,
  `actor_id` INT UNSIGNED NULL,
  `board_id` INT UNSIGNED NULL,
  `card_id` INT UNSIGNED NULL,
  `kind` VARCHAR(24) NOT NULL,
  `category` VARCHAR(16) NOT NULL,
  `message` VARCHAR(500) NOT NULL,
  `seen` TINYINT NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL,
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tokens` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `user_id` INT UNSIGNED NOT NULL,
  `kind` VARCHAR(16) NOT NULL,
  `token_hash` CHAR(64) NOT NULL,
  `expires_at` DATETIME NOT NULL,
  `used_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL,
  UNIQUE (`token_hash`),
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_queue` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `to_email` VARCHAR(190) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `body_text` TEXT NOT NULL,
  `body_html` MEDIUMTEXT NOT NULL,
  `attempts` TINYINT NOT NULL DEFAULT 0,
  `last_error` VARCHAR(255) NULL,
  `sent_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `login_attempts` (
  `bucket` CHAR(64) NOT NULL PRIMARY KEY,
  `attempts` INT UNSIGNED NOT NULL DEFAULT 0,
  `started` BIGINT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `upload_receipts` (
  `token` CHAR(64) NOT NULL PRIMARY KEY,
  `created_at` DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `settings` (
  `k` VARCHAR(64) NOT NULL PRIMARY KEY,
  `v` TEXT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Phones, installed apps and browsers that receive push notifications.
-- kind: web (browser / installed web app), fcm (Android app), apns (iPhone app).
CREATE TABLE IF NOT EXISTS `push_subscriptions` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `user_id` INT UNSIGNED NOT NULL,
  `kind` VARCHAR(8) NOT NULL,
  `endpoint` VARCHAR(1000) NOT NULL,
  `endpoint_hash` CHAR(64) NOT NULL,
  `p256dh` VARCHAR(200) NULL,
  `auth` VARCHAR(64) NULL,
  `label` VARCHAR(120) NULL,
  `failures` INT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL,
  `last_ok` DATETIME NULL,
  UNIQUE (`endpoint_hash`),
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `push_queue` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `user_id` INT UNSIGNED NOT NULL,
  `title` VARCHAR(200) NOT NULL,
  `body` VARCHAR(500) NOT NULL,
  `url` VARCHAR(255) NOT NULL DEFAULT '',
  `tag` VARCHAR(64) NOT NULL DEFAULT '',
  `attempts` TINYINT NOT NULL DEFAULT 0,
  `sent_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL,
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `idx_members_user` ON `board_members` (`user_id`);
CREATE INDEX `idx_lists_board` ON `lists` (`board_id`, `closed`, `position`);
CREATE INDEX `idx_cards_list` ON `cards` (`list_id`, `closed`, `position`);
CREATE INDEX `idx_cards_board` ON `cards` (`board_id`, `closed`);
CREATE INDEX `idx_cards_due` ON `cards` (`due_complete`, `closed`, `due_at`);
CREATE INDEX `idx_labels_board` ON `labels` (`board_id`);
CREATE INDEX `idx_checklists_card` ON `checklists` (`card_id`);
CREATE INDEX `idx_items_list` ON `checklist_items` (`checklist_id`);
CREATE INDEX `idx_comments_card` ON `comments` (`card_id`, `id`);
CREATE INDEX `idx_attachments_card` ON `attachments` (`card_id`);
CREATE INDEX `idx_attachments_comment` ON `attachments` (`comment_id`);
CREATE INDEX `idx_cards_trello` ON `cards` (`board_id`, `trello_id`);
CREATE INDEX `idx_comments_trello` ON `comments` (`trello_id`);
CREATE INDEX `idx_activity_board` ON `activity` (`board_id`, `id`);
CREATE INDEX `idx_activity_card` ON `activity` (`card_id`, `id`);
CREATE INDEX `idx_notifications_user` ON `notifications` (`user_id`, `seen`, `id`);
CREATE INDEX `idx_queue_pending` ON `email_queue` (`sent_at`, `attempts`);
CREATE INDEX `idx_push_user` ON `push_subscriptions` (`user_id`);
CREATE INDEX `idx_push_pending` ON `push_queue` (`sent_at`, `attempts`);
