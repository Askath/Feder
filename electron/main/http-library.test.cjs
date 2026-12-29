const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { httpLibrary } = require('./http-library.cjs');

const url = 'https://cloud.example.org';
const projects = [
  { id: 'p1', name: 'A' },
  { id: 'p2', name: 'B' },
];
test('navigation belongs to a profile and checks current project grants on reload', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'feder-navigation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let visible = projects;
  t.mock.method(global, 'fetch', async (_, init) => {
    const { method, args } = JSON.parse(init.body);
    const result =
      method === 'getProjects'
        ? { projects: visible, lastProjectId: 'p1', lastNoteId: null }
        : method === 'openNote'
          ? { projectId: args[0], id: args[1] }
          : { notes: [] };
    return Response.json({ result });
  });
  const a = httpLibrary(url, 'a', root),
    b = httpLibrary(url, 'b');
  await a.openProject('p2');
  await a.openNote('p2', 'n2');
  await b.openProject('p1');
  assert.equal((await a.getProjects()).lastProjectId, 'p2');
  assert.equal((await b.getProjects()).lastProjectId, 'p1');
  assert.equal((await httpLibrary(url, 'a', root).getProjects()).lastNoteId, 'n2');
  assert.equal(
    (await httpLibrary('https://elsewhere.example.org', 'a', root).getProjects()).lastNoteId,
    null,
  );
  visible = projects.slice(0, 1);
  assert.equal((await a.getProjects()).lastNoteId, null);
  assert.equal((await a.getProjects()).lastProjectId, 'p1');
});

test('a cloud AI request uses one cancellable excerpt batch for the active project', async (t) => {
  const { messagesFor } = require('./ai');
  const controller = new AbortController();
  let batches = 0;
  t.mock.method(global, 'fetch', async (_, init) => {
    const { method, args } = JSON.parse(init.body);
    if (method === 'getProjects')
      return Response.json({ result: { projects, lastProjectId: 'p1', lastNoteId: null } });
    assert.equal(method, 'projectExcerpts');
    assert.equal(args[0], 'p1');
    assert.deepEqual(args[1], ['find', 'notes']);
    batches++;
    controller.abort();
    init.signal.throwIfAborted();
  });
  const a = httpLibrary(url, 'a');
  await a.getProjects();
  await assert.rejects(
    messagesFor(
      a,
      { mode: 'ask', projectId: 'p1', prompt: 'Find notes' },
      false,
      'auto',
      controller.signal,
    ),
    { name: 'AbortError' },
  );
  assert.equal(batches, 1);
  await assert.rejects(
    messagesFor(a, { mode: 'ask', projectId: 'p2', prompt: 'Find notes' }),
    /Project changed/,
  );
});

test('late saves, opens and catalog reads cannot undo a newer selection', async (t) => {
  const held = Promise.withResolvers();
  let block = false;
  t.mock.method(global, 'fetch', async (_, init) => {
    const { method, args } = JSON.parse(init.body);
    const stale = block;
    if (stale) await held.promise;
    if (method === 'getProjects')
      return Response.json({
        result: { projects: stale ? projects.slice(0, 1) : projects, lastProjectId: 'p1' },
      });
    const result =
      method === 'saveNote'
        ? { ...args[0], id: 'new', notebookId: 'p1', revision: 1, updatedAt: 1, tags: [] }
        : { projectId: args[0], id: args[1] };
    return Response.json({ result });
  });
  const a = httpLibrary(url, 'a');
  await a.openNote('p1', 'first');
  block = true;
  const late = [
    a.openNote('p1', 'old'),
    a.getProjects(),
    a.saveNote({ projectId: 'p1', title: 'Saved', markdown: 'body' }),
  ];
  block = false;
  await a.openNote('p2', 'second');
  held.resolve();
  await Promise.all(late);
  await a.saveNote({ projectId: 'p1', noteId: 'old', expectedRevision: 1, markdown: 'edited' });
  assert.equal((await a.getProjects()).lastProjectId, 'p2');
  assert.equal((await a.getProjects()).lastNoteId, 'second');
  await a.openProject('p1');
  assert.equal((await a.getProjects()).lastNoteId, 'first');
});

test('Apple ranks Cloud summaries locally without sending chat, history, draft or selected note IDs', async (t) => {
  const { messagesFor, suggest } = require('./ai');
  const wire = [];
  t.mock.method(global, 'fetch', async (_, init) => {
    const request = JSON.parse(init.body);
    wire.push(request);
    return Response.json({
      result:
        request.method === 'getProjects'
          ? { projects, lastProjectId: 'p1', lastNoteId: null }
          : {
              notes: [
                { id: 'n1', projectId: 'p1', title: 'Unrelated', excerpt: 'Other text' },
                { id: 'current', projectId: 'p1', title: 'Meadow', excerpt: 'Exclude this note' },
                { id: 'n2', projectId: 'p1', title: 'Calendar', excerpt: 'Meadow opens on Friday' },
              ],
            },
    });
  });
  const library = httpLibrary(url, 'token');
  await library.getProjects();
  wire.length = 0;
  const chat = await messagesFor(
    library,
    {
      mode: 'ask',
      projectId: 'p1',
      prompt: 'Private meadow question',
      history: [{ question: 'Confidential history', answer: 'Hidden reply' }],
    },
    true,
  );
  const request = { method: 'getExplorer', args: ['p1'] };
  assert.deepEqual(wire, [request]);
  const context = JSON.parse(chat.at(-1).content);
  assert.equal(context.notes[0].title, 'Meadow');
  assert.equal(context.notes[1].text, 'Meadow opens on Friday');
  const draft = { projectId: 'p1', noteId: 'current', prefix: 'Unsaved meadow ', suffix: 'secret' };
  const settings = { engine: 'apple', scope: 'project' };
  const apple = async (messages) => {
    const prompt = messages.at(-1).content;
    assert.match(prompt, /Meadow opens on Friday/);
    assert.doesNotMatch(prompt, /Exclude this note|Unrelated/);
    assert.match(prompt, /Unsaved meadow/);
    return 'walk';
  };
  await suggest(library, draft, settings, apple, assert.fail);
  assert.deepEqual(wire, [request, request]);
  await suggest(library, draft, { ...settings, scope: 'note' }, async () => 'walk', assert.fail);
  await messagesFor(library, { mode: 'write', prompt: 'Improve', text: 'selection' }, true);
  assert.equal(wire.length, 2);
});

test('aborting Apple Cloud retrieval cancels the catalog read before generation', async (t) => {
  const { suggest } = require('./ai');
  const controller = new AbortController();
  t.mock.method(global, 'fetch', async (_, init) => {
    const { method } = JSON.parse(init.body);
    if (method === 'getProjects')
      return Response.json({ result: { projects, lastProjectId: 'p1', lastNoteId: null } });
    assert.equal(method, 'getExplorer');
    controller.abort();
    init.signal.throwIfAborted();
    assert.fail('Missing cancellation signal');
  });
  const library = httpLibrary(url, 'token');
  await library.getProjects();
  await assert.rejects(
    suggest(
      library,
      { projectId: 'p1', prefix: 'Unsaved words', suffix: '' },
      { engine: 'apple', scope: 'project' },
      assert.fail,
      assert.fail,
      undefined,
      controller.signal,
    ),
    { name: 'AbortError' },
  );
});

test('invalid success payloads keep the pending creation ID until a valid reply arrives', async (t) => {
  const { randomUUID } = require('node:crypto');
  const folder = { id: randomUUID(), name: 'Work', parentId: null };
  const note = {
    id: randomUUID(),
    title: 'Draft',
    markdown: 'text',
    projectId: 'p1',
    notebookId: 'p1',
    revision: 1,
    updatedAt: 1,
    tags: [],
  };
  const client = httpLibrary(url, 'token');
  const draft = { projectId: 'p1', title: 'Draft', markdown: 'text' };
  const calls = [
    [() => client.createProject('Work'), { id: 'only-id' }, { id: randomUUID(), name: 'Work' }],
    [() => client.createFolder('p1', 'Work', null), {}, folder],
    [() => client.saveNote(draft), { id: randomUUID() }, note],
    [() => client.copyNote('p1', 'source', 'Draft', 'text'), { ...note, projectId: 'wrong' }, note],
    [() => client.importNote('p1', 'Draft', 'text'), null, note],
    [() => client.addImage('p1', 'source', Buffer.from('bytes'), 'image/png'), '', randomUUID()],
  ];
  for (const [create, malformed, expected] of calls) {
    const ids = [];
    const mock = t.mock.method(global, 'fetch', async (_, init) => {
      ids.push(JSON.parse(init.body).operationId);
      return Response.json({ result: ids.length === 1 ? malformed : expected });
    });
    try {
      await assert.rejects(create());
      assert.deepEqual(await create(), expected);
      assert.equal(ids[0], ids[1]);
      assert.ok(ids[1]);
      await create();
      assert.notEqual(ids[1], ids[2]);
    } finally {
      mock.mock.restore();
    }
  }
});

test('reset checks a lost response without submitting twice and blocks unresolved creates', async (t) => {
  const calls = [];
  t.mock.method(global, 'fetch', async (_, init) => {
    const { method } = JSON.parse(init.body);
    calls.push(method);
    if (method === 'previewReset')
      return Response.json({ result: { id: 'ticket', projects: 2, notes: 9 } });
    if (method === 'resetStatus') return Response.json({ result: true });
    throw Error('lost');
  });
  const api = httpLibrary(url, 'owner');
  assert.equal(await api.resetLibrary('DELETE LIBRARY'), false);
  await api.previewReset();
  assert.equal(await api.resetLibrary('DELETE LIBRARY'), true);
  assert.equal(await api.resetLibrary('DELETE LIBRARY'), false);
  assert.deepEqual(calls, ['previewReset', 'resetLibrary', 'resetStatus']);
  await assert.rejects(api.createProject('uncertain'));
  assert.equal(await api.previewReset(), 'pending');
});
