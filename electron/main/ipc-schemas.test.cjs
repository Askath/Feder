const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openLibrary } = require('../storage/notes.cjs');
const { requests, responses } = require('./ipc-schemas');

test('every invoke channel rejects extra arguments and invalid results', () => {
  assert.deepEqual(Object.keys(requests).sort(), Object.keys(responses).sort());
  for (const [channel, schema] of Object.entries(requests)) {
    assert.equal(schema.safeParse(Array(8).fill('extra')).success, false, channel);
    assert.equal(responses[channel].safeParse(42).success, false, channel);
  }
});

test('save-note distinguishes creates, content updates and renames', () => {
  const create = { projectId: 'default', title: 'Draft', markdown: '' };
  const update = { projectId: 'default', noteId: 'a', expectedRevision: 1 };
  const schema = requests['save-note'];
  for (const request of [create, { ...update, title: 'New' }, { ...update, markdown: '' }]) {
    assert.deepEqual(schema.parse([request]), [request]);
  }
  for (const request of [
    update,
    { ...create, expectedRevision: 1 },
    { ...create, noteId: 'a' },
    { ...update, ...create },
    { ...update, markdown: '', expectedRevision: 1.5 },
    { ...update, title: 'New', admin: true },
  ]) {
    assert.equal(schema.safeParse([request]).success, false);
  }
});

test('wire results match SQLite projects, notes, folders, templates and search', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'feder-ipc-'));
  const library = openLibrary(directory);
  t.after(() => {
    library.close();
    rmSync(directory, { force: true, recursive: true });
  });
  responses['get-projects'].parse(library.getProjects());
  responses['get-editor-preferences'].parse(library.getEditorPreferences());
  const project = responses['create-project'].parse(library.createProject('Work'));
  const projectId = project.id;
  responses['open-project'].parse(library.openProject(projectId));
  const note = responses['save-note'].parse(
    library.saveNote({ projectId, title: 'Report', markdown: '---\ntemplate: yes\n---\nSummary' }),
  );
  const folder = responses['create-folder'].parse(library.createFolder(projectId, 'Drafts', null));
  responses['move-note'].parse(library.moveNote(projectId, note.id, folder.id));
  responses['open-note'].parse(library.openNote(projectId, note.id));
  responses['get-explorer'].parse(library.getExplorer(projectId));
  responses['list-templates'].parse(library.listTemplates());
  responses['read-template'].parse(library.readTemplate(note.id));
  responses['library-version'].parse(library.libraryVersion());
  const matches = responses['search-note-bodies'].parse(
    await library.searchNoteBodies({ projectId, query: 'summary' }),
  );
  assert.deepEqual(matches, [{ noteId: note.id }]);
  assert.equal(responses['open-note'].safeParse({ ...note, tags: [1] }).success, false);
});

test('AI payloads support streaming and reject mixed request modes and leaked credentials', () => {
  const settings = {
    provider: 'off',
    enabled: false,
    engine: 'off',
    scope: 'note',
    apple: false,
    languages: [['de_DE', 'German']],
    keyProvider: undefined,
  };
  requests['ai-settings'].parse([{ ...settings, key: '' }]);
  responses['ai-provider'].parse(settings);
  assert.equal(responses['ai-provider'].safeParse({ ...settings, key: 'secret' }).success, false);
  const streamId = crypto.randomUUID();
  const ask = {
    mode: 'ask',
    projectId: 'default',
    prompt: '?',
    history: [{ question: 'Q', answer: 'A' }],
    streamId,
  };
  requests['ai-run'].parse([ask]);
  requests['ai-run'].parse([{ mode: 'write', prompt: 'Change', text: '' }]);
  assert.equal(requests['ai-run'].safeParse([{ ...ask, text: 'mixed' }]).success, false);
  requests['ai-complete'].parse([
    { engine: 'api', scope: 'note', prefix: 'a', suffix: '', streamId },
  ]);
  responses['ai-run'].parse({ error: 'Disabled' });
  responses['ai-complete'].parse('');
});

test('cancellation, optional imports, settings and byte arrays retain their wire types', () => {
  requests['finish-import'].parse([undefined]);
  requests['save-editor-preferences'].parse([{ fontFamily: 'local:Example', fontSize: 14 }]);
  assert.equal(requests['set-move-note-enabled'].safeParse(['false']).success, false);
  for (const channel of [
    'place-image',
    'read-image',
    'take-project-menu',
    'changed-note',
    'peek-import',
    'finish-import',
  ]) {
    assert.equal(responses[channel].parse(null), null);
  }
  responses['take-project-menu'].parse('new');
  assert.equal(responses['take-project-menu'].safeParse('other').success, false);
  for (const bytes of [Buffer.from([1]), new Uint8Array([1])]) {
    assert.equal(responses['read-image'].parse({ bytes, mime: 'image/png' }).bytes, bytes);
  }
  assert.equal(responses['read-image'].safeParse({ bytes: [1], mime: 'image/png' }).success, false);
});

test('limits CSS by encoded bytes and rejects oversized identifiers', () => {
  for (const size of [99999, 100000, 100001]) {
    const css = 'ü' + 'x'.repeat(size - 2);
    assert.equal(requests['export-user-css'].safeParse([css]).success, size <= 100000);
  }
  assert.equal(requests['get-explorer'].safeParse(['x'.repeat(1025)]).success, false);
});
