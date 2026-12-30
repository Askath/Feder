# Run a PostgreSQL library

Feder stores each library in PostgreSQL. Local and hosted libraries are independent. Changing databases never synchronizes notes.

## Initialize an empty database once

Use a trusted admin machine with psql and Liquibase 4.33 including the PostgreSQL driver. Run commands from the checkout root. Do not use this procedure to upgrade an existing library.

For a dedicated Supabase project, disable the [Data API](https://supabase.com/docs/guides/api/securing-your-api). Enable [SSL enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement) and download the CA certificate in Database Settings. Choose the [direct endpoint or session pooler](https://supabase.com/docs/guides/database/connecting-to-postgres) on port 5432. Use the dashboard host and database name. For the session pooler append the project suffix to each connection username, never to the SQL role name. Use the trust roots for that endpoint.

For local use, select an existing loopback server and a dedicated empty database. Leave other databases alone. The following example uses TLS. For a local server without TLS only, use 127.0.0.1 and replace the JDBC SSL parameters with `sslmode=disable`.

### Create roles

These instructions target PostgreSQL 17. Connect with psql as the administrator using the verified host, database and CA. Use password prompts. Confirm the destination with `\conninfo`. Run these statements in psql only after confirming the role names and schema are unused. Roles are cluster-wide. Stop on any error.

```sql
\set ON_ERROR_STOP on
CREATE ROLE feder_migrate LOGIN;
\password feder_migrate
GRANT feder_migrate TO CURRENT_USER WITH SET TRUE;
CREATE SCHEMA feder AUTHORIZATION feder_migrate;
SET ROLE feder_migrate;
REVOKE ALL ON SCHEMA feder FROM PUBLIC;
RESET ROLE;
GRANT feder_migrate TO CURRENT_USER WITH SET FALSE, INHERIT FALSE;
ALTER ROLE feder_migrate SET search_path = feder;
CREATE ROLE feder_reader NOLOGIN;
CREATE ROLE feder_pc LOGIN IN ROLE feder_reader;
\password feder_pc
ALTER ROLE feder_pc SET search_path = feder;
```

For additional PCs repeat only the final three lines with a unique role name. Keep the migration password off client machines. Check that the schema is outside all exposed schemas and neither anon nor authenticated has access.

### Run migrations

In Bash, set the non-secret values below for your endpoint. Use an absolute CA path without URL special characters. Supply the migration password at the hidden prompt. Run twice. The second update must apply zero changes. Stop on catalog mismatch or TLS failure. Check the server version, schema, CA and hostname before retrying. Never clear checksums or bypass the guard.

```bash
(
  set -e
  export LIQUIBASE_COMMAND_USERNAME=feder_migrate
  export LIQUIBASE_COMMAND_URL='jdbc:postgresql://HOST:5432/postgres?currentSchema=feder&sslmode=verify-full&sslrootcert=/path/to/ca.pem'
  read -rsp 'Migration password: ' LIQUIBASE_COMMAND_PASSWORD
  export LIQUIBASE_COMMAND_PASSWORD
  liquibase --search-path=backend --default-schema-name=feder \
    --liquibase-schema-name=feder --changelog-file=db/changelog.yaml update
)
```

Reconnect in psql as the migration role. Check that the first query returns `feder`, version 4 and zero projects before seeding. If projects exist, stop and check the destination.

```sql
\set ON_ERROR_STOP on
SELECT current_schema(), (SELECT max(version) FROM feder.feder_schema),
       (SELECT count(*) FROM feder.projects);
GRANT USAGE ON SCHEMA feder TO feder_reader;
GRANT SELECT, INSERT, UPDATE, DELETE ON projects, creation_receipts, notes TO feder_reader;
GRANT SELECT, INSERT, DELETE ON folders, history, images, note_search, long_words TO feder_reader;
GRANT SELECT, UPDATE ON library_reset TO feder_reader;
\i backend/new-library.sql
```

Reconnect as the device login. Expect `feder`, one default project and two false privilege checks.

```sql
SELECT current_schema(), name, has_schema_privilege('feder', 'CREATE'),
       has_table_privilege('feder.databasechangelog', 'SELECT')
FROM feder.projects WHERE id = 'default';
```

Check the effective privileges before connecting a client. Never substitute administrator credentials. If setup fails, leave the original database selected and fix the failed step without dropping any schema.

## Start the Rust API

Set `FEDER_DATABASE_MODE` to `local` for loopback PostgreSQL or `supabase` for a verified TLS connection. Both bind the bundled HTTP API to 127.0.0.1:3132. Feder supplies a private control key when it starts the helper. Use `FEDER_DATABASE_CA` for the hosted CA file if needed. The hosted mode forces certificate and hostname verification. Without a mode the standalone service retains its existing `FEDER_BIND` and SQLx connection settings for Compose.

Supply secrets through the process environment. Set `DATABASE_URL` to the PostgreSQL connection string and `FEDER_TOKEN` to a random owner secret of at least 32 characters. Keep credentials out of shell history and logs. The owner can create projects and access all their contents. For restricted clients, set `FEDER_GRANTS` to a JSON object mapping separate random tokens to arrays of internal project IDs. A restricted token can read and write only the listed projects. Restart the backend to revoke a grant.

Run `SQLX_OFFLINE=true cargo run --locked --manifest-path backend/Cargo.toml` from the checkout.

## Upgrade an existing server

Back up PostgreSQL and stop older server processes before running Liquibase.

Upgrade the server before connecting the new desktop. Project and note selection now belong to each desktop profile. Each project tracks its own changes. Search requires every prefix within the same note, including matches spread across chunks. Project AI uses one cancellable context request to retrieve bounded excerpts.

For Apple Intelligence, the desktop requests only the selected project's explorer data. It ranks titles and previews (up to 144 characters each) locally. It sends no search terms or matching note IDs to PostgreSQL.

For project context with an API provider, the backend checks the project grant and runs one SQL query to rank matches and return clipped text for up to 32 notes. On disconnect, it uses a spare connection to cancel the read before returning the session to the pool. If the pool is full, transaction-local limits still stop the query after a three-second lock wait or ten seconds of execution. Configure the reverse proxy to propagate client disconnects.

If a reply is lost during creation, retry with the same profile, server, token and unchanged input. The desktop reuses the pending operation ID. PostgreSQL commits the receipt with the created record. Only the fingerprint and resource ID are retained with the operation ID. A successful response clears the pending ID so a later intentional copy produces a new record. A different payload starts a different operation. Confirm what was saved before modifying a failed request. If another client edited the new note before you retried, choose Reopen saved version to load those changes or Save a copy to keep your draft. Retrying a file import opens the latest saved note and leaves the original file alone.

The server checks current access before replaying a receipt. A change to unrelated project grants leaves new receipts usable. Receipts from an earlier server may need the original ordered grant list for their first retry. If access was revoked, keep it revoked and verify the saved record with an authorized account before creating another copy.

## Bundled helper and MCP

After saving a database in Settings, the bundled API stays on loopback when Feder closes. To start it again after a reboot without opening a window, launch the installed Feder executable with `--feder-api-only` under the same OS account. The account must have an unlocked secure keyring. On macOS use `/Applications/Feder.app/Contents/MacOS/Feder --feder-api-only`. The external HTTP option still uses your separately managed server.

For the bundled API, configure Feder-MCP once with `FEDER_LIBRARY_URL=http://127.0.0.1:3132` and `FEDER_TOKEN_FILE` pointing to `mcp-token` in the Feder user data directory. On macOS this is normally `~/Library/Application Support/Feder/mcp-token`. Use the expanded absolute path. Remove any competing FEDER_TOKEN setting. The generated private token grants access to the default project only. Never share the desktop owner token.

Restart the MCP client after each switch. The server reads its token file once at startup. Check list_projects before editing. A stale token must be rejected. For restricted environments select the local database before entering the network and verify that the hosted connection has closed. A failed switch can leave the library disconnected. Reopen Settings and explicitly select the intended database again.

## Connect a desktop

In Settings → Library, select Local PostgreSQL or Supabase. Enter the device connection string once, for example `postgresql://feder_pc:PASSWORD@127.0.0.1:5432/feder`. Percent-encode special characters in the password. For Supabase use the dashboard endpoint with the device role and its password, plus the CA file path when needed. Use a bare connection string or append only `?sslmode=verify-full`. Save, then verify the project list. A secure OS keyring is required for these choices. Leave the connection string blank when switching back to a saved database.

For a separately operated API choose External Feder server, enter the HTTPS origin and a client token, and save. For a server running on the same machine, use `http://127.0.0.1:3131`. Feder appends `/library`. Switching checks access to the project list and reloads the desktop. Each profile remembers the choice. Token reuse is restricted to the same origin. On systems without a secure keyring a newly entered token lasts only until exit.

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
