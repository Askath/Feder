const { DatabaseSync, backup } = require('node:sqlite');
const { join } = require('node:path');
const {
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
} = require('node:fs');

function copyImages(source, from, to, copied) {
  const images = source.prepare('SELECT id FROM images').all();
  if (!images.length) return;
  const origin = join(from, 'attachments');
  const target = join(to, 'attachments');
  if (!lstatSync(origin).isDirectory()) throw Error('Missing attachments');
  mkdirSync(target, { recursive: true });
  if (!lstatSync(target).isDirectory()) throw Error('Invalid attachment destination');
  for (const { id } of images) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid image ID');
    const src = join(origin, id);
    const dest = join(target, id);
    const stat = lstatSync(src);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw Error('Invalid attachment');
    const bytes = readFileSync(src);
    if (existsSync(dest)) {
      if (!lstatSync(dest).isFile() || !readFileSync(dest).equals(bytes))
        throw Error('Conflicting attachment');
    } else {
      writeFileSync(dest, bytes, { flag: 'wx', mode: 0o600 });
      copied.push(dest);
    }
  }
}

async function exportLibrary(db, directory, parent) {
  const target = mkdtempSync(join(parent, 'Feder-backup-'));
  const filename = join(target, 'notes.sqlite');
  try {
    await backup(db, filename);
    const snapshot = new DatabaseSync(filename, { readOnly: true });
    try {
      copyImages(snapshot, directory, target, []);
    } finally {
      snapshot.close();
    }
    return target;
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

// Import data only. Do not install triggers, virtual tables or views from a backup.
function restoreLibrary(db, directory, folder, transaction, index, schemaVersion) {
  const filename = join(folder, 'notes.sqlite');
  if (!lstatSync(filename).isFile()) throw Error('Select a Feder backup folder');
  const snapshot = new DatabaseSync(filename, { readOnly: true });
  const copied = [];
  try {
    snapshot.exec('PRAGMA trusted_schema=OFF; BEGIN');
    if (
      snapshot.prepare('PRAGMA user_version').get().user_version !== schemaVersion ||
      snapshot.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
      !snapshot.prepare("SELECT 1 FROM projects WHERE id='default'").get()
    )
      throw Error('Invalid backup');
    transaction(() => {
      copyImages(snapshot, folder, directory, copied);
      db.exec(
        'DELETE FROM notes_fts; DELETE FROM notes; DELETE FROM notebooks; DELETE FROM projects; DELETE FROM settings;',
      );
      const tables = {
        projects: 'id,name,public_id',
        notebooks: 'id,project_id,name,parent_id',
        notes: 'id,project_id,notebook_id,title,markdown,revision,created_at,updated_at,public_id',
        note_history: 'note_id,revision,updated_at,markdown',
        images: 'id,note_id,mime',
        settings: 'key,value',
      };
      for (const [table, fields] of Object.entries(tables)) {
        // Schema v1 backups from before history was introduced have no such table.
        if (
          table === 'note_history' &&
          !snapshot
            .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='note_history'")
            .get()
        )
          continue;
        const columns = fields.split(',');
        const insert = db.prepare(
          `INSERT INTO ${table} (${fields}) VALUES (${columns.map(() => '?')})`,
        );
        for (const row of snapshot.prepare(`SELECT ${fields} FROM ${table}`).iterate()) {
          insert.run(...columns.map((name) => row[name]));
          if (table === 'notes') index(row);
        }
      }
    });
  } catch (error) {
    for (const file of copied) rmSync(file, { force: true });
    throw error;
  } finally {
    snapshot.close();
  }
}
module.exports = { exportLibrary, restoreLibrary };
