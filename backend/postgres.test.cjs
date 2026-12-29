const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const database = require('./test-database.cjs');
const { createBackend } = require('./server.cjs');
const { httpLibrary } = require('../electron/main/http-library.cjs');
const { openLibrary } = require('../electron/storage/notes.cjs');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { perform } = require('./storage.cjs');
const transaction = require('./transaction.cjs');
const { upgrade } = require('./migrations.cjs');
const { importSnapshot } = require('./import.cjs');
const libraryContract = require('../electron/storage/library-contract.test.cjs');

async function setup(t, source) {
  const pool = await database(t);
  const token = randomUUID();
  const scoped = randomUUID();
  if (source) {
    await transaction(pool, upgrade);
    await importSnapshot(pool, source);
  }
  const server = await createBackend(pool, token, { [scoped]: ['default'] });
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  await assert.rejects(httpLibrary(url, randomUUID()).getProjects());
  return { ...httpLibrary(url, token), restricted: httpLibrary(url, scoped), pool, url, scoped };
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
  assert.equal((await remote.listTemplates())[0].templateType, 'bug_fix');
  assert.equal(
    (await remote.getExplorer('default')).notes.find((n) => n.id === template.id).templateType,
    'bug_fix',
  );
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
  await remote.openProject(other.id);
  // Use the wire operation directly to bypass navigation cached by a desktop client.
  const projects = await perform(remote.pool, 'getProjects', [], null);
  assert.equal(projects.lastProjectId, 'default');
  assert.equal(projects.lastNoteId, null);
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

test('migrates mixed-size notes and replaces all search chunks on an edit', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'feder-pg-large-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const local = openLibrary(root);
  const { id: projectId } = local.createProject('Large');
  const body = Array.from({ length: 150000 }, (_, i) => 'token' + i).join(' ');
  const create = (markdown) => local.saveNote({ projectId, title: 'Report', markdown });
  const large = create('---\ntags: [MetadataOnly]\n---\nquartz ' + body + ' meadow');
  const small = create('quartz meadow');
  const query = { projectId, query: 'quar mea' };
  const expected = await local.searchNoteBodies(query);
  assert.deepEqual(expected, [{ noteId: small.id }, { noteId: large.id }]);
  local.close();
  const remote = await setup(t, root);
  assert.equal((await remote.openNote(projectId, large.id)).markdown, large.markdown);
  assert.deepEqual(await remote.searchNoteBodies(query), expected);
  assert.deepEqual(await remote.searchNoteBodies({ projectId, query: 'MetadataOnly' }), []);
  const saved = await remote.saveNote({
    projectId,
    noteId: large.id,
    expectedRevision: large.revision,
    markdown: 'cobalt ' + body + ' sunset',
  });
  assert.deepEqual(await remote.searchNoteBodies(query), [{ noteId: small.id }]);
  assert.deepEqual(await remote.searchNoteBodies({ projectId, query: 'sunset cobalt cobalt' }), [
    { noteId: saved.id },
  ]);
  assert.equal(await remote.readVersion(projectId, large.id, large.revision), large.markdown);
});

test('isolates polling and writes between unrelated projects', async (t) => {
  const remote = await setup(t);
  const scoped = await remote.restricted.libraryVersion();
  const before = await remote.libraryVersion();
  const project = await remote.createProject('Isolated');
  assert.notEqual(await remote.libraryVersion(), before);
  await remote.saveNote({ projectId: project.id, title: 'Draft', markdown: 'Body' });
  assert.equal(await remote.restricted.libraryVersion(), scoped);
  await remote.restricted.createFolder('default', 'Work', null);
  assert.notEqual(await remote.restricted.libraryVersion(), scoped);
  const first = await remote.pool.connect();
  const second = await remote.pool.connect();
  try {
    await first.query('BEGIN');
    await second.query("BEGIN; SET LOCAL lock_timeout='500ms'");
    await perform(first, 'createFolder', ['default', 'A', null], null);
    await perform(second, 'createFolder', [project.id, 'B', null], null);
  } finally {
    for (const client of [first, second]) {
      await client.query('ROLLBACK');
      client.release();
    }
  }
});

async function originalSchema(t) {
  const db = await database(t);
  await db.query(require('node:fs').readFileSync(join(__dirname, '001-library.sql'), 'utf8'));
  await db.query(`INSERT INTO projects(id,public_id,name) VALUES('default','p123','Work');
 INSERT INTO state(active) VALUES ('default');
 INSERT INTO notes VALUES('old','n123','default',null,'Existing','cobalt roadmap',4,10,20,'{}',false,''::tsvector)`);
  return db;
}
test('upgrades existing PostgreSQL data once and reindexes Markdown without altering revisions', async (t) => {
  const db = await originalSchema(t);
  for (let i = 0; i < 2; i++) {
    await createBackend(db, randomUUID());
    assert.deepEqual(
      await perform(db, 'searchNoteBodies', [{ projectId: 'default', query: 'cob road' }], null),
      [{ noteId: 'old' }],
    );
    const note = await perform(db, 'openNote', ['default', 'old'], null);
    assert.equal(note.revision, 4);
    assert.equal(note.markdown, 'cobalt roadmap');
  }
});
test('reports existing folder collisions before upgrade and leaves both folders intact', async (t) => {
  const db = await originalSchema(t);
  await db.query(
    "INSERT INTO folders VALUES ('default','one','CAFÉ',null),('default','two','café',null)",
  );
  await assert.rejects(createBackend(db, randomUUID()), /duplicate sibling/i);
  assert.equal((await db.query('SELECT id FROM folders')).rowCount, 2);
  assert.equal((await db.query('SELECT body FROM notes')).rowCount, 1);
});

test('keeps very long words searchable without breaking ordinary prefix hits', async (t) => {
  const remote = await setup(t);
  const projectId = 'default';
  const limit = 'z'.repeat(2046);
  const oversized = '漢'.repeat(800);
  const note = await remote.saveNote({
    projectId,
    title: 'Boundary',
    markdown: [limit, oversized, 'needle'].join(' '),
  });
  const search = (query) => remote.searchNoteBodies({ projectId, query });
  for (const query of [limit, oversized, oversized.slice(0, 50) + ' need', 'need ' + oversized]) {
    assert.deepEqual(await search(query), [{ noteId: note.id }]);
  }
  assert.deepEqual(await search(oversized + '他'), []);
  await remote.saveNote({
    projectId,
    noteId: note.id,
    expectedRevision: note.revision,
    markdown: '',
  });
  assert.deepEqual(await search(oversized), []);
  assert.deepEqual(await search('need'), []);
});

test('all prefixes must occur within one note even if matching chunks exist elsewhere', async (t) => {
  const remote = await setup(t);
  const other = await remote.createProject('Other');
  const common = { projectId: 'default', title: 'Report' };
  const first = await remote.saveNote({ ...common, markdown: 'quartz '.repeat(600) });
  await remote.saveNote({ ...common, markdown: 'meadow' });
  await remote.saveNote({ ...common, projectId: other.id, markdown: 'quartz meadow' });
  assert.deepEqual(await remote.searchNoteBodies({ projectId: 'default', query: 'quar mea' }), []);
  const expected = [{ noteId: first.id }];
  assert.deepEqual(
    await remote.restricted.searchNoteBodies({ projectId: 'default', query: 'quar' }),
    expected,
  );
  await assert.rejects(remote.restricted.searchNoteBodies({ projectId: other.id, query: 'quar' }));
});

test('project context batches searches and reads while honoring grants and budgets', async (t) => {
  const remote = await setup(t);
  const other = await remote.createProject('Private');
  await remote.saveNote({ projectId: other.id, title: 'Secret', markdown: 'cobalt' });
  const projectId = 'default';
  for (let i = 0; i < 35; i++)
    await remote.saveNote({ projectId, title: 'Unrelated ' + i, markdown: 'tiny' });
  const long = '漢'.repeat(800);
  const first = await remote.saveNote({ projectId, title: 'Cobalt', markdown: 'ribbon' });
  await remote.saveNote({
    projectId,
    title: 'Second',
    markdown: 'café '.repeat(300) + long + ' end'.repeat(220),
  });
  await remote.restricted.openProject(projectId);
  const terms = ['cafe', 'cobalt', 'rib', long, ...Array.from({ length: 8 }, (_, i) => 'x' + i)];
  const queries = [];
  const client = await remote.pool.connect();
  const query = client.query.bind(client);
  t.mock.method(client, 'query', (sql, ...args) => {
    queries.push(sql);
    return query(sql, ...args);
  });
  client.release();
  const ask = await remote.restricted.projectExcerpts(projectId, terms, { local: false });
  assert.equal(ask.length, 32);
  assert.deepEqual(
    ask.slice(0, 2).map((n) => n.title),
    ['Cobalt', 'Second'],
  );
  assert.ok(!ask.some((n) => n.title === 'Secret'));
  assert.ok(queries.length > 0 && queries.length <= 4, 'SQL statements: ' + queries.length);
  const complete = await remote.restricted.projectExcerpts(projectId, terms, {
    local: true,
    completion: { noteId: first.id },
  });
  assert.equal(complete.length, 1);
  assert.equal(complete[0].title, 'Second');
  assert.equal(complete[0].text.length, 800);
  assert.equal(complete[0].text, long);
  // Bypass the desktop's active-project check and exercise the server grant directly.
  const forbidden = await fetch(remote.url + '/library', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + remote.scoped },
    body: JSON.stringify({ method: 'projectExcerpts', args: [other.id, terms, { local: true }] }),
  });
  assert.ok(!forbidden.ok);
  assert.doesNotMatch(await forbidden.text(), /Secret/);
});

test('project context disconnect cancels a blocked PostgreSQL read', async (t) => {
  const remote = await setup(t);
  await remote.openProject('default');
  const blocker = await remote.pool.connect();
  const controller = new AbortController();
  const waitForBlock = async (expected) => {
    for (let i = 0; i < 100; i++) {
      const result = await blocker.query(
        "SELECT 1 FROM pg_locks WHERE relation='notes'::regclass AND NOT granted",
      );
      if (Boolean(result.rowCount) === expected) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail(expected ? 'read never blocked' : 'cancelled read still waiting for the lock');
  };
  try {
    await blocker.query('BEGIN; LOCK notes IN ACCESS EXCLUSIVE MODE');
    const request = remote.projectExcerpts(
      'default',
      ['example'],
      { local: false },
      controller.signal,
    );
    const rejected = assert.rejects(request, { name: 'AbortError' });
    await waitForBlock(true);
    controller.abort();
    await rejected;
    await waitForBlock(false);
  } finally {
    controller.abort();
    await blocker.query('ROLLBACK');
    blocker.release();
  }
  assert.deepEqual((await remote.getExplorer('default')).notes, []);
});

test('creation retries survive grant changes and check current access before every replay', async (t) => {
  const pool = await database(t);
  const owner = randomUUID();
  const token = randomUUID();
  const otherToken = randomUUID();
  const serve = async (projects) => {
    const server = await createBackend(pool, owner, {
      [token]: projects,
      [otherToken]: ['default'],
    });
    t.after(() => server.close());
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return 'http://127.0.0.1:' + server.address().port;
  };
  const initial = await serve(['default', 'other']);
  const reordered = await serve(['other', 'default']);
  const revoked = await serve(['other']);
  const restored = await serve(['default']);
  const client = httpLibrary(initial, token);
  const request = global.fetch;
  let target = initial;
  const originals = [];
  // Model a server restart at a stable public URL and lose the first replies.
  t.mock.method(global, 'fetch', async (_, init) => {
    const reply = await request(target + '/library', init);
    if (target === initial) {
      assert.equal(reply.status, 200);
      originals.push({ init, result: (await reply.json()).result });
      throw Error('Reply lost');
    }
    return reply;
  });
  const note = () => client.saveNote({ projectId: 'default', title: 'Private', markdown: 'Text' });
  await assert.rejects(note(), /Reply lost/);
  const folder = () => client.createFolder('default', 'Work', null);
  const image = require('pngjs').PNG.sync.write({
    width: 1,
    height: 1,
    data: Buffer.from([1, 2, 3, 255]),
  });
  const attach = () => client.addImage('default', originals[0].result.id, image, 'image/png');
  await assert.rejects(folder(), /Reply lost/);
  await assert.rejects(attach(), /Reply lost/);
  target = reordered;
  assert.equal((await note()).id, originals[0].result.id);
  target = revoked;
  for (const { init } of originals) {
    for (const [origin, secret] of [
      [revoked, token],
      [restored, otherToken],
    ]) {
      const denied = await request(origin + '/library', {
        ...init,
        headers: { ...init.headers, authorization: 'Bearer ' + secret },
      });
      assert.equal(denied.status, 403);
      assert.equal(await denied.text(), '');
    }
  }
  await assert.rejects(folder(), /Request rejected/);
  await assert.rejects(attach(), /Request rejected/);
  target = restored;
  assert.equal((await folder()).id, originals[1].result.id);
  assert.equal(await attach(), originals[2].result);
  assert.equal((await pool.query('SELECT id FROM creation_receipts')).rowCount, 3);
});

test('legacy creation receipts replay only after the original grant is verified', async (t) => {
  const { pool, url, scoped } = await setup(t);
  const operationId = randomUUID();
  const args = ['default', 'Work', null];
  const method = 'createFolder';
  const id = randomUUID();
  const legacy = require('node:crypto')
    .createHash('sha256')
    .update(JSON.stringify([scoped, ['default'], method]))
    .update(JSON.stringify(args))
    .digest('hex');
  await pool.query('INSERT INTO creation_receipts VALUES ($1,$2,$3)', [operationId, legacy, id]);
  const replay = (params) =>
    fetch(url + '/library', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + scoped },
      body: JSON.stringify({ operationId, method, args: params }),
    });
  assert.equal((await replay(['default', 'Different', null])).status, 403);
  const response = await replay(args);
  assert.equal((await response.json()).result.id, id);
  assert.equal((await replay(args)).status, 200);
  assert.notEqual(
    (await pool.query('SELECT fingerprint FROM creation_receipts')).rows[0].fingerprint,
    legacy,
  );
});

test('retries after lost replies keep one note and one set of copied images', async (t) => {
  const pool = await database(t);
  const token = randomUUID();
  const server = await createBackend(pool, token);
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const root = mkdtempSync(join(tmpdir(), 'feder-pending-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const connect = () => httpLibrary('http://127.0.0.1:' + server.address().port, token, root);
  const request = global.fetch;
  let drop = true;
  t.mock.method(global, 'fetch', async (...args) => {
    const reply = await request(...args);
    if (drop) {
      drop = false;
      await reply.text();
      throw Error('Reply lost');
    }
    return reply;
  });
  const create = { projectId: 'default', title: 'One', markdown: 'meeting' };
  await assert.rejects(connect().saveNote(create), /Reply lost/);
  const saved = await connect().saveNote(create);
  assert.equal((await connect().getExplorer('default')).notes.length, 1);
  const image = require('pngjs').PNG.sync.write({
    width: 1,
    height: 1,
    data: Buffer.from([1, 2, 3, 255]),
  });
  const imageId = await connect().addImage('default', saved.id, image, 'image/png');
  const copy = () =>
    connect().copyNote('default', saved.id, 'Copy', '![pixel](attachment/' + imageId + ')');
  drop = true;
  await assert.rejects(copy(), /Reply lost/);
  await copy();
  assert.equal((await pool.query('SELECT id FROM images')).rowCount, 2);
  assert.equal((await pool.query('SELECT id FROM notes')).rowCount, 2);
  await copy();
  assert.equal((await pool.query('SELECT id FROM notes')).rowCount, 3);
  const a = connect(),
    b = httpLibrary('http://127.0.0.1:' + server.address().port, token);
  await a.openProject('default');
  const other = await b.createProject('Other');
  assert.equal((await a.getProjects()).lastProjectId, 'default');
  assert.equal((await b.getProjects()).lastProjectId, other.id);
  const { messagesFor } = require('../electron/main/ai');
  const messages = await messagesFor(a, { mode: 'ask', prompt: 'Meeting', projectId: 'default' });
  assert.match(messages.at(-1).content, /meeting/);
});

test('retains the receipt when PostgreSQL commits but its acknowledgement is lost', async (t) => {
  const pool = await database(t);
  const token = randomUUID();
  let drop = false;
  const unreliable = {
    connect: async () => {
      const client = await pool.connect();
      return {
        release: (error) => client.release(error),
        async query(...args) {
          const result = await client.query(...args);
          if (drop && args[0] === 'COMMIT') {
            drop = false;
            throw Error('Connection lost after COMMIT');
          }
          return result;
        },
      };
    },
  };
  const server = await createBackend(unreliable, token);
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const remote = httpLibrary('http://127.0.0.1:' + server.address().port, token);
  const create = { projectId: 'default', title: 'Meeting', markdown: 'Wednesday' };
  drop = true;
  await assert.rejects(remote.saveNote(create));
  const saved = await remote.saveNote(create);
  assert.deepEqual((await pool.query('SELECT id FROM notes')).rows, [{ id: saved.id }]);
});

test('retry identifies a committed draft edited elsewhere and retires its receipt', async (t) => {
  const remote = await setup(t);
  const create = { projectId: 'default', title: 'Meeting', markdown: 'Wednesday' };
  const request = global.fetch;
  const stub = t.mock.method(global, 'fetch', async (...args) => {
    const reply = await request(...args);
    await reply.text();
    throw Error('Reply lost');
  });
  await assert.rejects(remote.saveNote(create), /Reply lost/);
  stub.mock.restore();
  const [first] = (await remote.getExplorer('default')).notes;
  await remote.restricted.saveNote({
    projectId: 'default',
    noteId: first.id,
    expectedRevision: first.revision,
    markdown: 'Thursday',
  });
  await assert.rejects(remote.saveNote(create), { message: 'CREATION_CHANGED: ' + first.id });
  assert.equal((await remote.getExplorer('default')).notes.length, 1);
  assert.match((await remote.openNote('default', first.id)).markdown, /Thursday/);
  assert.notEqual((await remote.saveNote(create)).id, first.id);
});

test('the last partial AI excerpt retains the matching passage', async (t) => {
  const remote = await setup(t);
  const projectId = 'default';
  await remote.openProject(projectId);
  for (let i = 0; i < 4; i++) {
    await remote.saveNote({
      projectId,
      title: 'Entry ' + i,
      markdown: 'before '.repeat(200) + 'cobalt ' + 'after '.repeat(250),
    });
  }
  const results = await remote.projectExcerpts(projectId, ['cobalt'], { local: true });
  assert.deepEqual(
    results.map(({ text }) => text.length),
    [1200, 1200, 1200, 400],
  );
  assert.ok(results.every(({ text }) => text.includes('cobalt')));
});

test('legacy handoff upgrades only known databases before Liquibase takes ownership', async (t) => {
  const { upgradeLegacy } = require('./migrations.cjs');
  const db = await originalSchema(t);
  await upgradeLegacy(db);
  assert.deepEqual(
    await perform(db, 'searchNoteBodies', [{ projectId: 'default', query: 'cob road' }], null),
    [{ noteId: 'old' }],
  );
  assert.equal((await db.query('SELECT max(version) FROM feder_schema')).rows[0].max, 4);
  await db.query('CREATE TABLE databasechangelog(id text)');
  await assert.rejects(upgradeLegacy(db), /Liquibase/);
  await assert.rejects(createBackend(db, randomUUID()), /Liquibase/);

  const other = await database(t);
  await assert.rejects(upgradeLegacy(other), /legacy/);
  await other.query('CREATE TABLE unrelated(id text)');
  await assert.rejects(upgradeLegacy(other), /legacy/);
  assert.equal((await other.query("SELECT to_regclass('projects') AS name")).rows[0].name, null);
});

// CI shares the disposable PostgreSQL container’s network with the JDBC client.
test(
  'Liquibase accepts fresh and upgraded libraries, rejects drift and rolls back only the grant',
  { skip: !process.env.TEST_POSTGRES_CONTAINER },
  async (t) => {
    const { execFileSync } = require('node:child_process');
    const { upgradeLegacy } = require('./migrations.cjs');
    const { services } = JSON.parse(
      execFileSync('docker', ['compose', 'config', '--no-interpolate', '--format', 'json'], {
        cwd: __dirname,
      }),
    );
    const run = async (db, ...args) => {
      const schema = (await db.query('SELECT current_schema()')).rows[0].current_schema;
      const url = new URL(process.env.TEST_DATABASE_URL);
      execFileSync(
        'docker',
        [
          'run',
          '--rm',
          '--network',
          'container:' + process.env.TEST_POSTGRES_CONTAINER,
          '-v',
          __dirname + ':/liquibase/changelog:ro',
          '-e',
          'LIQUIBASE_COMMAND_PASSWORD',
          services.liquibase.image,
          '--search-path=/liquibase/changelog',
          '--changelog-file=db/local.yaml',
          '--username=' + url.username,
          '--url=jdbc:postgresql://localhost:5432' + url.pathname + '?currentSchema=' + schema,
          '--default-schema-name=' + schema,
          ...args,
        ],
        { env: { ...process.env, LIQUIBASE_COMMAND_PASSWORD: url.password }, stdio: 'pipe' },
      );
    };
    const ledger = async (db) =>
      (await db.query('SELECT id,exectype FROM databasechangelog ORDER BY orderexecuted')).rows;
    const fresh = await database(t);
    await run(fresh, 'update');
    await run(fresh, 'update');
    assert.deepEqual(await ledger(fresh), [
      { id: 'baseline-v4', exectype: 'EXECUTED' },
      { id: 'local-reader', exectype: 'EXECUTED' },
      { id: 'local-library', exectype: 'EXECUTED' },
    ]);
    // Liquibase includes the original file path in each changeset's identity.
    assert.deepEqual(
      (await fresh.query('SELECT filename FROM databasechangelog ORDER BY orderexecuted')).rows,
      [
        { filename: 'db/changelog.xml' },
        { filename: 'db/local.xml' },
        { filename: 'db/local.yaml' },
      ],
    );
    assert.equal((await fresh.query('SELECT * FROM projects')).rowCount, 0);

    const lost = await database(t);
    await run(lost, 'update');
    await lost.query(
      'DROP TABLE projects,folders,notes,images,history,note_search,long_words,creation_receipts,feder_schema',
    );
    await assert.rejects(run(lost, 'update'), /precondition/i);

    await fresh.query('DROP INDEX project_names');
    await assert.rejects(run(fresh, 'update'), /precondition/i);

    const legacy = await originalSchema(t);
    await upgradeLegacy(legacy);
    await run(legacy, 'update');
    assert.deepEqual(await ledger(legacy), [
      { id: 'baseline-v4', exectype: 'MARK_RAN' },
      { id: 'local-reader', exectype: 'EXECUTED' },
      { id: 'local-library', exectype: 'EXECUTED' },
    ]);
    const canRead = async () =>
      (
        await legacy.query(
          "SELECT has_column_privilege('feder_reader','projects','id','SELECT') AS allowed",
        )
      ).rows[0].allowed;
    assert.equal(await canRead(), true);
    await run(legacy, 'rollback-count', '--count=1');
    assert.equal(await canRead(), true);
    assert.equal(
      (await legacy.query("SELECT has_table_privilege('feder_reader','notes','INSERT') AS allowed"))
        .rows[0].allowed,
      false,
    );
    await run(legacy, 'rollback-count', '--count=1');
    assert.equal(await canRead(), false);
    await assert.rejects(run(legacy, 'rollback-count', '--count=1'), /Restore a verified backup/);
    await run(legacy, 'update');
    assert.equal(await canRead(), true);
    assert.deepEqual((await legacy.query('SELECT markdown, revision FROM notes')).rows, [
      { markdown: 'cobalt roadmap', revision: 4 },
    ]);

    const invalid = await originalSchema(t);
    await upgradeLegacy(invalid);
    await invalid.query('INSERT INTO feder_schema VALUES(99)');
    await assert.rejects(run(invalid, 'update'), /precondition/i);
    assert.deepEqual(await ledger(invalid), []);
    await invalid.query(
      'DELETE FROM feder_schema WHERE version=99; ALTER TABLE notes DROP COLUMN archived',
    );
    await assert.rejects(run(invalid, 'update'), /precondition/i);
    assert.deepEqual(await ledger(invalid), []);
  },
);

test('snapshot import is atomic, preserves the archive and survives PostgreSQL restore', async (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const { readFileSync, writeFileSync } = require('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'feder-snapshot-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = openLibrary(root);
  const { id: projectId } = source.createProject('Research');
  source.setExplorerSort(projectId, 'name');
  const parent = source.createFolder(projectId, 'Parent', null);
  const child = source.createFolder(projectId, 'Child', parent.id);
  const first = source.saveNote({ projectId, title: 'Draft', markdown: 'First version' });
  source.moveNote(projectId, first.id, child.id);
  const saved = source.saveNote({
    projectId,
    noteId: first.id,
    expectedRevision: first.revision,
    markdown: '---\ntags: [Study, Café]\n---\n# Second version\r\n',
  });
  const image = require('pngjs').PNG.sync.write({
    width: 1,
    height: 1,
    data: Buffer.from([1, 2, 3, 255]),
  });
  const imageId = await source.addImage(projectId, saved.id, image, 'image/png');
  await source.changeNoteArchive(projectId, saved.id, saved.revision, 'archive');
  const folder = await source.exportLibrary(root);
  source.close();
  const file = join(folder, 'notes.sqlite');
  const original = readFileSync(file);
  const snapshot = new DatabaseSync(file, { readOnly: true });
  t.after(() => snapshot.close());
  const rows = (sql) =>
    snapshot
      .prepare(sql)
      .all()
      .map((row) => ({ ...row }));
  const compare = async (db) => {
    const query = async (sql) => (await db.query(sql)).rows;
    assert.deepEqual(
      await query('SELECT id,public_id,name FROM projects ORDER BY id'),
      rows('SELECT id,public_id,name FROM projects ORDER BY id'),
    );
    assert.equal(
      (await db.query('SELECT sort FROM projects WHERE id=$1', [projectId])).rows[0].sort,
      'name',
    );
    assert.deepEqual(
      await query('SELECT id,project,name,parent FROM folders ORDER BY id'),
      rows(
        'SELECT id,project_id AS project,name,parent_id AS parent FROM notebooks WHERE id<>project_id ORDER BY id',
      ),
    );
    assert.deepEqual(
      await query(
        'SELECT id,public_id,project,folder,title,markdown,revision,created_at::float8,updated_at::float8,tags,archived FROM notes ORDER BY id',
      ),
      rows(
        'SELECT id,public_id,project_id AS project,nullif(notebook_id,project_id) AS folder,title,markdown,revision,created_at,updated_at,archived FROM notes ORDER BY id',
      ).map((n) => ({
        ...n,
        archived: Boolean(n.archived),
        tags: snapshot
          .prepare('SELECT name FROM note_tags WHERE note_id=? ORDER BY position')
          .all(n.id)
          .map((t) => t.name),
      })),
    );
    assert.deepEqual(
      await query(
        'SELECT note,revision,updated_at::float8,markdown FROM history ORDER BY note,revision',
      ),
      rows(
        'SELECT note_id AS note,revision,updated_at,markdown FROM note_history ORDER BY note_id,revision',
      ),
    );
    assert.deepEqual(await query('SELECT * FROM images'), [
      { id: imageId, note: saved.id, mime: 'image/png', bytes: image },
    ]);
  };
  const db = await database(t);
  await transaction(db, upgrade);
  const attachment = join(folder, 'attachments', imageId);
  rmSync(attachment);
  await assert.rejects(importSnapshot(db, folder), /attachment/i);
  writeFileSync(attachment, 'not a PNG');
  await assert.rejects(importSnapshot(db, folder), /image|PNG/i);
  writeFileSync(attachment, image);
  await db.query('ALTER TABLE images ADD CONSTRAINT fail_import CHECK(false)');
  await assert.rejects(importSnapshot(db, folder), /fail_import/);
  assert.equal((await db.query('SELECT * FROM projects')).rowCount, 0);
  await db.query('ALTER TABLE images DROP CONSTRAINT fail_import');
  await db.query("INSERT INTO creation_receipts(id,fingerprint) VALUES($1,'existing')", [
    randomUUID(),
  ]);
  await assert.rejects(importSnapshot(db, folder), /empty/);
  await db.query('DELETE FROM creation_receipts');
  const results = await Promise.allSettled([
    importSnapshot(db, folder),
    importSnapshot(db, folder),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(results.find((r) => r.status === 'rejected').reason.message, /empty/);
  await compare(db);
  assert.deepEqual(readFileSync(file), original);
  if (!process.env.TEST_POSTGRES_CONTAINER) return;
  const { execFileSync } = require('node:child_process');
  const { Pool } = require('pg');
  const url = new URL(process.env.TEST_DATABASE_URL);
  const schema = (await db.query('SELECT current_schema()')).rows[0].current_schema;
  const run = (command, args, input) =>
    execFileSync(
      'docker',
      ['exec', '-i', process.env.TEST_POSTGRES_CONTAINER, command, '-U', url.username, ...args],
      { input },
    );
  const dump = run('pg_dump', ['-Fc', '-n', schema, url.pathname.slice(1)]);
  run('createdb', [schema]);
  try {
    run('pg_restore', ['--exit-on-error', '-d', schema], dump);
    url.pathname = '/' + schema;
    const restored = new Pool({ connectionString: url.href, options: '-c search_path=' + schema });
    try {
      await compare(restored);
    } finally {
      await restored.end();
    }
  } finally {
    run('dropdb', [schema]);
  }
});

test('the Node reference server loads no SQLite code and refuses the retired startup import', () => {
  const { spawnSync } = require('node:child_process');
  const server = require.resolve('./server.cjs');
  const loaded = spawnSync(
    process.execPath,
    ['--no-experimental-sqlite', '-e', "require('./server.cjs')"],
    { cwd: __dirname, encoding: 'utf8' },
  );
  assert.equal(loaded.status, 0, loaded.stderr);
  const old = spawnSync(process.execPath, [server], {
    env: { ...process.env, FEDER_MIGRATE_FROM: 'old-backup' },
    encoding: 'utf8',
    timeout: 3000,
  });
  assert.equal(old.status, 1);
  assert.match(old.stderr, /Use backend\/import.cjs/);
});
