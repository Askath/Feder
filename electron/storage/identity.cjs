const { randomBytes } = require('node:crypto');
const { parseDocument, isMap } = require('yaml');

function generateId(prefix) {
  return prefix + randomBytes(6).toString('hex');
}

// Patch only the identity values. Serializing the whole document would change
// comments, quoting, whitespace and potentially the meaning of custom YAML.
function withIdentity(markdown, projectId, noteId) {
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  const fields = { project_id: projectId, note_id: noteId };
  const header = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)(?<=\n)---[ \t]*(?=\r?\n|$)/.exec(markdown);
  const lines = Object.entries(fields).map(([key, id]) => key + ': ' + id);
  if (!header) {
    const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : '';
    return bom + ['---', ...lines, '---', markdown.slice(bom.length)].join(newline);
  }
  const yaml = header[1];
  const start = markdown.indexOf('\n') + 1;
  const doc = parseDocument(yaml);
  const map = doc.contents;
  if (map && !isMap(map)) {
    // Preserve a non-mapping thematic break as body text.
    return ['---', ...lines, '---', markdown].join(newline);
  }
  const missing = [];
  const edits = [];
  for (const [key, id] of Object.entries(fields)) {
    const value = doc.get(key, true);
    if (!value?.range) missing.push(key + ': ' + id);
    else if (value.value !== id) {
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
  for (const { from, to, text } of edits.sort((a, b) => b.from - a.from)) {
    markdown = markdown.slice(0, start + from) + text + markdown.slice(start + to);
  }
  return markdown;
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
    for (const { id } of db.prepare('SELECT id FROM projects WHERE public_id IS NULL').all()) {
      db.prepare('UPDATE projects SET public_id=? WHERE id=?').run(allocate('projects'), id);
    }
    const update = db.prepare('UPDATE notes SET public_id=?, markdown=? WHERE id=?');
    for (const { id } of db.prepare('SELECT id FROM notes WHERE public_id IS NULL').all()) {
      const row = db.prepare('SELECT markdown, project_id FROM notes WHERE id=?').get(id);
      const noteId = allocate('notes');
      update.run(noteId, withIdentity(row.markdown, project(row.project_id), noteId), id);
    }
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
  return { allocate, migrate, project, note, resolveProject, resolveNote };
}
module.exports = { identities, withIdentity };
