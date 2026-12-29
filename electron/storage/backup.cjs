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

// Copy only application data. Never import triggers, views, indexes or the local revision clock.
const tables = {
  projects: 'id,name,public_id',
  notebooks: 'id,project_id,name,parent_id',
  notes: 'id,project_id,notebook_id,title,markdown,revision,created_at,updated_at,public_id',
  note_history: 'note_id,revision,updated_at,markdown',
  images: 'id,note_id,mime',
  settings: 'key,value',
};

function* images(source, from, missing) {
  const origin = join(from, 'attachments');
  const directory = lstatSync(origin, { throwIfNoEntry: false });
  if (directory && !directory.isDirectory()) throw Error('Invalid attachment directory');
  for (const { id } of source.prepare('SELECT id FROM images').iterate()) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid image ID');
    const src = join(origin, id);
    const stat = lstatSync(src, { throwIfNoEntry: false });
    if (!stat && missing) {
      missing.push(id);
      continue;
    }
    if (!stat?.isFile() || stat.size > 20 * 1024 * 1024) throw Error('Invalid attachment');
    yield { id, bytes: readFileSync(src) };
  }
}

function copyImages(source, from, to, copied, missing) {
  const target = join(to, 'attachments');
  for (const { id, bytes } of images(source, from, missing)) {
    mkdirSync(target, { recursive: true });
    if (!lstatSync(target).isDirectory()) throw Error('Invalid attachment destination');
    const dest = join(target, id);
    if (existsSync(dest)) {
      if (!lstatSync(dest).isFile() || !readFileSync(dest).equals(bytes))
        throw Error('Conflicting attachment');
    } else {
      writeFileSync(dest, bytes, { flag: 'wx', mode: 0o600 });
      copied.push(dest);
    }
  }
}

async function exportLibrary(db, directory, parent, missing) {
  const target = mkdtempSync(join(parent, 'Feder-backup-'));
  const filename = join(target, 'notes.sqlite');
  try {
    await backup(db, filename);
    const snapshot = new DatabaseSync(filename, { readOnly: true });
    try {
      copyImages(snapshot, directory, target, [], missing);
      if (missing?.length) {
        writeFileSync(join(target, 'missing-attachments.json'), JSON.stringify(missing), {
          mode: 0o600,
          flag: 'wx',
        });
      }
    } finally {
      snapshot.close();
    }
    return target;
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

function validateBackup(snapshot, folder, schemaVersion) {
  snapshot.exec('PRAGMA trusted_schema=OFF; BEGIN');
  if (
    snapshot.prepare('PRAGMA user_version').get().user_version !== schemaVersion ||
    snapshot.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
    snapshot.prepare('PRAGMA foreign_key_check').get() ||
    !snapshot.prepare("SELECT 1 FROM projects WHERE id='default'").get()
  )
    throw Error('Invalid backup');
  const present = snapshot.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  const imports = [];
  for (const [table, fields] of Object.entries(tables)) {
    // Schema v1 backups from before history was introduced have no such table.
    if (!present.get(table)) {
      if (table === 'note_history') continue;
      throw Error('Incomplete backup');
    }
    const archived =
      table === 'notes' &&
      snapshot
        .prepare('PRAGMA table_info(notes)')
        .all()
        .some(({ name }) => name === 'archived');
    const columns = archived ? fields + ',archived' : fields;
    imports.push({
      table,
      fields: columns,
      select: snapshot.prepare(`SELECT ${columns} FROM ${table}`),
    });
  }
  // Preflight all files before creating a safety copy or requesting degraded recovery.
  for (const image of images(snapshot, folder)) {
    if (!image.bytes.length) throw Error('Empty attachment');
  }
  return imports;
}

// This value survives even restores in which a previously edited note disappears.
// Every restored head must be newer than all revisions previously observed here.
function nextRevision(db, snapshot = db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS restore_clock (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL)',
  );
  const high = (source) =>
    source.prepare('SELECT coalesce(max(revision), 0) AS n FROM notes').get().n;
  const previous = db.prepare('SELECT revision FROM restore_clock WHERE id=1').get()?.revision ?? 0;
  const next = Math.max(previous, high(db), high(snapshot)) + 1;
  if (!Number.isSafeInteger(next)) throw Error('Invalid revision');
  db.prepare('INSERT OR REPLACE INTO restore_clock VALUES (1, ?)').run(next);
  return next;
}

async function restoreLibrary(db, directory, folder, options) {
  const { transaction, index, schemaVersion, libraryVersion, confirmIncomplete, advanceHeads } =
    options;
  const version = libraryVersion();
  const filename = join(folder, 'notes.sqlite');
  if (!lstatSync(filename).isFile()) throw Error('Select a Feder backup folder');
  const snapshot = new DatabaseSync(filename, { readOnly: true });
  const copied = [];
  try {
    const imports = validateBackup(snapshot, folder, schemaVersion);
    const missing = [];
    await exportLibrary(db, directory, directory, missing);
    if (missing.length && (await confirmIncomplete()) !== true) return false;
    transaction(() => {
      // BEGIN IMMEDIATE precedes this check. MCP cannot commit between it and replacement.
      if (libraryVersion() !== version) throw Error('Library changed');
      const revision = nextRevision(db, snapshot);
      copyImages(snapshot, folder, directory, copied);
      db.exec(
        'DELETE FROM notes_fts; DELETE FROM notes; DELETE FROM notebooks; DELETE FROM projects; DELETE FROM settings;',
      );
      for (const { table, fields, select } of imports) {
        const columns = fields.split(',');
        const insert = db.prepare(
          `INSERT INTO ${table} (${fields}) VALUES (${columns.map(() => '?')})`,
        );
        for (const row of select.iterate()) {
          insert.run(...columns.map((name) => row[name]));
          if (table === 'notes') index(row);
        }
      }
      advanceHeads(revision);
    });
    return true;
  } catch (error) {
    for (const file of copied) rmSync(file, { force: true });
    throw error;
  } finally {
    snapshot.close();
  }
}
module.exports = { validateBackup, exportLibrary, restoreLibrary, nextRevision };
