# PMS

**Project management for teams: boards, lists and cards that you host yourself.**

PMS is a self-hosted, Trello-style project board. Upload it to any PHP web host, open your domain, and a short installer sets it up. There are no monthly fees, no user limits, and your data stays on your own server.

It is plain PHP 8 with MySQL or SQLite. There is no build step and no Composer or npm packages, so it runs on ordinary shared hosting (Hostinger, cPanel hosts and similar) as well as on your own computer.

---

## Features

- **Boards, lists and cards.** Drag and drop cards and lists anywhere. Use board backgrounds and stars. Boards can be visible to the whole workspace or private. Archive, restore, move or copy cards and lists between boards.
- **Card details.** Each card can have:
  - a cover image and a Markdown description
  - members, labels, and start and due dates
  - checklists with progress
  - file and link attachments (large files upload in parts)
  - comments with @mentions and files, and an activity history
- **Filters and search.** Filter by keyword, member, label and due date, or search every board at once.
- **Notifications.** Get notified in the app, by e-mail, and as push notifications on computers and phones. Due-date reminders arrive 24 hours before. Each person chooses what they hear about.
- **People and permissions:**
  - Workspace roles: owner, admin and member.
  - Board roles: admin, member and observer.
  - The owner can turn single permissions on or off for each person.
  - Custom roles (a name, colour and emoji) help organise a team.
- **Your brand.** The owner can upload a logo and a favicon and pick the accent colour. The default colour is teal `#08777a`. Every user can choose a light or dark theme.
- **Installable app.** Install PMS from Chrome, Edge or Safari as a desktop or phone app. It works on any screen size.
- **Trello import.** Import from a board's JSON export, or connect to Trello to bring in every comment.
- **Security:**
  - HTTPS only, a strict Content Security Policy and CSRF protection.
  - Throttled sign-in, and two-step sign-in, which is required for owners and admins.
  - Private uploads that only people who can see the card can open.

## Requirements

- **PHP 8.1 or newer** with the `pdo_mysql` or `pdo_sqlite`, `openssl`, `mbstring`, `fileinfo`, `curl` and `zip` extensions. Most hosts have them on by default.
- **MySQL 5.7+ / MariaDB 10.3+**, or nothing at all if you choose *Quick start* (SQLite).
- **HTTPS** on a real domain. Most hosts include a free SSL certificate.

## Install on web hosting

1. **Download** this repository: *Code › Download ZIP* on GitHub.
2. **Create a database** (optional). In your hosting panel, create an empty MySQL database and a user, and note the database name, user and password. You can skip this step if you want *Quick start*.
3. **Upload.** Upload the contents of the `pms` folder into your domain's web folder (usually `public_html`) and extract them there. The included `.htaccess` files keep the private folders (`app`, `writable` and others) unreachable from the web.
4. **Open your domain** in the browser. The installer appears:
   - **Step 1 · Database:** choose **MySQL** and enter the details from step 2, or choose **Quick start**. PMS checks the connection and saves its settings in a private `.env` file.
   - **Step 2 · Owner account:** enter your workspace name, your name, a username and a password, then click **Create workspace**.
5. **Sign in.** As the owner, you'll set up two-step sign-in with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password and so on) the first time you sign in.
6. **Add the cron job** (recommended). In your hosting panel, add a cron job that runs every 5 minutes:
   ```
   php /home/YOUR_USER/path/to/pms/bin/cron.php
   ```
   It sends queued e-mails, push notifications and due-date reminders on time.

> **Tip:** Open your domain right after uploading and finish the installer. Until then, anyone who finds the address could run it first. For extra safety, fill in the settings yourself before uploading:
> 1. Copy `.env.example` to `.env`.
> 2. Enter your database details.
> 3. Set `SETUP_KEY` to 32 or more random characters.
>
> PMS then skips step 1 and asks for that key before creating the owner account.

### Safer layout: app outside the web folder

If your host lets you put files beside `public_html`, run `php bin/package.php`. It builds `dist/pms-hosting.zip` with two folders:

```
public_html/   <- the web root: only index.php and the assets
pms/           <- the private app, beside public_html, NOT inside it
```

## Run it on your computer

With PHP 8.1+ installed (on Windows: `winget install PHP.PHP.8.4`):

```
powershell -ExecutionPolicy Bypass -File bin\serve.ps1
```

Then open http://localhost:8080. This uses a local SQLite file (`writable/dev.sqlite`), so MySQL does not need to be running. On macOS or Linux, use:

```
DB_DSN=sqlite:writable/dev.sqlite php -S localhost:8080 -t public bin/router.php
```

With XAMPP or another Apache setup, put the folder in your web root and open it in the browser. The installer will guide you.

## E-mail

E-mail is optional. It's used for invitations, password resets and notifications. Add your mailbox's SMTP details to `.env`:

```
MAIL_HOST=smtp.your-host.com
MAIL_PORT=465
MAIL_ENCRYPTION=ssl
MAIL_USERNAME=boards@your-domain.com
MAIL_PASSWORD=your mailbox password
MAIL_FROM=boards@your-domain.com
MAIL_FROM_NAME=PMS
```

Then use *Settings › E-mail › Send me a test e-mail* in the app.

## Push notifications

Browsers and the installed app need **no setup**: the server creates its own push keys. Each person turns push on under their avatar › *Notifications* › *This device*.

## Settings reference

All settings live in the private `.env` file. The installer creates it, and `.env.example` documents every option:

| Setting | What it does |
| --- | --- |
| `APP_URL` | Your site's address, used in e-mail links |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS` | MySQL connection |
| `DB_DSN` | Use instead of the MySQL settings, e.g. `sqlite:writable/pms.sqlite` |
| `SETUP_KEY` | Optional: a secret required to create the owner account |
| `MAIL_*` | SMTP for outgoing e-mail |
| `MAX_UPLOAD_MB` | Largest attachment (default 100 MB) |

## Updating

Upload the new files over the old ones. **Keep** `.env` and the `writable/` folder: they hold your settings, database file (Quick start), sessions and uploaded files. The database is upgraded automatically on the next visit.

## Maintenance

- **Lost authenticator:** run `php bin/reset-2fa.php USERNAME` on the server.
- **Create the owner from the command line** instead of the browser: `php bin/install.php`.
- **Logs:** `writable/logs/`.
- **Backups:** back up your database (or `writable/pms.sqlite` with Quick start) and `writable/uploads/`.

## Tests

```
php tests/run.php                          # domain checks on an in-memory database
php tests/push.php                         # push encryption and signing checks
php tests/http-smoke.php http://HOST:PORT  # end-to-end over HTTP against an empty database
```

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `/` | Search |
| `n` | Add a card to the first list |
| `f` | Filters |
| `q` | Only my cards |
| `x` | Clear filters |
| `Esc` | Close |
| `?` | Show all shortcuts |

## License

PMS is released under the [MIT License](LICENSE): you may use, copy, change and share it, including commercially, as long as the copyright notice stays with it.
