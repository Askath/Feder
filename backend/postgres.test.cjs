const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { Pool } = require('pg');
const { createBackend } = require('./server.cjs');
const { httpLibrary } = require('../electron/main/http-library.cjs');
const { openLibrary } = require('../electron/storage/notes.cjs');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const libraryContract = require('../electron/storage/library-contract.test.cjs');

async function setup(t, source) {
  if (!process.env.TEST_DATABASE_URL) throw Error('Provide a disposable TEST_DATABASE_URL');
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    options: '-c search_path=' + schema,
  });
  await pool.query('CREATE SCHEMA ' + schema);
  const token = randomUUID();
  const scoped = randomUUID();
  const server = await createBackend(pool, token, source, { [scoped]: ['default'] });
  t.after(async () => {
    server.close();
    await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    await pool.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  await assert.rejects(httpLibrary(url, randomUUID()).getProjects());
  return { ...httpLibrary(url, token), restricted: httpLibrary(url, scoped) };
}
libraryContract(setup);
test('migrates SQLite IDs, folders, revisions, Markdown and tags and rejects races', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'feder-pg-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = openLibrary(root);
  const folder = source.createFolder('default', 'Work', null);
  const note = source.saveNote({
    projectId: 'default',
    title: 'Résumé',
    markdown: '---\ntags: [Bench]\n---\nPlan',
  });
  source.moveNote('default', note.id, folder.id);
  const image = require('pngjs').PNG.sync.write({
    width: 1,
    height: 1,
    data: Buffer.from([1, 2, 3, 255]),
  });
  const imageId = await source.addImage('default', note.id, image, 'image/png');
  const original = source.readNote('default', note.id);
  const template = source.listTemplates()[0];
  const body = source.readTemplate(template.id);
  source.close();
  const remote = await setup(t, root);
  assert.equal(await remote.readTemplate(template.id), body);
  assert.deepEqual(await remote.openNote('default', note.id), original);
  assert.deepEqual((await remote.getExplorer('default')).folders, [{ ...folder }]);
  assert.deepEqual((await remote.readImage('default', note.id, imageId)).bytes, image);
  const copied = await remote.copyNote(
    'default',
    note.id,
    'Copy',
    '![pixel](attachment/' + imageId + ')',
  );
  const copyId = copied.markdown.match(/attachment\/([a-f0-9-]+)/)[1];
  assert.notEqual(copyId, imageId);
  assert.deepEqual((await remote.readImage('default', copied.id, copyId)).bytes, image);
  assert.equal((await remote.listTemplates()).length, 4);
  const other = await remote.createProject('Other');
  const imported = await remote.importNote('default', 'Trip', 'Café');
  assert.ok(
    (await remote.searchNoteBodies({ projectId: 'default', query: 'cafe' })).some(
      (row) => row.noteId === imported.id,
    ),
  );
  const projects = await remote.getProjects();
  assert.equal(projects.lastProjectId, 'default');
  assert.equal(projects.lastNoteId, imported.id);
  await assert.rejects(remote.restricted.importNote(other.id, 'Denied', 'No'));
  await assert.rejects(remote.openNote(other.id, note.id));
  await assert.rejects(remote.restricted.getExplorer(other.id));
  await assert.rejects(remote.restricted.createProject('Denied'));
  assert.equal((await remote.restricted.getProjects()).projects.length, 1);
  const request = {
    projectId: 'default',
    noteId: note.id,
    expectedRevision: original.revision,
    markdown: 'new',
  };
  const results = await Promise.allSettled([remote.saveNote(request), remote.saveNote(request)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await remote.readVersion('default', note.id, note.revision), note.markdown);
});

test('compares saved body search on the shared workload', async (t) => {
  const { workload, queriesFor } = await import('../scripts/search-workload.mjs');
  const root = mkdtempSync(join(tmpdir(), 'feder-pg-bench-'));
  const local = openLibrary(root);
  t.after(() => {
    local.close();
    rmSync(root, { recursive: true, force: true });
  });
  const { id: projectId } = local.createProject('Bench');
  const count = Number(process.env.BENCH_NOTES ?? 100);
  for (const note of workload(count)) local.saveNote({ projectId, ...note });
  const remote = await setup(t, root);
  for (const { query, count: expected, bodyCount = expected } of queriesFor(count)) {
    const text = query.replace('#Bench ', '');
    for (const [name, library] of [
      ['sqlite', local],
      ['postgres-http', remote],
    ]) {
      const times = [];
      for (let run = 0; run < 11; run++) {
        const start = performance.now();
        const hits = await library.searchNoteBodies({ projectId, query: text });
        times.push(performance.now() - start);
        assert.equal(hits.length, bodyCount);
      }
      times.sort((a, b) => a - b);
      t.diagnostic(
        `${name} ${text}: median ${times[5].toFixed(2)} ms, p95 ${times[10].toFixed(2)} ms`,
      );
    }
  }
});
