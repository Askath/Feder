const { readFileSync, constants, lstatSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Pool } = require('pg');
const { validateImage } = require('../electron/storage/image-validation.cjs');
const { validateBackup } = require('../electron/storage/backup.cjs');
const { folderKey } = require('./migrations.cjs');
const { insert } = require('./storage.cjs');
const transaction = require('./transaction.cjs');

async function importSnapshot(pool, source) {
  const file = join(source, 'notes.sqlite');
  if (!lstatSync(file).isFile()) throw Error('Select a Feder backup folder');
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = new Map(
      validateBackup(sqlite, source, 1).map(({ table, select }) => [table, select]),
    );
    const rows = (table) => tables.get(table).iterate();
    const setting = sqlite.prepare('SELECT value FROM settings WHERE key=?');
    await transaction(pool, async (db) => {
      // Serialize concurrent imports and prevent writes between the emptiness check and commit.
      await db.query('LOCK TABLE projects, creation_receipts IN SHARE ROW EXCLUSIVE MODE');
      if (
        (await db.query('SELECT max(version) AS version FROM feder_schema')).rows[0].version !== 4
      )
        throw Error('Expected PostgreSQL schema version 4');
      if (
        (await db.query('SELECT 1 FROM projects UNION ALL SELECT 1 FROM creation_receipts LIMIT 1'))
          .rowCount
      )
        throw Error('Import only into an empty database');
      for (const p of rows('projects'))
        await db.query('INSERT INTO projects(id,public_id,name,sort) VALUES($1,$2,$3,$4)', [
          p.id,
          p.public_id,
          p.name,
          setting.get('explorer-sort:' + p.id)?.value ?? 'recent',
        ]);
      for (const f of rows('notebooks'))
        if (f.project_id !== f.id)
          await db.query(
            'INSERT INTO folders(project,id,name,parent,name_key) VALUES($1,$2,$3,$4,$5)',
            [f.project_id, f.id, f.name, f.parent_id, folderKey(f.name)],
          );
      for (const n of rows('notes')) await insert(db, n);
      if (tables.has('note_history'))
        for (const h of rows('note_history'))
          await db.query(
            'INSERT INTO history(note,revision,updated_at,markdown) VALUES($1,$2,$3,$4)',
            [h.note_id, h.revision, h.updated_at, h.markdown],
          );
      for (const i of rows('images')) {
        if (!/^[a-f0-9-]{36}$/.test(i.id)) throw Error('Invalid image');
        const bytes = readFileSync(join(source, 'attachments', i.id), {
          flag: constants.O_RDONLY | constants.O_NOFOLLOW,
        });
        if (validateImage(bytes) !== i.mime) throw Error('Image type mismatch');
        await db.query('INSERT INTO images(id,note,mime,bytes) VALUES($1,$2,$3,$4)', [
          i.id,
          i.note_id,
          i.mime,
          bytes,
        ]);
      }
    });
  } finally {
    sqlite.close();
  }
}

if (require.main === module) {
  const connectionString = process.env.FEDER_IMPORT_URL;
  const source = process.argv[2];
  if (!connectionString || !source || process.argv.length !== 3)
    throw Error('Set FEDER_IMPORT_URL and run node backend/import.cjs <backup-directory>');
  const pool = new Pool({ connectionString });
  importSnapshot(pool, source)
    .then(() =>
      console.log('Snapshot imported. Verify the destination before switching libraries.'),
    )
    .catch(() => {
      console.error('Import failed. Check the backup and destination before retrying.');
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}

module.exports = { importSnapshot };
