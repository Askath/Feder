const { randomBytes } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { parseDocument, stringify, isMap, isScalar, visit } = require('yaml');

function generateId(prefix) {
  return prefix + randomBytes(6).toString('hex');
}

// Patch only the identity values. Serializing the whole document would change
// comments, quoting, whitespace and potentially the meaning of custom YAML.
function withIdentity(markdown, projectId, noteId) {
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  const fields = { project_id: projectId, note_id: noteId };
  const lines = Object.entries(fields).map(([key, id]) => key + ': ' + id);
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : '';
  const generated = ['---', ...lines, '---', ''].join(newline);
  // A deleted header can leave blank lines before the real YAML. Only unwrap
  // an existing generated header if the next mapping identifies the same note.
  const wrapped = markdown.startsWith(bom + generated);
  const offset = bom.length + (wrapped ? generated.length : 0);
  const candidate = markdown.slice(offset).replace(/^(?:[ \t]*\r?\n)+/, '');
  const header = /^---[ \t]*\r?\n([\s\S]*?)(?<=\n)---[ \t]*(?=\r?\n|$)/.exec(candidate);
  function prepend() {
    return wrapped ? markdown : bom + generated + markdown.slice(bom.length);
  }
  if (!header) return prepend();
  const yaml = header[1];
  const doc = parseDocument(yaml, { keepSourceTokens: true });
  const map = doc.contents;
  if (doc.errors.length || (map && !isMap(map))) {
    // Preserve malformed YAML or a non-mapping thematic break verbatim as body.
    return prepend();
  }
  if (wrapped && (doc.get('project_id') !== projectId || doc.get('note_id') !== noteId))
    return markdown;
  if (candidate.length !== markdown.length - bom.length) {
    if (!map?.items.length) return prepend();
    markdown = bom + candidate;
  }
  const start = markdown.indexOf('\n') + 1;
  const missing = [];
  const edits = [];
  const reserved = Object.keys(fields).map((key) => doc.get(key, true));
  const isCanonical = (value, id) =>
    isScalar(value) && value.value === id && (!value.tag || value.tag === 'tag:yaml.org,2002:str');
  const changedNodes = reserved.filter(
    (value, index) => !isCanonical(value, Object.values(fields)[index]),
  );
  if (!changedNodes.length) return markdown;
  // Alias values outside these managed keys must not change when an identity
  // is replaced. Preserve their original resolved values in place.
  // Only edits of anchored identity values can affect unrelated custom YAML.
  // Don't expand a potentially enormous alias graph just to insert or replace
  // a standalone identity scalar.
  let checkMetadata = false;
  for (const value of changedNodes) {
    if (!value) continue;
    visit(value, (_, node) => {
      if (node?.anchor) checkMetadata = true;
    });
  }
  let originalMetadata;
  function customMetadata(document) {
    const result = document.toJS();
    if (result && typeof result === 'object') {
      for (const key of Object.keys(fields)) delete result[key];
    }
    return result ?? {};
  }
  try {
    if (checkMetadata) originalMetadata = customMetadata(doc);
  } catch {
    return prepend();
  }
  for (const [key, id] of Object.entries(fields)) {
    const value = doc.get(key, true);
    if (!value?.range) missing.push(key + ': ' + id);
    else if (!isCanonical(value, id)) {
      if (value.anchor) {
        let oldValue;
        try {
          oldValue =
            isScalar(value) && typeof value.value === 'string'
              ? JSON.stringify(value.value)
              : stringify(value.toJSON(), { collectionStyle: 'flow', lineWidth: 0 }).trim();
        } catch {
          return prepend();
        }
        visit(doc, {
          Alias(_, alias) {
            if (
              alias.resolve(doc) !== value ||
              reserved.some(
                (node) =>
                  node?.range && alias.range[0] >= node.range[0] && alias.range[1] <= node.range[1],
              )
            )
              return;
            edits.push({ from: alias.range[0], to: alias.range[1], text: oldValue });
          },
        });
      }
      if (value.tag && value.tag !== 'tag:yaml.org,2002:str') {
        const pair = map.items.find((item) => item.key?.value === key);
        const token = pair?.srcToken?.sep?.find((item) => item.type === 'tag');
        if (!token) return prepend();
        edits.push({ from: token.offset, to: token.offset + token.source.length, text: '!!str' });
      }
      const [from, to] = value.range;
      const trailing = yaml.slice(from, to).match(/\r?\n$/)?.[0] ?? '';
      edits.push({ from, to, text: (from === to ? ' ' : '') + id + trailing });
    }
  }
  if (missing.length) {
    if (map?.flow) {
      const from = map.range[0] + 1;
      edits.push({ from, to: from, text: missing.join(', ') + (map.items.length ? ', ' : '') });
    } else {
      const from = map?.range[0] ?? 0;
      const indent = from - (yaml.slice(0, from).lastIndexOf('\n') + 1);
      edits.push({
        from,
        to: from,
        text: missing.map((line) => line + newline + ' '.repeat(indent)).join(''),
      });
    }
  }
  const original = markdown;
  for (const { from, to, text } of edits.sort((a, b) => b.from - a.from)) {
    markdown = markdown.slice(0, start + from) + text + markdown.slice(start + to);
  }
  const result = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)(?<=\n)---[ \t]*(?=\r?\n|$)/.exec(markdown);
  const validated = result && parseDocument(result[1]);
  try {
    if (
      validated &&
      !validated.errors.length &&
      Object.entries(fields).every(([key, id]) => isCanonical(validated.get(key, true), id)) &&
      (!checkMetadata || isDeepStrictEqual(originalMetadata, customMetadata(validated)))
    )
      return markdown;
  } catch {
    // Unresolved aliases, malformed tags and invalid YAML stay as source text.
  }
  markdown = original;
  return prepend();
}

function identities(db, generate = generateId) {
  // All allocations run inside the library's BEGIN IMMEDIATE transaction.
  function allocate(table) {
    const exists = db.prepare('SELECT 1 FROM ' + table + ' WHERE public_id = ?');
    for (let attempt = 0; attempt < 32; attempt++) {
      const id = generate(table === 'projects' ? 'p' : 'n');
      if (!exists.get(id)) return id;
    }
    throw Error('Could not allocate unique ID');
  }
  function project(id) {
    return db.prepare('SELECT public_id FROM projects WHERE id=?').get(id).public_id;
  }
  // Older processes write SQLite directly. Track changes in SQLite so even
  // clients unaware of public IDs invalidate the previous check. Install and
  // drain the queue under the same write lock as the migration.
  function installTracking() {
    const { count } = db
      .prepare(
        `
      SELECT count(*) AS count FROM sqlite_schema
      WHERE (type='table' AND name='pending_identity_checks')
         OR (type='trigger' AND name IN ('track_note_identity_insert', 'track_note_identity_update',
             'track_project_identity_insert', 'track_project_identity_update'))
    `,
      )
      .get();
    if (count === 5) return;
    db.exec(`
      CREATE TABLE IF NOT EXISTS pending_identity_checks (
        note_id TEXT PRIMARY KEY NOT NULL REFERENCES notes(id) ON DELETE CASCADE
      );
      CREATE TRIGGER IF NOT EXISTS track_note_identity_insert AFTER INSERT ON notes BEGIN
        INSERT OR IGNORE INTO pending_identity_checks VALUES (new.id);
      END;
      CREATE TRIGGER IF NOT EXISTS track_note_identity_update
      AFTER UPDATE OF markdown, public_id, project_id ON notes BEGIN
        INSERT OR IGNORE INTO pending_identity_checks VALUES (new.id);
      END;
      CREATE TRIGGER IF NOT EXISTS track_project_identity_insert AFTER INSERT ON projects BEGIN
        INSERT OR IGNORE INTO pending_identity_checks SELECT id FROM notes WHERE project_id=new.id;
      END;
      CREATE TRIGGER IF NOT EXISTS track_project_identity_update AFTER UPDATE OF public_id ON projects BEGIN
        INSERT OR IGNORE INTO pending_identity_checks SELECT id FROM notes WHERE project_id=new.id;
      END;
      INSERT OR IGNORE INTO pending_identity_checks SELECT id FROM notes;
    `);
  }
  function checked(id) {
    db.prepare('DELETE FROM pending_identity_checks WHERE note_id=?').run(id);
  }
  function migrate() {
    for (const table of ['projects', 'notes']) {
      if (
        !db
          .prepare('PRAGMA table_info(' + table + ')')
          .all()
          .some((col) => col.name === 'public_id')
      ) {
        db.exec('ALTER TABLE ' + table + ' ADD COLUMN public_id TEXT');
      }
      db.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS ' + table + '_public_id ON ' + table + '(public_id)',
      );
    }
    installTracking();
    for (const { id } of db.prepare('SELECT id FROM projects WHERE public_id IS NULL').all()) {
      db.prepare('UPDATE projects SET public_id=? WHERE id=?').run(allocate('projects'), id);
    }
    const update = db.prepare(
      'UPDATE notes SET public_id=?, markdown=?, revision=revision+? WHERE id=?',
    );
    const changed = [];
    // A pre-versioned client can still overwrite Markdown even if both IDs
    // appear in body text. Validate real front matter, not arbitrary substrings.
    // Read one document at a time instead of retaining every body in memory.
    const noteIds = db.prepare('SELECT note_id AS id FROM pending_identity_checks').all();
    const read =
      db.prepare(`SELECT notes.id, notes.public_id, notes.markdown, projects.public_id AS owner
      FROM notes JOIN projects ON notes.project_id = projects.id WHERE notes.id=?`);
    for (const { id } of noteIds) {
      const row = read.get(id);
      if (!row) continue; // A legacy writer may have deleted the note without foreign keys.
      const noteId = row.public_id ?? allocate('notes');
      const markdown = withIdentity(row.markdown, row.owner, noteId);
      if (row.public_id !== noteId || row.markdown !== markdown) {
        // Initial migration is not an edit. Repairing an already-addressable
        // note, however, must invalidate clients holding its previous revision.
        // Leave updated_at unchanged so repairs do not reorder the library.
        const revisionDelta = row.public_id !== null && row.markdown !== markdown ? 1 : 0;
        update.run(noteId, markdown, revisionDelta, row.id);
        changed.push(row.id);
      }
    }
    if (noteIds.length) db.exec('DELETE FROM pending_identity_checks');
    return changed;
  }
  function resolveProject(id) {
    const row = db.prepare('SELECT id FROM projects WHERE public_id=?').get(id);
    if (!row) throw Error('Project not found');
    return row.id;
  }
  function resolveNote(projectId, id) {
    const row = db
      .prepare('SELECT id FROM notes WHERE project_id=? AND public_id=?')
      .get(projectId, id);
    if (!row) throw Error('Note not found in project');
    return row.id;
  }
  function note(id) {
    return db.prepare('SELECT public_id FROM notes WHERE id=?').get(id).public_id;
  }
  return { allocate, checked, migrate, project, note, resolveProject, resolveNote };
}
module.exports = { identities, withIdentity };
