const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const {
  readdirSync,
  symlinkSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openLibrary } = require('./notes.cjs');

function withoutIdentity(markdown) {
  assert.match(markdown, /project_id: p[a-f0-9]{12}\r?\n *note_id: n[a-f0-9]{12}\r?\n/);
  return markdown
    .replace(/project_id: p[a-f0-9]{12}\r?\n *note_id: n[a-f0-9]{12}\r?\n/, '')
    .replace(/^---\r?\n---\r?\n/, '');
}

function directory(t) {
  const root = mkdtempSync(join(tmpdir(), 'feder-library-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

test('migrates legacy notes once and retains the original Markdown', (t) => {
  const root = directory(t);
  mkdirSync(join(root, 'notes'));
  const original = join(root, 'notes', 'First.md');
  writeFileSync(original, '# First');
  let library = openLibrary(root);
  assert.equal(library.listNotes('default').filter(({ title }) => title === 'First').length, 1);
  library.close();
  library = openLibrary(root);
  const note = library.listNotes('default').find(({ title }) => title === 'First');
  assert.equal(library.listNotes('default').filter(({ title }) => title === 'First').length, 1);
  assert.equal(withoutIdentity(library.readNote('default', note.id).markdown), '# First');
  assert.equal(readFileSync(original, 'utf8'), '# First');
  library.close();
});

test('retries migration without duplicates after a source read fails', (t) => {
  const root = directory(t);
  mkdirSync(join(root, 'notes'));
  const good = join(root, 'notes', 'Good.md');
  const bad = join(root, 'notes', 'Unreadable.md');
  writeFileSync(good, 'Good');
  writeFileSync(bad, Buffer.from([255]));
  assert.throws(() => openLibrary(root));
  writeFileSync(bad, 'Recovered');
  const library = openLibrary(root);
  const migrated = library
    .listNotes('default')
    .filter(({ title }) => ['Good', 'Unreadable'].includes(title));
  assert.equal(migrated.length, 2);
  library.close();
});

test('keeps managed front matter out of bounded explorer excerpts', (t) => {
  const library = openLibrary(directory(t));
  t.after(() => library.close());
  const { id } = library.createProject('Excerpts');
  library.importNote(id, 'BOM', '\uFEFF# Heading\r\n**Visible** body');
  library.importNote(id, 'Padded', '--- \r\ntags: [work]\r\n---\t\r\n\r\n# Heading\r\nBody');
  library.importNote(id, 'Long', '---\ndescription: ' + 'x'.repeat(600) + '\n---\nBody');

  const { notes } = library.getExplorer(id);
  assert.deepEqual(Object.fromEntries(notes.map(({ title, excerpt }) => [title, excerpt])), {
    BOM: 'Visible body',
    Padded: 'Body',
    Long: '',
  });
});

test('scopes notes to projects and updates revisions and FTS together', (t) => {
  const root = directory(t);
  const library = openLibrary(root);
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  t.after(() => {
    db.close();
    library.close();
  });
  db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)').run('work', 'Work');
  assert.equal(library.getProjects().lastProjectId, 'default');
  const note = library.saveNote({ projectId: 'default', title: 'Title', markdown: 'oldword' });
  assert.throws(() => library.readNote('work', note.id));
  assert.deepEqual(library.listNotes('work'), []);
  assert.throws(() =>
    library.saveNote({
      projectId: 'work',
      ...{ noteId: note.id, expectedRevision: note.revision },
      markdown: 'wrong',
    }),
  );
  assert.throws(() =>
    library.saveNote({
      projectId: 'default',
      noteId: note.id,
      expectedRevision: 0,
      markdown: 'stale',
    }),
  );
  const saved = library.saveNote({
    projectId: 'default',
    noteId: note.id,
    expectedRevision: note.revision,
    markdown: 'newword',
  });
  assert.equal(saved.revision, note.revision + 1);
  assert.ok(saved.updatedAt > note.updatedAt);
  const same = library.saveNote({
    projectId: 'default',
    noteId: note.id,
    expectedRevision: saved.revision,
    markdown: 'newword',
  });
  assert.equal(same.revision, saved.revision + 1);
  assert.equal(same.updatedAt, saved.updatedAt);
  const search = db.prepare('SELECT note_id FROM notes_fts WHERE notes_fts MATCH ?');
  assert.equal(search.get('oldword'), undefined);
  assert.equal(search.get('newword').note_id, note.id);
  const imported = library.importNote('work', 'Copy', 'Imported');
  assert.equal(imported.projectId, 'work');
  assert.ok(imported.updatedAt > 0);
  assert.equal(library.getProjects().lastProjectId, 'work');
});

require('./library-contract.test.cjs')((t) => {
  const library = openLibrary(directory(t));
  t.after(() => library.close());
  return library;
});

test('rebuilds the legacy index once without changing imported notes', async (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const note = library.importNote(
    'default',
    'Example',
    '---\ntags: [Secretword]\n---\nVisibleword',
  );
  library.close();
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.exec("DELETE FROM settings WHERE key='body-index-v1'; DELETE FROM notes_fts");
  library = openLibrary(root);
  const search = (query) => library.searchNoteBodies({ projectId: 'default', query });
  assert.deepEqual(await search('secretword'), []);
  assert.deepEqual(await search('visibleword'), [{ noteId: note.id }]);
  assert.deepEqual(library.readNote('default', note.id), note);
  library.close();
  db.exec('DELETE FROM notes_fts');
  db.close();
  library = openLibrary(root);
  t.after(() => library.close());
  assert.deepEqual(await search('visibleword'), []);
});

test('returns searchable saved bodies without front matter and scoped to project', async (t) => {
  const library = openLibrary(directory(t));
  t.after(() => library.close());
  const work = library.createProject('Work').id;
  const other = library.createProject('Other').id;
  const note = library.importNote(work, 'Reference', '---\ntags: [Work]\n---\n\nUseful body');
  library.importNote(other, 'Private', 'Other project body');

  assert.deepEqual(await library.searchNoteBodies({ projectId: work, query: 'body' }), [
    { noteId: note.id },
  ]);
});

test('upgrades a flat notebook database and preserves existing root notes', (t) => {
  const root = directory(t);
  const old = new DatabaseSync(join(root, 'notes.sqlite'));
  old.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL);
    CREATE TABLE notebooks (
      id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id), name TEXT NOT NULL,
      PRIMARY KEY (project_id, id)
    );
    CREATE TABLE notes (
      id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL, notebook_id TEXT NOT NULL,
      title TEXT NOT NULL, markdown TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      FOREIGN KEY (project_id, notebook_id) REFERENCES notebooks(project_id, id)
    );
    INSERT INTO projects VALUES ('default', 'Default project');
    INSERT INTO notebooks VALUES ('default', 'default', 'Notes');
    INSERT INTO notes VALUES ('existing', 'default', 'default', 'Root note', 'Original', 2, 1, 2);
  `);
  old.close();

  let library = openLibrary(root);
  assert.deepEqual(library.getExplorer('default').folders, []);
  assert.equal(library.getExplorer('default').notes[0].notebookId, 'default');
  const folder = library.createFolder('default', 'Plans', null);
  library.moveNote('default', 'existing', folder.id);
  library.setExplorerSort('default', 'name');
  library.close();

  library = openLibrary(root);
  t.after(() => library.close());
  const explorer = library.getExplorer('default');
  assert.deepEqual(explorer.folders, [folder]);
  assert.equal(explorer.sort, 'name');
  assert.equal(explorer.notes[0].notebookId, folder.id);
  assert.equal(withoutIdentity(library.readNote('default', 'existing').markdown), 'Original');
});

test('scopes nested folders and note moves to the project', (t) => {
  const root = directory(t);
  const library = openLibrary(root);
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  t.after(() => {
    db.close();
    library.close();
  });
  db.prepare('INSERT INTO projects (id,name) VALUES (?, ?)').run('work', 'Work');
  assert.equal(library.getExplorer('default').sort, 'recent');
  const plans = library.createFolder('default', '  Plans  ', null);
  const drafts = library.createFolder('default', 'Drafts', plans.id);
  assert.equal(plans.name, 'Plans');
  assert.equal(drafts.parentId, plans.id);
  assert.throws(() => library.createFolder('default', 'plans', null), /already exists/);
  assert.throws(() => library.createFolder('default', '   ', null), /name/);
  assert.throws(() => library.createFolder('work', 'Cross-project', plans.id));
  const other = library.createFolder('work', 'Plans', null);
  assert.doesNotThrow(() => library.createFolder('default', 'Plans', drafts.id));

  const note = library.saveNote({ projectId: 'default', title: 'Title', markdown: 'body' });
  assert.equal(note.notebookId, 'default');
  assert.throws(() => library.moveNote('default', note.id, other.id));
  assert.throws(() => library.moveNote('work', note.id, other.id));
  library.moveNote('default', note.id, drafts.id);
  assert.deepEqual({ ...library.readNote('default', note.id) }, { ...note, notebookId: drafts.id });
  library.moveNote('default', note.id, null);
  assert.deepEqual(library.readNote('default', note.id), note);
  library.setExplorerSort('work', 'name');
  assert.equal(library.getExplorer('default').sort, 'recent');
  assert.equal(library.getExplorer('work').sort, 'name');
  assert.throws(() => library.setExplorerSort('default', 'title'));

  assert.equal(library.importNote('work', 'Imported', 'body').notebookId, 'work');
});

test('creates an empty project and remembers which project was opened', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const project = library.createProject('  Research  ');
  assert.equal(project.name, 'Research');
  assert.equal(library.getProjects().lastProjectId, project.id);
  assert.deepEqual(library.openProject(project.id), { notes: [], folders: [], sort: 'recent' });
  assert.throws(() => library.createProject('research'), /already exists/);
  assert.throws(() => library.createProject('   '), /required/);
  assert.throws(() => library.openProject('missing'), /not found/);
  assert.equal(library.getProjects().lastProjectId, project.id);
  const note = library.saveNote({ projectId: project.id, title: 'Source', markdown: 'body' });
  assert.equal(note.notebookId, project.id);
  assert.equal(
    library.openProject('default').notes.some(({ id }) => id === note.id),
    false,
  );
  library.close();

  library = openLibrary(root);
  t.after(() => library.close());
  assert.equal(library.getProjects().lastProjectId, 'default');
  assert.equal(library.openProject(project.id).notes[0].id, note.id);
  assert.equal(library.getProjects().lastProjectId, project.id);
});

test('adds tagged sample notes once alongside existing notes', (t) => {
  const root = directory(t);
  mkdirSync(join(root, 'notes'));
  writeFileSync(join(root, 'notes', 'My note.md'), 'My own content');
  let library = openLibrary(root);
  const notes = library.listNotes('default');
  const originals = notes.filter(({ title }) => title === 'My note');
  const samples = notes.filter(({ tags }) => tags?.length);
  assert.deepEqual(
    samples.map(({ title }) => title),
    ['Welcome to Feder', 'Keyboard shortcuts', 'How to use Feder'],
  );
  assert.equal(originals.length, 1);
  assert.deepEqual(originals[0].tags, []);
  assert.equal(notes[0].id, originals[0].id);
  const sample = samples.find(({ title }) => title === 'Welcome to Feder');
  assert.deepEqual(sample.tags, ['Getting started', 'Ideas']);
  assert.match(library.readNote('default', sample.id).markdown, /# Welcome to Feder/);

  const revised = library.saveNote({
    projectId: 'default',
    noteId: sample.id,
    expectedRevision: sample.revision,
    markdown: 'Updated sample',
  });
  assert.deepEqual(revised.tags, []);
  library.close();

  library = openLibrary(root);
  t.after(() => library.close());
  assert.equal(library.listNotes('default').length, notes.length);
  assert.equal(withoutIdentity(library.readNote('default', sample.id).markdown), 'Updated sample');
  assert.deepEqual(library.openProject(library.createProject('Clean project').id).notes, []);
});

test('derives tags on save and import without changing Markdown', (t) => {
  const library = openLibrary(directory(t));
  t.after(() => library.close());
  const projectId = library.createProject('Research').id;
  const markdown = '\uFEFF---\r\ntags: Café, Cafe\u0301, , IDEAS, ideas\r\n---\r\n# Source';
  const note = library.importNote(projectId, 'Source', markdown);
  assert.deepEqual(note.tags, ['Café', 'IDEAS']);
  assert.equal(withoutIdentity(library.readNote(projectId, note.id).markdown), markdown);
  assert.deepEqual(library.getExplorer(projectId).notes[0].tags, note.tags);

  const save = (next, expectedRevision = note.revision) =>
    library.saveNote({ projectId, noteId: note.id, expectedRevision, markdown: next });
  const updated = save('---\ntags:\n  - Research\n  - "Draft, first"\n---\n# Source');
  assert.deepEqual(updated.tags, ['Research', 'Draft, first']);
  assert.throws(() => save('---\ntags: stale\n---'), /revision conflict/);
  assert.deepEqual(library.readNote(projectId, note.id).tags, updated.tags);
  assert.deepEqual(save('---\ntags: [broken\n---\n# Source', updated.revision).tags, []);
  assert.deepEqual(
    library.saveNote({ projectId, title: 'Body only', markdown: '# Source\n\ntags: body' }).tags,
    [],
  );
});

test('backfills saved front matter and advances the revision of an existing public note', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const note = library.saveNote({ projectId: 'default', title: 'Old note', markdown: '# Old' });
  library.close();

  const markdown = '---\ntags: [Work, Ideas]\n---\n# Old';
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.exec(
    "DROP TABLE IF EXISTS note_tags; DELETE FROM settings WHERE key = 'note-tags-backfilled'",
  );
  db.prepare('UPDATE notes SET markdown = ? WHERE id = ?').run(markdown, note.id);
  db.close();

  library = openLibrary(root);
  t.after(() => library.close());
  assert.deepEqual(library.readNote('default', note.id), {
    ...note,
    revision: note.revision + 1,
    markdown: require('./identity.cjs').withIdentity(
      markdown,
      library.publicProjectId('default'),
      library.publicNoteId(note.id),
    ),
    tags: ['Work', 'Ideas'],
  });
});

test('remembers the last opened note per project without changing note metadata', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const original = library.saveNote({ projectId: 'default', title: 'Original', markdown: 'First' });
  const newer = library.saveNote({ projectId: 'default', title: 'Newer', markdown: 'Second' });
  assert.equal(library.getProjects().lastNoteId, newer.id);
  const viewed = library.openNote('default', original.id);
  assert.deepEqual(viewed, library.readNote('default', original.id));
  assert.equal(viewed.revision, original.revision);
  assert.equal(viewed.updatedAt, original.updatedAt);

  const other = library.createProject('Other');
  assert.equal(library.getProjects().lastNoteId, null);
  const imported = library.importNote(other.id, 'Import', 'Imported body');
  assert.throws(() => library.openNote(other.id, original.id));
  assert.equal(library.getProjects().lastNoteId, imported.id);
  library.openProject('default');
  library.close();

  library = openLibrary(root);
  assert.equal(library.getProjects().lastNoteId, original.id);
  library.close();
});

test('validates editor preferences and persists them across library sessions', (t) => {
  const root = directory(t);
  using db = new DatabaseSync(join(root, 'notes.sqlite'));
  let library = openLibrary(root);
  assert.deepEqual(library.getEditorPreferences(), {
    fontFamily: 'default',
    fontSize: 14,
    theme: 'dark',
  });
  const preferences = {
    fontFamily: 'local:Helvetica Neue',
    fontSize: 21,
    theme: 'dark',
    vim: true,
  };
  library.saveEditorPreferences(preferences);
  for (const invalid of [
    null,
    { ...preferences, fontFamily: 'unknown' },
    { ...preferences, fontFamily: 'local:' },
    { ...preferences, fontFamily: 'local:Foo\nBar' },
    { ...preferences, fontFamily: 'local:' + 'A'.repeat(257) },
    { ...preferences, fontSize: 14.5 },
    { ...preferences, vim: 'yes' },
    { ...preferences, fontSize: 9 },
    { ...preferences, fontSize: 33 },
  ]) {
    assert.throws(() => library.saveEditorPreferences(invalid), /Invalid editor preferences/);
  }
  library.close();

  library = openLibrary(root);
  try {
    assert.deepEqual(library.getEditorPreferences(), preferences);
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run('corrupt', 'editor-preferences');
    assert.deepEqual(library.getEditorPreferences(), {
      fontFamily: 'default',
      fontSize: 14,
      theme: 'dark',
    });
  } finally {
    library.close();
  }
});

test('persists theme and upgrades legacy font preferences', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  library.saveEditorPreferences({ fontFamily: 'menlo', fontSize: 18 });
  assert.equal(library.getEditorPreferences().theme, 'dark');
  library.saveEditorPreferences({ fontFamily: 'menlo', fontSize: 18, theme: 'light' });
  library.close();
  library = openLibrary(root);
  t.after(() => library.close());
  assert.deepEqual(library.getEditorPreferences(), {
    fontFamily: 'menlo',
    fontSize: 18,
    theme: 'light',
  });
  assert.throws(() =>
    library.saveEditorPreferences({ fontFamily: 'menlo', fontSize: 18, theme: '../invalid' }),
  );
});

test('routes concurrent worker searches to the right caller and rejects invalid requests', async (t) => {
  const library = openLibrary(directory(t), { backgroundSearch: true });
  t.after(() => library.close());
  const search = (query) => library.searchNoteBodies({ projectId: 'default', query });
  const [first, second] = await Promise.all([search('undo'), search('recipe')]);
  assert.deepEqual(first, [{ noteId: 'sample-shortcuts' }]);
  assert.deepEqual(second, [{ noteId: 'sample-guide' }]);
  await assert.rejects(search(42));
});

const starterTitles = [
  'Bug fix',
  'Codebase exploration',
  'Implementation plan',
  'Refactoring plan',
];

test('shows template types on starter templates and ordinary notes', (t) => {
  const library = openLibrary(directory(t));
  t.after(() => library.close());
  assert.deepEqual(
    library.listTemplates().map((note) => note.templateType),
    ['bug_fix', 'code_exploration', 'implementation_plan', 'refactoring_plan'],
  );
  const { id } = library.createProject('Labels');
  library.importNote(id, 'Typed', '---\nshow_template_in_explorer: code_exploration\n---\nBody');
  library.importNote(id, 'Invalid', '---\nshow_template_in_explorer: [no]\n---\nBody');
  library.importNote(id, 'Plain', 'show_template_in_explorer: hidden');
  const notes = library.getExplorer(id).notes;
  assert.deepEqual(
    notes
      .filter((note) => note.templateType)
      .map((note) => [note.title, note.templateType, note.excerpt]),
    [['Typed', 'code_exploration', 'Body']],
  );
});

test('adds labels to untouched older starters only once', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  library.close();
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.exec(`
    DELETE FROM settings WHERE key='starter-template-labels';
    UPDATE notes SET markdown=replace(markdown, '  show_template_in_explorer: bug_fix' || char(10), '')
      WHERE id='template-bugfix';
    UPDATE notes SET revision=2, markdown='---' || char(10) || '  template: yes' || char(10) || '---'
      WHERE id='template-refactor';
  `);
  db.close();
  library = openLibrary(root);
  library.close();
  library = openLibrary(root);
  t.after(() => library.close());
  const bug = library.readNote('default', 'template-bugfix');
  assert.equal(bug.revision, 2);
  assert.match(bug.markdown, /show_template_in_explorer: bug_fix/);
  assert.doesNotMatch(
    library.readNote('default', 'template-refactor').markdown,
    /show_template_in_explorer/,
  );
});

test('the plan template explains lifecycle tags without becoming a draft task', (t) => {
  const library = openLibrary(directory(t));
  t.after(() => library.close());
  const exploration = library.readTemplate('template-code-exploration');
  for (const state of ['draft', 'in-progress', 'done'])
    assert.ok(exploration.includes('status:' + state), state);
  assert.deepEqual(library.readNote('default', 'template-code-exploration').tags, []);
  const id = 'template-implementation-plan';
  const body = library.readTemplate(id);
  for (const state of ['draft', 'in-progress', 'paused', 'abandoned', 'done'])
    assert.ok(body.includes('status:' + state), state);
  assert.doesNotMatch(body, /^State:/m);
  assert.match(body, /## Status[\s\S]*Approval and agreed scope/);
  assert.deepEqual(library.readNote('default', id).tags, []);
});

test('adds starter templates once to existing libraries and preserves edits until reset', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const summaries = () => library.listTemplates().map(({ id, title }) => ({ id, title }));
  const originals = summaries();
  assert.deepEqual(
    originals.map(({ title }) => title),
    starterTitles,
  );
  library.close();

  // Simulate a library that already received the welcome guides.
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.exec(`
    DELETE FROM notes_fts WHERE note_id IN (SELECT note_id FROM note_templates);
    DELETE FROM notes WHERE id IN (SELECT note_id FROM note_templates);
    DELETE FROM settings WHERE key = 'starter-templates-seeded';
  `);
  db.close();
  library = openLibrary(root);
  assert.deepEqual(summaries(), originals);
  const original = library.readNote('default', originals[0].id);
  library.saveNote({
    projectId: 'default',
    noteId: original.id,
    expectedRevision: original.revision,
    markdown: 'My custom version',
  });
  library.close();

  library = openLibrary(root);
  t.after(() => library.close());
  assert.equal(
    withoutIdentity(library.readNote('default', original.id).markdown),
    'My custom version',
  );
  assert.deepEqual(summaries(), originals.slice(1));
  library.resetLibrary();
  assert.deepEqual(summaries(), originals);
  assert.equal(
    withoutIdentity(library.readNote('default', original.id).markdown),
    withoutIdentity(original.markdown),
  );
});

test('resets the library to the original guides and root templates across restarts', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  library.saveEditorPreferences({ fontFamily: 'menlo', fontSize: 18 });
  const project = library.createProject('Temporary').id;
  library.createFolder('default', 'Temporary', null);
  library.importNote(project, 'One', '---\ntags: [Temporary]\n---\nBody');
  library.saveNote({
    projectId: 'default',
    noteId: 'sample-welcome',
    expectedRevision: 1,
    markdown: 'Modified',
  });
  library.resetLibrary();
  library.close();

  library = openLibrary(root);
  t.after(() => library.close());
  const { projects, lastProjectId, lastNoteId } = library.getProjects();
  assert.deepEqual(
    projects.map(({ id }) => id),
    ['default'],
  );
  assert.equal(lastProjectId, 'default');
  assert.equal(lastNoteId, 'sample-welcome');
  assert.deepEqual(library.getExplorer('default').folders, []);
  const guides = require('./sample-notes.cjs');
  const templates = library.listTemplates();
  assert.deepEqual(
    templates.map(({ title }) => title),
    starterTitles,
  );
  for (const { id } of templates) {
    assert.equal(library.readNote('default', id).notebookId, 'default');
    assert.match(library.readTemplate(id), /^## /);
  }
  assert.deepEqual(
    library.listNotes('default').map(({ id }) => id),
    [...guides, ...templates].map(({ id }) => id),
  );
  for (const guide of guides) {
    assert.equal(withoutIdentity(library.readNote('default', guide.id).markdown), guide.markdown);
  }
  assert.equal(library.getEditorPreferences().fontSize, 18);
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  t.after(() => db.close());
  assert.equal(
    db.prepare('SELECT count(*) AS n FROM notes_fts').get().n,
    guides.length + templates.length,
  );
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM note_tags WHERE name = 'Temporary'").get().n,
    0,
  );
});

test('renames in place and preserves the folder, tags and Markdown after restart', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  t.after(() => library.close());
  const projectId = 'default';
  const folder = library.createFolder(projectId, 'Drafts', null);
  const markdown = '---\ntags: ideas\n---\n# Original body';
  const note = library.saveNote({ projectId, title: 'Oldtitle', markdown });
  library.moveNote(projectId, note.id, folder.id);
  const update = { projectId, noteId: note.id, expectedRevision: note.revision };
  assert.throws(() => library.saveNote({ ...update, title: '   ' }));
  const renamed = library.saveNote({ ...update, title: '  Newtitle  ' });
  assert.throws(() => library.saveNote({ ...update, title: 'Stale' }), /revision conflict/);
  assert.ok(renamed.updatedAt > note.updatedAt);
  library.close();
  library = openLibrary(root);
  assert.deepEqual(library.readNote(projectId, note.id), {
    ...note,
    notebookId: folder.id,
    title: 'Newtitle',
    updatedAt: renamed.updatedAt,
    revision: note.revision + 1,
  });
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  t.after(() => db.close());
  const search = db.prepare('SELECT note_id FROM notes_fts WHERE notes_fts MATCH ?');
  assert.equal(search.get('Oldtitle'), undefined);
  assert.equal(search.get('Newtitle').note_id, note.id);
});

test('global templates survive upgrades and recheck front matter on read', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const starters = library.listTemplates();
  const work = library.createProject('Work').id;
  const markdown = '---\r\ntemplate: yes\r\nid: source\r\nprojectId: work\r\n---\r\n# Plan';
  const saved = library.saveNote({ projectId: work, title: 'Plan', markdown });
  assert.equal(library.listNotes(work)[0].isTemplate, true);
  const plans = library.createFolder(work, 'Plans', null);
  const drafts = library.createFolder(work, 'Drafts', plans.id);
  library.moveNote(work, saved.id, drafts.id);
  const imported = library.importNote('default', 'Agenda', '---\ntemplate: yes\n---\nDiscuss');
  for (const text of [
    'Body\ntemplate: yes',
    '---\ntemplate: no\n---',
    '---\ntemplate: yes\nx: [\n---',
  ]) {
    const ordinary = library.importNote(work, 'Private', text);
    assert.throws(() => library.readTemplate(ordinary.id));
  }
  const expected = [
    { id: imported.id, title: 'Agenda', project: 'Default project' },
    { id: saved.id, title: 'Plan', project: 'Work' },
  ];
  const customTemplates = () =>
    library
      .listTemplates()
      .filter((note) => !starters.some((starter) => starter.id === note.id))
      .map(({ id, title, project }) => ({ id, title, project }));
  assert.deepEqual(customTemplates(), expected);
  library.close();
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.exec("DROP TABLE note_templates; DELETE FROM settings WHERE key = 'templates-v1'");
  library = openLibrary(root);
  t.after(() => {
    db.close();
    library.close();
  });
  assert.deepEqual(customTemplates(), expected);
  assert.equal(library.readNote(work, saved.id).notebookId, drafts.id);
  assert.equal(library.readTemplate(saved.id), '# Plan');
  assert.equal(withoutIdentity(library.readNote(work, saved.id).markdown), markdown);
  library.saveNote({ projectId: work, noteId: saved.id, expectedRevision: 1, markdown: 'Private' });
  assert.equal(withoutIdentity(library.readNote(work, saved.id).markdown), 'Private');
  assert.equal(library.listNotes(work).find((note) => note.id === saved.id).isTemplate, false);
  assert.deepEqual(customTemplates(), expected.slice(0, 1));
  assert.throws(() => library.readTemplate(saved.id));
  db.prepare("UPDATE notes SET markdown = 'Private' WHERE id = ?").run(imported.id);
  assert.throws(() => library.readTemplate(imported.id));
});

test('images belong to one project and note across library restarts', async (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const other = library.createProject('Other');
  const bytes = Buffer.from('image bytes');
  const id = await library.addImage('default', 'sample-welcome', bytes, 'image/png');
  library.close();
  library = openLibrary(root);
  t.after(() => library.close());
  const read = (key) => library.readImage('default', 'sample-welcome', key);
  assert.deepEqual(await read(id), { bytes, mime: 'image/png' });
  assert.equal(await library.readImage(other.id, 'sample-welcome', id), null);
  const sibling = library.saveNote({ projectId: 'default', title: 'Sibling', markdown: '' });
  assert.equal(await library.readImage('default', sibling.id, id), null);
  assert.equal(await read('../notes.sqlite'), null);
  const file = join(root, 'attachments', id);
  rmSync(file);
  symlinkSync(join(root, 'notes.sqlite'), file);
  assert.ok((await read(id)) === null);
  library.resetLibrary();
  assert.equal(await read(id), null);
  assert.throws(() => readFileSync(join(root, 'attachments', id)), { code: 'ENOENT' });
});

test('short IDs survive collisions, copies, imports, and restarts', (t) => {
  const root = directory(t);
  let lib = openLibrary(root);
  lib.close();
  const ids = ['n1111111111', 'n1111111111', 'n2222222222'];
  lib = openLibrary(root, { generateId: () => ids.shift() });
  const original = lib.importNote(
    'default',
    'Test',
    '---\r\ncustom: "hi" # keep\r\nnote_id: old\r\n---\r\nBody  ',
  );
  const copy = lib.saveNote({ projectId: 'default', title: 'Test', markdown: original.markdown });
  assert.match(original.markdown, /note_id: n1111111111/);
  assert.match(copy.markdown, /note_id: n2222222222/);
  assert.ok(copy.markdown.includes('custom: "hi" # keep\r\n'));
  assert.ok(copy.markdown.endsWith('Body  '));
  lib.close();
  lib = openLibrary(root);
  t.after(() => lib.close());
  assert.deepEqual(lib.readNote('default', copy.id), copy);
  assert.equal(lib.resolveNote('default', 'n1111111111'), original.id);
});

test('tracks legacy identity edits between opens and recovers from missing tracking', (t) => {
  const root = directory(t);
  const desktop = openLibrary(root);
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  t.after(() => {
    db.close();
    desktop.close();
  });
  const project = desktop.createProject('Legacy');
  const note = desktop.createNote(project.id, 'Draft', 'First');
  const pending = () =>
    db
      .prepare('SELECT note_id FROM pending_identity_checks')
      .all()
      .map((row) => row.note_id);
  assert.deepEqual(pending(), []);
  const legacy = db.prepare('UPDATE notes SET markdown=? WHERE id=?');
  legacy.run('Body', note.id);
  legacy.run('New body', note.id);
  assert.deepEqual(pending(), [note.id]);
  openLibrary(root).close();
  assert.deepEqual(pending(), []);
  const repaired = desktop.readNote(project.id, note.id);
  assert.equal(withoutIdentity(repaired.markdown), 'New body');
  assert.equal(repaired.revision, note.revision + 1);

  db.prepare('UPDATE projects SET public_id=? WHERE id=?').run('p123456789abc', project.id);
  assert.deepEqual(pending(), [note.id]);
  openLibrary(root).close();
  assert.match(desktop.readNote(project.id, note.id).markdown, /project_id: p123456789abc/);

  // Simulate the schema before the first tracked open.
  db.exec('DROP TRIGGER track_note_identity_update');
  legacy.run('Older client', note.id);
  assert.deepEqual(pending(), []);
  openLibrary(root).close();
  assert.equal(withoutIdentity(desktop.readNote(project.id, note.id).markdown), 'Older client');
  assert.deepEqual(pending(), []);
});

test('indexes unversioned inserts on the next writable open only', async (t) => {
  const root = directory(t);
  const library = openLibrary(root);
  const { id } = library.createProject('Legacy');
  library.close();
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.prepare(
    `
    INSERT INTO notes (id, project_id, notebook_id, title, markdown, created_at, updated_at)
    VALUES ('legacy', ?, ?, 'Inserted', ?, 1, 1)
  `,
  ).run(id, id, '---\ntags: [legacy]\n---\nOrchard');
  db.close();
  const reader = openLibrary(root, { readOnly: true });
  assert.equal(reader.publicNoteId('legacy'), null);
  reader.close();
  const writer = openLibrary(root);
  t.after(() => writer.close());
  const note = writer.readNote(id, 'legacy');
  assert.match(writer.publicNoteId(note.id), /^n[a-f0-9]{12}$/);
  assert.equal(note.revision, 1);
  assert.deepEqual(note.tags, ['legacy']);
  assert.deepEqual(await writer.searchNoteBodies({ projectId: id, query: 'orchard' }), [
    { noteId: note.id },
  ]);
});

test('backfills mixed legacy notes once without changing timestamps, folders or revisions', (t) => {
  const root = directory(t);
  let lib = openLibrary(root);
  const { id: projectId } = lib.createProject('Legacy');
  const folder = lib.createFolder(projectId, 'Plans', null);
  const notes = [
    'Plain text',
    '---\nproject_id: 307100de-afe7-4454-b118-82372eb48100\nnote_id: 447e9972-b2f4-4fd8-ada2-468def0dcee1\ntags: [old] # keep\n---\nBody',
  ].map((markdown) => lib.importNote(projectId, 'Same', markdown));
  lib.moveNote(projectId, notes[1].id, folder.id);
  lib.close();
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.prepare('UPDATE projects SET public_id=NULL WHERE id=?').run(projectId);
  db.prepare("UPDATE notes SET public_id=NULL,markdown='Plain text' WHERE id=?").run(notes[0].id);
  db.prepare('UPDATE notes SET public_id=NULL,markdown=? WHERE id=?').run(
    '---\nproject_id: 307100de-afe7-4454-b118-82372eb48100\nnote_id: 447e9972-b2f4-4fd8-ada2-468def0dcee1\ntags: [old] # keep\n---\nBody',
    notes[1].id,
  );
  db.close();
  lib = openLibrary(root);
  const snapshot = () => notes.map((n) => lib.readNote(projectId, n.id));
  const first = snapshot();
  assert.equal(first[1].notebookId, folder.id);
  assert.deepEqual(first[1].tags, ['old']);
  assert.equal(withoutIdentity(first[0].markdown), 'Plain text');
  assert.equal(withoutIdentity(first[1].markdown), '---\ntags: [old] # keep\n---\nBody');
  lib.close();
  lib = openLibrary(root);
  t.after(() => lib.close());
  assert.deepEqual(snapshot(), first);
  for (const [i, n] of first.entries()) {
    assert.equal(n.updatedAt, notes[i].updatedAt);
    assert.equal(n.revision, notes[i].revision);
    const fields = require('yaml').parse(n.markdown.split('---')[1]);
    assert.equal(lib.resolveProject(fields.project_id), projectId);
    assert.equal(lib.resolveNote(projectId, fields.note_id), n.id);
  }
});

test('empty YAML and block identity values preserve the following fields', (t) => {
  const lib = openLibrary(directory(t));
  t.after(() => lib.close());
  for (const header of ['\n', 'note_id: |\n  old\ntags: [wow]\n', '{tags: [wow]}\n']) {
    const note = lib.importNote('default', 'Edge', '---\n' + header + '---\nBody');
    const fields = require('yaml').parse(note.markdown.split('---')[1]);
    assert.equal(lib.resolveNote('default', fields.note_id), note.id);
    if (header.includes('tags')) assert.deepEqual(note.tags, ['wow']);
    assert.ok(note.markdown.endsWith('---\nBody'));
  }
});

test('all starter guides and templates have unique, resolvable IDs across restarts', (t) => {
  const root = directory(t);
  const snapshot = (library) => {
    const notes = library.listNotes('default');
    const templates = library.listTemplates();
    assert.equal(templates.length, starterTitles.length);
    assert.equal(notes.length, require('./sample-notes.cjs').length + templates.length);
    const projectId = library.publicProjectId('default');
    assert.match(projectId, /^p[a-f0-9]{12}$/);
    assert.equal(library.resolveProject(projectId), 'default');

    const ids = new Map();
    for (const { id } of notes) {
      const { markdown } = library.readNote('default', id);
      const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
      assert.ok(header, id);
      const fields = require('yaml').parse(header[1]);
      assert.equal(fields.project_id, projectId);
      assert.match(fields.note_id, /^n[a-f0-9]{12}$/);
      assert.equal(library.resolveNote('default', fields.note_id), id);
      assert.equal(ids.has(fields.note_id), false);
      ids.set(fields.note_id, id);
    }
    return { projectId, ids };
  };

  let library = openLibrary(root);
  t.after(() => library.close());
  const first = snapshot(library);
  library.close();
  library = openLibrary(root);
  assert.deepEqual(snapshot(library), first);
  library.resetLibrary();
  const reset = snapshot(library);
  library.close();
  library = openLibrary(root);
  assert.deepEqual(snapshot(library), reset);
});

test('reports library changes made on a separate connection', (t) => {
  const root = directory(t);
  const desktop = openLibrary(root);
  const agent = openLibrary(root);
  t.after(() => {
    agent.close();
    desktop.close();
  });
  const before = desktop.libraryVersion();
  agent.createProject('External');
  assert.notEqual(desktop.libraryVersion(), before);
  const next = desktop.libraryVersion();
  agent.createNote('default', 'External note', 'Body');
  assert.notEqual(desktop.libraryVersion(), next);
});

test('copies the local draft and its owned images without affecting the source', async (t) => {
  const lib = openLibrary(directory(t));
  t.after(() => lib.close());
  const source = lib.createNote('default', 'Original', 'Body');
  const bytes = Buffer.from('image bytes');
  const image = await lib.addImage('default', source.id, bytes, 'image/png');
  const copy = await lib.copyNote(
    'default',
    source.id,
    'Copy',
    `Local draft ![image](attachment/${image})`,
  );
  const newImage = /attachment\/([a-f0-9-]+)/.exec(copy.markdown)[1];
  assert.notEqual(newImage, image);
  assert.deepEqual((await lib.readImage('default', copy.id, newImage)).bytes, bytes);
  assert.deepEqual((await lib.readImage('default', source.id, image)).bytes, bytes);
  assert.equal(await lib.readImage('default', copy.id, image), null);
  assert.equal(await lib.readImage('default', source.id, newImage), null);
  assert.match(copy.markdown, /Local draft/);
});

test('preserves invalid YAML as body text and repairs lost identities on reopening', (t) => {
  const root = directory(t);
  let lib = openLibrary(root);
  const source = lib.createNote('default', 'Original', 'Body');
  const id = lib.publicNoteId(source.id);
  const invalid = '---\nnote_id: a\nnote_id: b\n---\nBody';
  const saved = lib.saveNote({
    projectId: 'default',
    noteId: source.id,
    expectedRevision: 1,
    markdown: invalid,
  });
  assert.equal(withoutIdentity(saved.markdown), invalid);
  lib.close();
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.prepare('UPDATE notes SET markdown=? WHERE id=?').run('Old client body', source.id);
  db.close();
  lib = openLibrary(root);
  t.after(() => lib.close());
  assert.equal(lib.publicNoteId(source.id), id);
  assert.ok(lib.readNote('default', source.id).markdown.includes(`note_id: ${id}`));
  assert.equal(withoutIdentity(lib.readNote('default', source.id).markdown), 'Old client body');
});

test('rejects a future database schema before writing', (t) => {
  const root = directory(t);
  openLibrary(root).close();
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.exec('PRAGMA user_version=999');
  db.close();
  assert.throws(() => openLibrary(root), /incompatible.*schema/i);
});

test('does not silently change unrelated YAML alias values while repairing identity fields', (t) => {
  const lib = openLibrary(directory(t));
  t.after(() => lib.close());
  const note = lib.createNote(
    'default',
    'Anchor',
    '---\nproject_id: &original !!int 42\ncustom: *original # preserve\ntags: [wow]\nnote_id: old\n---\nBody',
  );
  const fields = require('yaml').parse(note.markdown.split('---')[1]);
  assert.equal(fields.custom, 42);
  assert.match(note.markdown, /# preserve/);
  assert.equal(fields.project_id, lib.publicProjectId('default'));
  assert.equal(fields.note_id, lib.publicNoteId(note.id));
  assert.deepEqual(note.tags, ['wow']);
});

test('repairs wrong front matter even when the expected public IDs appear in body text', (t) => {
  const root = directory(t);
  let lib = openLibrary(root);
  const note = lib.createNote('default', 'Original', 'Body');
  const noteId = lib.publicNoteId(note.id);
  const projectId = lib.publicProjectId('default');
  lib.close();
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.prepare('UPDATE notes SET markdown=? WHERE id=?').run(
    `---\nproject_id: wrong\nnote_id: wrong\n---\nReference ${projectId} ${noteId}`,
    note.id,
  );
  db.close();
  lib = openLibrary(root);
  t.after(() => lib.close());
  const repaired = lib.readNote('default', note.id);
  const fields = require('yaml').parse(repaired.markdown.split('---')[1]);
  assert.equal(fields.project_id, projectId);
  assert.equal(fields.note_id, noteId);
  assert.equal(repaired.revision, note.revision + 1);
  assert.equal(repaired.updatedAt, note.updatedAt);
  assert.throws(
    () =>
      lib.saveNote({
        projectId: 'default',
        noteId: note.id,
        expectedRevision: note.revision,
        markdown: 'Stale editor draft',
      }),
    /revision conflict/,
  );
  assert.match(repaired.markdown, /Reference/);
});

test('read-only public search uses local project frequencies and keeps snippets', (t) => {
  const root = directory(t);
  const library = openLibrary(root);
  const project = library.createProject('Project');
  const save = (body) => library.createNote(project.id, 'Sample', body);
  const concise = save('Word');
  const repeated = save('word word ' + 'filler '.repeat(8));
  library.createNote('default', 'Unrelated', 'noise '.repeat(1000));
  library.close();
  const reader = openLibrary(root, { readOnly: true });
  t.after(() => reader.close());
  const results = [...reader.publicNotes(project.id, 'WOR')];
  assert.deepEqual(
    results.map((n) => n.noteId),
    [reader.publicNoteId(concise.id), reader.publicNoteId(repeated.id)],
  );
  assert.equal(results[0].excerpt, 'Word');
});

test('uses FTS match context, ranks title matches first and filters Unicode tags', (t) => {
  const lib = openLibrary(directory(t));
  t.after(() => lib.close());
  const project = lib.createProject('Search');
  const body = lib.createNote(
    project.id,
    'Body',
    '---\ntags: [Über]\n---\n' + 'before '.repeat(400) + 'target words nearby',
  );
  const title = lib.createNote(project.id, 'Target words', '---\ntags: [ÜBER]\n---\nbody only');
  lib.createNote(project.id, 'No match tag', 'target words');
  const found = [...lib.publicNotes(project.id, 'target words', 'über')];
  assert.deepEqual(
    found.map(({ noteId }) => noteId),
    [lib.publicNoteId(title.id), lib.publicNoteId(body.id)],
  );
  assert.match(found[1].excerpt, /target words nearby/);
  assert.ok(found[1].excerpt.length <= 201);
  assert.deepEqual(lib.listPublicTags(project.id), ['ÜBER', 'Über']);
});

test('schema upgrades cause already-open connections to refuse reads and writes', (t) => {
  const root = directory(t);
  const lib = openLibrary(root);
  t.after(() => lib.close());
  const note = lib.createNote('default', 'Original', 'Body');
  const db = new DatabaseSync(join(root, 'notes.sqlite'));
  db.exec('PRAGMA user_version=999');
  db.close();
  assert.throws(() => lib.readNote('default', note.id), /incompatible.*schema/i);
  assert.throws(() => lib.listPublicProjects(), /incompatible.*schema/i);
  assert.throws(() => lib.createProject('Forbidden'), /incompatible.*schema/i);
  assert.throws(
    () => lib.saveEditorPreferences({ fontFamily: 'default', fontSize: 18 }),
    /incompatible.*schema/i,
  );
});

test('canonical identities are a no-op even when unrelated YAML has many aliases', () => {
  const { withIdentity } = require('./identity.cjs');
  const metadata =
    'tags: [wow]\nshared: &base {value: 1}\n' +
    Array.from({ length: 110 }, (_, index) => 'alias' + index + ': *base\n').join('');
  const header = 'project_id: p123456789abc\nnote_id: n123456789abc\n';
  const canonical = '---\n' + header + metadata + '---\nBody';
  assert.equal(withIdentity(canonical, 'p123456789abc', 'n123456789abc'), canonical);
  assert.equal(
    withIdentity('---\n' + metadata + '---\nBody', 'p123456789abc', 'n123456789abc'),
    canonical,
  );
});

test('rejects PNG duplicate headers and oversized inflated interlaced data', () => {
  const { crc32, deflateSync } = require('node:zlib');
  const { validateImage } = require('./image-validation.cjs');
  function chunk(type, data) {
    const payload = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    const crc = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(payload));
    return Buffer.concat([length, payload, crc]);
  }
  function header(width, height, interlaced = false) {
    const data = Buffer.alloc(13);
    data.writeUInt32BE(width);
    data.writeUInt32BE(height, 4);
    data[8] = 1;
    data[12] = Number(interlaced);
    return chunk('IHDR', data);
  }
  function png(headers, data) {
    return Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      ...headers,
      chunk('IDAT', deflateSync(data)),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  }
  assert.throws(
    () => validateImage(png([header(1, 1), header(2, 1)], Buffer.alloc(2))),
    /Invalid PNG/,
  );
  assert.throws(() => validateImage(png([header(1, 1, true)], Buffer.alloc(4096))), /Invalid PNG/);
  const pngWithTrailingCompressedData = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    header(1, 1),
    chunk('IDAT', Buffer.concat([deflateSync(Buffer.alloc(2)), Buffer.from('junk')])),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  assert.throws(() => validateImage(pngWithTrailingCompressedData), /Invalid PNG/);
  const ancillary = chunk('tEXt', Buffer.from('Comment\0text'));
  ancillary[ancillary.length - 1] ^= 1;
  const pngWithCorruptAncillary = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    header(1, 1),
    ancillary,
    chunk('IDAT', deflateSync(Buffer.alloc(2))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  assert.throws(() => validateImage(pngWithCorruptAncillary), /Invalid PNG/);
  assert.equal(validateImage(png([header(1, 1, true)], Buffer.alloc(2))), 'image/png');
  // A 3x3 image has 1, 1, 1, 2, and 1 rows in the nonempty Adam7 passes.
  assert.equal(validateImage(png([header(3, 3, true)], Buffer.alloc(12))), 'image/png');
});

test('copies exactly rendered local attachment destinations, including image references', async (t) => {
  const lib = openLibrary(directory(t));
  t.after(() => lib.close());
  const source = lib.createNote('default', 'Original', 'Body');
  const image = await lib.addImage('default', source.id, Buffer.from('image bytes'), 'image/png');
  const unused = await lib.addImage('default', source.id, Buffer.from('unused'), 'image/png');
  const path = 'attachment/' + image;
  const draft = [
    'Plain ' + path + ' and https://example.com/' + path,
    '![external](https://example.com/' + path + ')',
    '`![](' + path + ')`',
    '```markdown\n![](' + path + ')\n```',
    '![label ' + path + '](<' + path + '> "title ' + path + '")',
    '![escaped](attachment&#47;' + image + ')',
    '![reference][photo]',
    '[photo]: <' + path + '> "title ' + path + '"',
    '[unused]: attachment/' + unused,
    '[link][link-only]',
    '[link-only]: ' + path,
  ].join('\n\n');
  const copy = await lib.copyNote('default', source.id, 'Copy', draft);
  const copiedId = /!\[escaped\]\(attachment\/([a-f0-9-]+)\)/.exec(copy.markdown)?.[1];
  assert.ok(copiedId && copiedId !== image);
  const expected = draft
    .replace('](<' + path + '> "title', '](<attachment/' + copiedId + '> "title')
    .replace('attachment&#47;' + image, 'attachment/' + copiedId)
    .replace('[photo]: <' + path + '>', '[photo]: <attachment/' + copiedId + '>');
  assert.equal(withoutIdentity(copy.markdown), expected);
  assert.deepEqual(
    (await lib.readImage('default', copy.id, copiedId)).bytes,
    Buffer.from('image bytes'),
  );
  assert.equal(await lib.readImage('default', copy.id, unused), null);
});

test('history retains prior Markdown across restarts and stale restores cannot overwrite', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const original = library.saveNote({ projectId: 'default', title: 'History', markdown: 'one' });
  const update = {
    projectId: 'default',
    noteId: original.id,
    expectedRevision: original.revision,
    markdown: 'two',
  };
  const second = library.saveNote(update);
  library.close();
  library = openLibrary(root);
  t.after(() => library.close());
  const versions = library.noteHistory('default', original.id);
  assert.deepEqual(versions, [{ revision: original.revision, updatedAt: original.updatedAt }]);
  const markdown = library.readVersion('default', original.id, original.revision);
  assert.equal(markdown, original.markdown);
  const other = library.createProject('Other');
  assert.throws(() => library.noteHistory(other.id, original.id));
  assert.throws(() => library.readVersion(other.id, original.id, original.revision));
  assert.throws(() => library.saveNote({ ...update, markdown }), /conflict/);
  assert.equal(library.readNote('default', original.id).markdown, second.markdown);
  const restored = library.saveNote({ ...update, markdown, expectedRevision: second.revision });
  assert.equal(restored.markdown, original.markdown);
  assert.equal(library.readVersion('default', original.id, second.revision), second.markdown);
});

test('removing defaults keeps edited starters, user notes and templates across restarts', (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const starter = library.readNote('default', 'sample-welcome');
  library.saveNote({
    projectId: 'default',
    noteId: starter.id,
    expectedRevision: starter.revision,
    markdown: 'keep',
  });
  const user = library.saveNote({
    projectId: 'default',
    title: 'Mine',
    markdown: '---\ntemplate: yes\n---\nhello',
  });
  library.removeDefaults();
  library.close();
  library = openLibrary(root);
  t.after(() => library.close());
  assert.deepEqual(
    new Set(library.listNotes('default').map((n) => n.id)),
    new Set([user.id, starter.id]),
  );
  assert.deepEqual(
    library.listTemplates().map((n) => n.id),
    [user.id],
  );
});

test('export and restore include attachments and reject incomplete backups before replacing notes', async (t) => {
  const first = openLibrary(directory(t));
  const second = openLibrary(directory(t));
  t.after(() => {
    first.close();
    second.close();
  });
  const note = first.saveNote({ projectId: 'default', title: 'A', markdown: 'uniquephrase' });
  const bytes = Buffer.from('test attachment');
  const image = await first.addImage('default', note.id, bytes, 'image/png');
  const backup = await first.exportLibrary(directory(t));
  await second.restoreLibrary(backup);
  const restored = second.readNote('default', note.id);
  assert.ok(restored.revision > note.revision);
  assert.deepEqual(restored, { ...note, revision: restored.revision });
  assert.deepEqual((await second.readImage('default', note.id, image)).bytes, bytes);
  assert.deepEqual(await second.searchNoteBodies({ projectId: 'default', query: 'uniquephrase' }), [
    { noteId: note.id },
  ]);
  const fresh = second.saveNote({ projectId: 'default', title: 'B', markdown: 'other' });
  rmSync(join(backup, 'attachments', image));
  await assert.rejects(second.restoreLibrary(backup));
  assert.equal(second.readNote('default', fresh.id).title, 'B');
});

test('restores a schema v1 backup created before note history', async (t) => {
  const library = openLibrary(directory(t));
  t.after(() => library.close());
  const note = library.saveNote({ projectId: 'default', title: 'Old', markdown: 'Archived' });
  const backup = await library.exportLibrary(directory(t));
  const legacy = new DatabaseSync(join(backup, 'notes.sqlite'));
  legacy.exec('DROP TABLE note_history');
  legacy.close();
  await library.restoreLibrary(backup);
  const restored = library.readNote('default', note.id);
  assert.ok(restored.revision > note.revision);
  assert.deepEqual(restored, { ...note, revision: restored.revision });
});

test('restore checks for a concurrent commit after acquiring the write lock', async (t) => {
  const root = directory(t);
  const library = openLibrary(root);
  const writer = openLibrary(root);
  t.after(() => {
    writer.close();
    library.close();
  });
  const source = await library.exportLibrary(directory(t));
  const exec = DatabaseSync.prototype.exec;
  let committed;
  t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    if (sql === 'BEGIN IMMEDIATE' && !committed) {
      committed = true;
      committed = writer.saveNote({ projectId: 'default', title: 'Concurrent', markdown: 'keep' });
    }
    return exec.call(this, sql);
  });
  await assert.rejects(library.restoreLibrary(source), /Library changed/);
  assert.equal(library.readNote('default', committed.id).markdown, committed.markdown);
});

test('restore advances revisions across missing notes, restarts and repeated backups', async (t) => {
  const root = directory(t);
  let library = openLibrary(root);
  const client = openLibrary(root);
  t.after(() => {
    client.close();
    library.close();
  });
  const empty = await library.exportLibrary(directory(t));
  const first = library.saveNote({ projectId: 'default', title: 'Plan', markdown: 'first' });
  const ref = { projectId: 'default', noteId: first.id };
  const update = (revision, markdown) =>
    client.saveNote({ ...ref, expectedRevision: revision, markdown });
  const second = update(first.revision, 'second');
  const saved = await library.exportLibrary(directory(t));
  const stale = update(second.revision, 'third');
  await library.restoreLibrary(saved);
  const fresh = client.changedNote('default', first.id, stale.revision);
  assert.ok(fresh.revision > stale.revision);
  assert.equal(fresh.markdown, second.markdown);
  assert.equal(client.readVersion('default', first.id, first.revision), first.markdown);
  const edited = update(fresh.revision, 'edited');
  assert.equal(client.readVersion('default', first.id, fresh.revision), second.markdown);
  assert.throws(() => update(stale.revision, 'stale'), /REVISION_CONFLICT/);
  await library.restoreLibrary(empty);
  library.close();
  library = openLibrary(root);
  await library.restoreLibrary(saved);
  assert.ok(client.readNote('default', first.id).revision > edited.revision);
  for (const revision of [second.revision, stale.revision, fresh.revision, edited.revision])
    assert.throws(() => update(revision, 'stale'), /REVISION_CONFLICT/);
  library.removeDefaults();
  assert.deepEqual(
    library.listNotes('default').map((n) => n.id),
    [first.id],
  );
});

test('restore validates the source before a degraded safety export and requires consent', async (t) => {
  const root = directory(t);
  const library = openLibrary(root);
  t.after(() => library.close());
  const note = library.saveNote({ projectId: 'default', title: 'Draft', markdown: 'body' });
  const bytes = Buffer.from('test attachment');
  const lost = await library.addImage('default', note.id, bytes, 'image/png');
  const kept = await library.addImage('default', note.id, bytes, 'image/png');
  const source = await library.exportLibrary(directory(t));
  const invalid = await library.exportLibrary(directory(t));
  rmSync(join(invalid, 'attachments', lost));
  rmSync(join(root, 'attachments', lost));
  const live = library.saveNote({ projectId: 'default', title: 'Keep safe', markdown: 'new' });
  await assert.rejects(library.exportLibrary(directory(t)));
  const copies = () => readdirSync(root).filter((name) => name.startsWith('Feder-backup-'));
  await assert.rejects(library.restoreLibrary(invalid, () => assert.fail('invalid source')));
  assert.deepEqual(copies(), []);
  let warned = false;
  assert.equal(
    await library.restoreLibrary(source, async () => {
      warned = true;
      return false;
    }),
    false,
  );
  assert.ok(warned);
  assert.equal(await library.readImage('default', note.id, lost), null);
  assert.equal(library.readNote('default', live.id).title, live.title);
  const safety = join(root, copies()[0]);
  assert.deepEqual(JSON.parse(readFileSync(join(safety, 'missing-attachments.json'), 'utf8')), [
    lost,
  ]);
  assert.deepEqual(readFileSync(join(safety, 'attachments', kept)), bytes);
  const snapshot = new DatabaseSync(join(safety, 'notes.sqlite'), { readOnly: true });
  assert.equal(
    snapshot.prepare('SELECT title FROM notes WHERE id=?').get(live.id).title,
    live.title,
  );
  snapshot.close();
  const writer = openLibrary(root);
  t.after(() => writer.close());
  await assert.rejects(
    library.restoreLibrary(source, () => {
      writer.saveNote({ projectId: 'default', title: 'New during consent', markdown: 'work' });
      return true;
    }),
    /Library changed/,
  );
  assert.equal(await library.readImage('default', note.id, lost), null);
  assert.equal(await library.restoreLibrary(source, async () => true), true);
  assert.deepEqual((await library.readImage('default', note.id, lost)).bytes, bytes);
});

test('reset preserves the revision floor for both recreated and restored notes', async (t) => {
  const root = directory(t);
  const library = openLibrary(root);
  t.after(() => library.close());
  const projectId = 'default';
  const first = library.saveNote({ projectId, title: 'User', markdown: 'old' });
  const backup = await library.exportLibrary(directory(t));
  const update = (noteId, expectedRevision) =>
    library.saveNote({ projectId, noteId, expectedRevision, markdown: 'new' + expectedRevision });
  update(first.id, 1);
  update(first.id, 2);
  library.resetLibrary();
  assert.throws(() => update('sample-welcome', 1), /REVISION_CONFLICT/);
  library.removeDefaults();
  assert.equal(library.listNotes(projectId).length, 0);
  await library.restoreLibrary(backup);
  assert.ok(library.readNote(projectId, first.id).revision > 3);
  assert.throws(() => update(first.id, 2), /REVISION_CONFLICT/);
});

test('public ID resolution and use share a snapshot while another connection replaces default', async (t) => {
  const root = directory(t);
  const desktop = openLibrary(root);
  const client = openLibrary(root);
  const reader = openLibrary(root, { readOnly: true });
  const other = openLibrary(directory(t));
  const writer = new DatabaseSync(join(root, 'notes.sqlite'));
  t.after(() => {
    writer.close();
    other.close();
    reader.close();
    client.close();
    desktop.close();
  });
  const original = desktop.publicProjectId('default');
  const replacement = other.publicProjectId('default');
  assert.notEqual(original, replacement);
  other.createNote('default', 'Private', 'Private');
  const snapshot = await other.exportLibrary(directory(t));
  // Attempt a competing identity change between public resolution and use.
  writer.exec('PRAGMA busy_timeout = 0');
  const replace = writer.prepare("UPDATE projects SET public_id=? WHERE id='default'");
  for (const connection of [reader, client]) {
    connection.transaction(() => {
      const id = connection.resolveProject(original);
      assert.throws(() => replace.run(replacement), /locked|busy/);
      if (connection === client) connection.createNote(id, 'Allowed', 'Allowed');
      assert.ok([...connection.publicNotes(id)].every((note) => note.projectId === original));
    }, connection === client);
  }
  assert.equal(await desktop.restoreLibrary(snapshot), true);
  assert.throws(
    () => reader.transaction(() => [...reader.publicNotes(reader.resolveProject(original))], false),
    /Project not found/,
  );
  assert.throws(
    () =>
      client.transaction(() =>
        client.createNote(client.resolveProject(original), 'Forbidden', 'Forbidden'),
      ),
    /Project not found/,
  );
  assert.equal(
    desktop.listNotes('default').some((note) => note.title === 'Forbidden'),
    false,
  );
});

test('an attachment must still belong to the authorized project and note when committed', async (t) => {
  const root = directory(t);
  const desktop = openLibrary(root);
  const replacement = openLibrary(directory(t));
  t.after(() => {
    desktop.close();
    replacement.close();
  });
  const id = 'sample-welcome';
  const ref = { projectId: desktop.publicProjectId('default'), noteId: desktop.publicNoteId(id) };
  await desktop.restoreLibrary(await replacement.exportLibrary(directory(t)));
  const current = desktop.readNote('default', id);
  await assert.rejects(
    desktop.appendImage(
      'default',
      id,
      current.revision,
      Buffer.from('test'),
      'image/png',
      'test',
      ref,
    ),
    /Project not found/,
  );
  assert.deepEqual(desktop.readNote('default', id), current);
  assert.deepEqual(readdirSync(join(root, 'attachments')), []);
});

test('saving after deleting a duplicate header reuses the remaining front matter', () => {
  const { withIdentity } = require('./identity.cjs');
  const save = (text) => withIdentity(text, 'p123456789abc', 'n123456789abc');
  for (const eol of ['\n', '\r\n']) {
    const ids = ['project_id: p123456789abc', 'note_id: n123456789abc'];
    const header = ['---', ...ids, '---', ''].join(eol);
    const note = ['---', ...ids, 'tags: postgres', '---', '', 'Body'].join(eol);
    assert.equal(save(eol + note), note);
    assert.equal(save(header + eol + note), note);
    assert.equal(save(' ' + eol + note.replace(ids.join(eol) + eol, '')), note);
    assert.equal(save(note), note);
    const body = eol + '---' + eol + 'ordinary text' + eol + '---';
    assert.equal(save(body), header + body);
    assert.equal(
      save(header + eol + note.replace('n123456789abc', 'n000000000000')),
      header + eol + note.replace('n123456789abc', 'n000000000000'),
    );
  }
});
