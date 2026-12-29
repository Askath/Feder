const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { indexBody } = require('./search.cjs');

// Match the desktop even for databases with locale-specific lower() rules.
const folderKey = (name) => name.trim().normalize('NFC').toLowerCase();

async function backfill(db, query, update) {
  await db.query('DECLARE migrating NO SCROLL CURSOR FOR ' + query);
  while (true) {
    const { rows } = await db.query('FETCH FORWARD 8 FROM migrating');
    if (!rows.length) break;
    for (const row of rows) await update(db, row);
  }
  await db.query('CLOSE migrating');
}

// Only test fixtures and the pre-Liquibase handoff use this runner.
// The first release predates the migrations table. Its DDL is idempotent.
async function upgrade(db, { legacyOnly = false } = {}) {
  await db.query(
    "SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext('feder-schema'))",
  );
  const { rows } = await db.query(
    'SELECT tablename FROM pg_tables WHERE schemaname = current_schema()',
  );
  const tables = new Set(rows.map((row) => row.tablename));
  if (tables.has('databasechangelog')) throw Error('Already managed by Liquibase');
  if (legacyOnly) {
    const required = ['projects', 'folders', 'notes', 'history', 'images'];
    if (!tables.has('feder_schema')) required.push('state');
    if (!required.every((table) => tables.has(table)))
      throw Error('Expected a legacy Feder library');
  }
  await db.query('CREATE TABLE IF NOT EXISTS feder_schema(version integer PRIMARY KEY)');
  const { version } = (await db.query('SELECT max(version) AS version FROM feder_schema')).rows[0];
  if (!legacyOnly) await db.query(readFileSync(join(__dirname, 'db/reset.sql'), 'utf8'));
  if (version === 4) return;
  if (version === null) await upgradeSearch(db);
  else if (version !== 2 && version !== 3) throw Error('Unsupported PostgreSQL schema');
  if (version !== 3) await db.query(readFileSync(join(__dirname, '003-receipts.sql'), 'utf8'));
  await db.query(readFileSync(join(__dirname, '004-archive.sql'), 'utf8'));
}

async function upgradeSearch(db) {
  await db.query(readFileSync(join(__dirname, '001-library.sql'), 'utf8'));
  await db.query('ALTER TABLE folders ADD COLUMN name_key text COLLATE "C"');
  await backfill(db, 'SELECT project,id,name FROM folders', (client, folder) =>
    client.query('UPDATE folders SET name_key=$3 WHERE project=$1 AND id=$2', [
      folder.project,
      folder.id,
      folderKey(folder.name),
    ]),
  );
  await db.query(readFileSync(join(__dirname, '002-search.sql'), 'utf8'));
  await backfill(db, 'SELECT id,title,markdown FROM notes', indexBody);
  await db.query('INSERT INTO feder_schema VALUES(2)');
}

// Run once against a restored copy before its first Liquibase update.
async function upgradeLegacy(pool) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await upgrade(db, { legacyOnly: true });
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

if (require.main === module) {
  const { Pool } = require('pg');
  const connectionString = process.env.FEDER_RESTORE_URL;
  if (!connectionString) throw Error('Set FEDER_RESTORE_URL to a restored PostgreSQL copy');
  const pool = new Pool({ connectionString });
  upgradeLegacy(pool).finally(() => pool.end());
}
module.exports = { upgrade, upgradeLegacy, folderKey };
