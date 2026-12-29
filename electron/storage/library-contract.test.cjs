const assert = require('node:assert/strict');
const { test } = require('node:test');

module.exports = function libraryContract(createLibrary) {
  test('opens Feder links only in the owning project', async (t) => {
    const library = await createLibrary(t);
    const { id: projectId } = await library.createProject('Linked');
    const note = await library.saveNote({ projectId, title: 'Target', markdown: 'Body' });
    const project = /project_id: (p[a-f0-9]{12})/.exec(note.markdown)[1];
    const id = /note_id: (n[a-f0-9]{12})/.exec(note.markdown)[1];
    assert.equal((await library.openNote(project, id)).id, note.id);
    await assert.rejects(async () => library.openNote('p000000000000', id));
    if (library.restricted) await assert.rejects(library.restricted.openNote(project, id));
  });

  test('keeps one header and exposes template labels in both lists', async (t) => {
    const library = await createLibrary(t);
    const projectId = 'default';
    const note = await library.saveNote({
      projectId,
      title: 'Label',
      markdown: '\n---\ntemplate: yes\nshow_template_in_explorer: plan\n---\nBody',
    });
    assert.equal(note.markdown.split('---').length, 3);
    const header = note.markdown.split('template: yes')[0] + '---\n';
    const updated = await library.saveNote({
      projectId,
      noteId: note.id,
      expectedRevision: note.revision,
      markdown: header + '\n' + note.markdown,
    });
    assert.equal(updated.markdown, note.markdown);
    for (const rows of [
      (await library.getExplorer(projectId)).notes,
      await library.listTemplates(),
    ])
      assert.equal(rows.find((row) => row.id === note.id).templateType, 'plan');
  });

  test('archives, restores and permanently deletes only archived notes in the owning project', async (t) => {
    const library = await createLibrary(t);
    const { id: projectId } = await library.createProject('Archive lifecycle');
    const other = await library.createProject('Other archive');
    const folder = await library.createFolder(projectId, 'Original', null);
    const note = await library.saveNote({
      projectId,
      title: 'Archive me',
      markdown: 'quartz archive',
    });
    await library.moveNote(projectId, note.id, folder.id);
    const changed = await library.saveNote({
      projectId,
      noteId: note.id,
      expectedRevision: note.revision,
      markdown: 'quartz preserved',
    });
    const bytes = require('pngjs').PNG.sync.write({
      width: 1,
      height: 1,
      data: Buffer.from([1, 2, 3, 255]),
    });
    const imageId = await library.addImage(projectId, note.id, bytes, 'image/png');
    const change = (action, revision = changed.revision, project = projectId) =>
      library.changeNoteArchive(project, note.id, revision, action);
    await assert.rejects(async () => change('delete'));
    await assert.rejects(async () => change('archive', changed.revision, other.id));
    const version = await library.libraryVersion();
    assert.equal(await change('archive'), true);
    assert.notEqual(await library.libraryVersion(), version);
    let summary = (await library.getExplorer(projectId)).notes.find((n) => n.id === note.id);
    assert.equal(summary.archived, true);
    assert.equal(summary.notebookId, folder.id);
    assert.deepEqual((await library.readImage(projectId, note.id, imageId)).bytes, bytes);
    assert.equal((await library.noteHistory(projectId, note.id)).length, 1);
    assert.deepEqual(await library.searchNoteBodies({ projectId, query: 'quartz' }), []);
    await assert.rejects(async () => change('delete'));
    assert.equal(await change('restore', summary.revision), true);
    summary = (await library.getExplorer(projectId)).notes.find((n) => n.id === note.id);
    assert.ok(!summary.archived);
    assert.equal(summary.notebookId, folder.id);
    assert.deepEqual(await library.searchNoteBodies({ projectId, query: 'quartz' }), [
      { noteId: note.id },
    ]);
    assert.equal(await change('archive', summary.revision), true);
    summary = (await library.getExplorer(projectId)).notes.find((n) => n.id === note.id);
    assert.equal(await change('delete', summary.revision), true);
    assert.equal(
      (await library.getExplorer(projectId)).notes.some((n) => n.id === note.id),
      false,
    );
    await assert.rejects(async () => library.openNote(projectId, note.id));
  });

  test('searches saved body prefixes across Unicode and punctuation within one project', async (t) => {
    const library = await createLibrary(t);
    const { id: projectId } = await library.createProject('Work');
    const other = await library.createProject('Other');
    const search = (query) => library.searchNoteBodies({ projectId, query });
    const note = await library.saveNote({
      projectId,
      title: 'Onlytitle',
      markdown: '\uFEFF---\r\ntags: [Hidden]\r\n---\r\nCafé meeting 東京',
    });
    await library.saveNote({
      projectId: other.id,
      title: 'Private',
      markdown: 'Café meeting 東京',
    });
    assert.deepEqual(await search('MEET-"Cafe\u0301" 東'), [{ noteId: note.id }]);
    for (const query of ['mtng', 'meet missing', 'Onlytitle', 'Hidden', '*"()', ''])
      assert.deepEqual(await search(query), []);
    const update = {
      projectId,
      noteId: note.id,
      expectedRevision: note.revision,
      markdown: 'replaced',
    };
    await library.saveNote(update);
    await assert.rejects(async () => library.saveNote({ ...update, markdown: 'stale' }));
    assert.deepEqual(await search('meet'), []);
    assert.deepEqual(await search('repl'), [{ noteId: note.id }]);
  });

  test('ranks repeated and concise body hits ahead of sparse matches', async (t) => {
    const library = await createLibrary(t);
    const { id: projectId } = await library.createProject('Rank');
    const save = (markdown) => library.saveNote({ projectId, title: 'Sample', markdown });
    const sparse = await save('quartz meadow ' + 'noise '.repeat(80));
    const concise = await save('quartz meadow');
    const frequent = await save('quartz meadow '.repeat(5));
    await save('quartz only');
    const results = await library.searchNoteBodies({ projectId, query: 'quar mea' });
    assert.deepEqual(
      results.map((hit) => hit.noteId),
      [frequent.id, concise.id, sparse.id],
    );
  });

  test('ranking is independent of note lengths in another project', async (t) => {
    const library = await createLibrary(t);
    const { id: projectId } = await library.createProject('Rank');
    const save = (markdown) => library.saveNote({ projectId, title: 'Sample', markdown });
    const concise = await save('word');
    const repeated = await save('word word ' + 'filler '.repeat(8));
    const search = () => library.searchNoteBodies({ projectId, query: 'word' });
    const expected = [{ noteId: concise.id }, { noteId: repeated.id }];
    const version = await library.libraryVersion();
    assert.deepEqual(await search(), expected);
    assert.equal(await library.libraryVersion(), version);
    const other = await library.createProject('Other');
    await library.saveNote({
      projectId: other.id,
      title: 'Other',
      markdown: 'noise '.repeat(1000),
    });
    assert.deepEqual(await search(), expected);
    // The same length change inside the selected project does affect BM25.
    await save('noise '.repeat(1000));
    assert.deepEqual(await search(), [...expected].reverse());
  });

  test('copies only owned images and shares repeated destinations within the copy', async (t) => {
    const library = await createLibrary(t);
    const { id: projectId } = await library.createProject('Images');
    const save = (title) => library.saveNote({ projectId, title, markdown: 'Body' });
    const source = await save('Source');
    const other = await save('Other');
    const bytes = require('pngjs').PNG.sync.write({
      width: 1,
      height: 1,
      data: Buffer.from([1, 2, 3, 255]),
    });
    const owned = await library.addImage(projectId, source.id, bytes, 'image/png');
    const foreign = await library.addImage(projectId, other.id, bytes, 'image/png');
    const missing = '00000000-0000-4000-9000-000000000000';
    const ids = [owned, missing, foreign, owned];
    const markdown = ids.map((id) => '![pixel](attachment/' + id + ')').join('\n');
    const copy = await library.copyNote(projectId, source.id, 'Copy', markdown);
    const references = [...copy.markdown.matchAll(/attachment\/([a-f0-9-]+)/g)].map((m) => m[1]);
    assert.notEqual(references[0], owned);
    assert.deepEqual(references, [references[0], missing, foreign, references[0]]);
    assert.deepEqual((await library.readImage(projectId, copy.id, references[0])).bytes, bytes);
    assert.equal(await library.readImage(projectId, copy.id, foreign), null);
    assert.equal(await library.readImage(projectId, copy.id, missing), null);
  });

  test('enforces unique normalized sibling names at root and under each parent', async (t) => {
    const library = await createLibrary(t);
    const { id: projectId } = await library.createProject('Folders');
    const create = async (name, parent = null) => library.createFolder(projectId, name, parent);
    const attempts = await Promise.allSettled([create('Work'), create(' work ')]);
    const successes = attempts.filter((result) => result.status === 'fulfilled');
    assert.equal(successes.length, 1);
    const parent = successes[0].value;
    await create('Café', parent.id);
    await assert.rejects(create('Cafe\u0301', parent.id));
    await assert.rejects(create('CAFÉ', parent.id));
    await create('Café', (await create('Elsewhere')).id);
    await library.createFolder('default', 'Work', null);
  });
};
