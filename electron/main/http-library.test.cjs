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
