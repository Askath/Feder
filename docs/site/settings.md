# Editor settings

Press **⌘,** or click the gear in the upper-right corner of the toolbar. Your preferences apply across projects.

## Connect to a library

Open **Settings → Library**. Enter the **Server URL** and **Access token** from your administrator. Use HTTPS for a remote server or `http://127.0.0.1:3131` for the local setup below. Never enter a PostgreSQL password in Feder.

Save unfinished edits first. Choose **Save** to test the connection and reload. If the check fails, the current library stays selected. Switching servers does not move notes. Feder remembers a token for the same server in your operating system keyring. If the keyring is unavailable, enter the token again after quitting.

If the server goes offline, keep the draft open. Check the URL, token and network, then retry **⌘S**. Wait for **Saved to server**. Copy critical edits to a separate file before closing. Feder does not switch to a local database.

## Start a server on your Mac

Install Docker with Compose. In the Feder source folder, create a private `.env` once. Skip this step if you already have credentials.

```sh
(umask 077
 set -C
 for key in POSTGRES_PASSWORD FEDER_DB_PASSWORD FEDER_TOKEN FEDER_SCOPED_TOKEN; do
   echo "$key=$(openssl rand -hex 32)"
 done > .env)
```

Keep these values private and store a secure copy separately. The first two passwords belong to PostgreSQL and the API login. Use `FEDER_TOKEN` for owner access in Feder. Compose reserves `FEDER_SCOPED_TOKEN` for project `alpha`. Changing password variables alone does not rotate existing database logins.

```sh
docker compose up -d --build --wait
```

Liquibase prepares the schema before the Rust API starts. Only nginx listens on the host. Choose **one** setup path before connecting.

### Start empty

Create the first project once. The command leaves existing projects alone.

```sh
docker compose exec -T db psql -U postgres -d feder -v ON_ERROR_STOP=1 < backend/new-library.sql
```

### Import an earlier library once

Pause all writers, including MCP. Keep an untouched export from the previous app with `notes.sqlite` and its attachments. Use a fresh destination with no projects. Install pnpm and Node.js 26. Replace the example path and source only the private file you created above.

```sh
pnpm install --frozen-lockfile
pnpm --dir backend install --ignore-workspace --frozen-lockfile
BACKUP=/absolute/path/to/export
( . ./.env
  FEDER_IMPORT_URL="postgres://postgres:${POSTGRES_PASSWORD}@db/feder" \
    docker compose run --rm -v "$BACKUP:/backup:ro" importer )
```

Confirm the server address before saving in Settings. Compare projects, notes, images and search results with the export before resuming edits. If the import result is unclear, check the destination first. The importer refuses a populated library. Later edits to the export do not sync.

## Back up and restore PostgreSQL

Keep encrypted copies away from the server. This archive includes notes, history and image data. Choose a new filename for each backup and keep only successful dumps.

```sh
(umask 077
 set -C
 docker compose exec -T db pg_dump -U postgres -Fc feder > feder.dump)
```

Test the backup with the same Feder version in a **new** Compose project. Use a unique project name with no existing volume. Restore before starting the API.

```sh
docker compose -p feder-recovery up -d --wait db
docker compose -p feder-recovery exec -T db pg_restore -U postgres --exit-on-error --single-transaction -d feder < feder.dump
```

For cutover, pause writers and preserve any newer changes separately. Stop the original stack to free port 3131. Keep its volume intact.

```sh
docker compose stop
docker compose -p feder-recovery up -d --build --wait
```

Reopen Feder and verify projects, images and search before allowing edits. Use `-p feder-recovery` for subsequent operations on the restored library, including backups. To return to the original before accepting writes, stop the recovery project and run `docker compose up -d --wait`. Never remove the original volume during recovery.

## Change the typeface

1. Select **Font**.
2. Choose a **Font family** such as Menlo and enter a **Font size**.
3. Select **Save**.

Open [split view](preview.md) to compare the two panes. The font settings affect the Markdown editor. The preview keeps its own typography.

## Change the theme

1. Open **Settings → Theme**.
2. Select a card to choose a palette and its starting mode.
3. Select **Save** to apply it across projects, or **Cancel** to keep your current choice.

| Palette   | Light                              | Dark                                    |
| --------- | ---------------------------------- | --------------------------------------- |
| Raven     | Warm off-white with violet accents | Charcoal with soft lavender accents     |
| Notebooks | White with indigo accents          | Warm gray with yellow accents (default) |

All four themes use Raven’s Liquid Glass layout. Switching themes changes the workspace and syntax colors while keeping the same fonts, spacing and controls. The library and note list share a frosted panel, the toolbar and dialogs use translucent glass, and the editor and preview share a solid surface.

If your system reports reduced transparency or forced colors, Feder removes the blur and uses opaque panels. This works in both palettes and both modes.

The toolbar’s sun or moon switches modes within the same palette. For example, if you save **Raven Light**, switching to dark mode gives you **Raven Dark**. You can also press **⌘K** and search for `theme` in the [command picker](commands.md).

Switching themes keeps your unsaved text and editor font settings. If a custom stylesheet overrides the colors, choose **View → Disable Custom CSS** to see the built-in palette.

To customize both modes with one stylesheet, follow [Create your own theme](create-theme.md).

## Style individual parts of the workspace

To change just the preview headings or the spacing of your Markdown, use [Custom CSS](custom-css.md). If a stylesheet hides the controls, choose **View → Disable Custom CSS**.

## AI settings

Select **AI** to enable project chat and Writing Tools, choose a response language or turn on inline completion. See [AI tools](ai.md) to choose between on-device and cloud processing and learn which note text each tool uses.

## Vim editing

In **Settings → Shortcuts**, select **Vim mode** and save. This applies to the Markdown editor and is remembered across restarts. Press **i** to insert, **Escape** to return to normal mode, and **u** to undo in normal mode. Type **:w** then **Return** to use Feder’s Save action. You can also use **⌘S**. Clear **Vim mode** and save to return to standard editing without changing your document.

## Reset a library permanently

**You cannot undo a reset. Feder will not create a backup.** Everyone connected to this server loses all projects, folders, notes (including archived notes), attachments, version history and custom templates. Saving a note to this library does not protect it from deletion.

Only the library owner can reset it. Access to individual projects does not grant this permission. Coordinate with other users first. Copy anything you need outside Feder and finish pending saves before continuing.

1. Choose **Help → Reset Library…**.
2. Check the server address and the project and note counts. Choose **Cancel** or press **Escape** if anything looks wrong.
3. To proceed, type `DELETE LIBRARY` exactly and click **Permanently delete library data**. The confirmation expires after five minutes. If the library changes, open the dialog again to review the new counts.

Feder creates a fresh Default project with three starter notes and four templates. Your settings and connection stay in place. Old links and project grants no longer identify the new content. Ask the administrator for new project access if necessary.

If another person resets the library, copy any unsaved text elsewhere before reopening Feder. If a connection failure leaves the outcome unclear, reconnect and check what is in the library before taking further action.
