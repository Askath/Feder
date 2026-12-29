# Run a PostgreSQL library

Feder defaults to the local SQLite library. The optional HTTP backend uses a separate PostgreSQL database per library. Switching back to SQLite reopens the existing offline data. Changes do not sync between the two stores. Remote sessions require connectivity. A failed request never silently switches storage.

## Prepare a server

Use Node 24, pnpm and a dedicated empty UTF-8 PostgreSQL database. The database role must own its schema. Install both dependency sets from a Feder checkout.

```sh
pnpm install --frozen-lockfile
(cd backend && pnpm install --ignore-workspace --frozen-lockfile)
```

Supply secrets through the process environment. Set `DATABASE_URL` to the PostgreSQL connection string and `FEDER_TOKEN` to a random owner secret of at least 32 characters. Keep credentials out of shell history and logs. The owner can create projects and access all their contents. For restricted clients, set `FEDER_GRANTS` to a JSON object mapping separate random tokens to arrays of internal project IDs. A restricted token can read and write only the listed projects. Restart the backend to revoke a grant.

On first startup, optionally set `FEDER_MIGRATE_FROM` to a trusted Feder backup directory containing `notes.sqlite` and its attachments. Migration reads a snapshot and imports projects, folders, notes, tags, saved versions and images transactionally. Existing destinations reject imports. Keep the source backup, compare counts and open representative notes and images before switching clients. Unset the migration variable before restarting.

```sh
node backend/server.cjs
```

The server listens on 127.0.0.1 port 3131 by default. Override with `PORT`. For remote clients use an HTTPS reverse proxy with request limits and authorization header redaction. Requests are limited to 30 MiB including base64 image data. Use PostgreSQL backup and recovery tools for remote libraries.

## Upgrade an existing server

Back up PostgreSQL and stop older server processes first. Start the new server without `FEDER_MIGRATE_FROM`. It upgrades the schema transactionally, rebuilding the search index in bounded chunks and adding creation receipts. Allow time and disk space for reindexing. A conflict between sibling names after trimming, Unicode normalization and case folding rolls back the upgrade. Rename the conflicting folders using the prior server before retrying. Older servers cannot use the upgraded schema.

Upgrade the server before connecting the new desktop. Project and note selection now belong to each desktop profile. Each project tracks its own changes. Search requires every prefix within the same note, including matches spread across chunks. Project AI uses one cancellable context request to retrieve bounded excerpts.

For Apple Intelligence, the desktop requests only the selected project's explorer data. It ranks titles and previews (up to 144 characters each) locally. It sends no search terms or matching note IDs to PostgreSQL.

For project context with an API provider, the backend checks the project grant and runs one SQL query to rank matches and return clipped text for up to 32 notes. On disconnect, it uses a spare connection to cancel the read before returning the session to the pool. If the pool is full, transaction-local limits still stop the query after a three-second lock wait or ten seconds of execution. Configure the reverse proxy to propagate client disconnects.

If a reply is lost during creation, retry with the same profile, server, token and unchanged input. The desktop reuses the pending operation ID. PostgreSQL commits the receipt with the created record. Only the fingerprint and resource ID are retained with the operation ID. A successful response clears the pending ID so a later intentional copy produces a new record. A different payload starts a different operation. Confirm what was saved before modifying a failed request. If another client edited the new note before you retried, choose Reopen saved version to load those changes or Save a copy to keep your draft. Retrying a file import opens the latest saved note and leaves the original file alone.

The server checks current access before replaying a receipt. A change to unrelated project grants leaves new receipts usable. Receipts from an earlier server may need the original ordered grant list for their first retry. If access was revoked, keep it revoked and verify the saved record with an authorized account before creating another copy.

## Connect a desktop

In Settings → Library select Cloud, enter the HTTPS origin and a client token, and save. For a server running on the same machine, use `http://127.0.0.1:3131`. Feder appends `/library`. Switching checks access to the project list and reloads the desktop. Each profile remembers the choice. Token reuse is restricted to the same origin. On systems without a secure keyring a newly entered token lasts only until exit.

For an unconfigured profile you can also set `FEDER_TOKEN` in the desktop environment and launch with a backend URL. A choice saved in Settings takes precedence. Only the server needs database credentials.

```sh
pnpm build
FEDER_LIBRARY_URL=http://127.0.0.1:3131 pnpm exec electron .
```

Electron keeps the file picker, native menus and preferences local. SQLite maintenance actions are unavailable for remote data. The optional server does not connect the SQLite MCP integration to PostgreSQL.

## Verify the adapters

Set `TEST_DATABASE_URL` to a disposable database where the test user can create schemas. Each test drops its isolated schema when finished.

```sh
pnpm test:storage
node --test backend/postgres.test.cjs
```

The PostgreSQL tests run the same search contract as SQLite, exercise migration, authentication and stale writes, and report median and p95 search timings across 11 runs of the shared workload. The benchmark compares SQLite calls with HTTP round trips and excludes rendering. Set `BENCH_NOTES` to change the default 100 notes.

## Owner-initiated permanent reset

Apply the Liquibase reset-generation changeset and the local reset-access grants before starting the updated Rust API. Stop older API writers first. Deploy compatible desktop and Feder-MCP clients before the first reset. Treat the owner token as permission to erase the entire library. Give agents only project-scoped tokens.

The owner calls `previewReset` to obtain counts and a single-use challenge valid for five minutes. A new preview supersedes the last one. `resetLibrary` requires the challenge and the exact phrase `DELETE LIBRARY`. The API locks the generation row exclusively and compares the current project version list to the preview. Concurrent writes take a shared lock first. Deletion, receipt cleanup, new identities, starter insertion and indexing commit together. There is no recovery snapshot. External backups and PostgreSQL retention are separate from this operation.

After an interrupted response, use `resetStatus` with the challenge to check the latest completed reset. Never automatically repeat a destructive request. After a reset, writes require the current `X-Feder-Generation` from the response envelope. Older clients without it receive HTTP 409. Do not downgrade to a writer that ignores generation checks.

Reissue project grants for the new internal IDs and reconnect scoped clients. Reset does not rotate credentials. Keep the starter data in `backend/src/starters.json` aligned with the canonical Electron assets. The PostgreSQL test suite checks their equality. Exercise reset only against a disposable database.
