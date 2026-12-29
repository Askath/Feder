const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { test } = require('node:test');
const { createBackend } = require('./server.cjs');
const database = require('./test-database.cjs');
const { httpLibrary } = require('../electron/main/http-library.cjs');

const proxy = process.env.TEST_PROXY === '1';
const owner = proxy ? process.env.FEDER_TOKEN : randomUUID();
const scoped = proxy ? process.env.FEDER_SCOPED_TOKEN : randomUUID();
const listing = JSON.stringify({ method: 'getProjects', args: [] });
const alpha = { id: 'alpha', name: 'Alpha' };
const primary = { id: 'default', name: 'Default project' };

test('getProjects contract via ' + (proxy ? 'nginx' : 'Node'), async (t) => {
  let origin = 'http://127.0.0.1:3131';
  if (!proxy) {
    ({ origin } = await reference(t));
  }
  async function check(token, status, body = listing, path = '/library', result) {
    const res = await fetch(origin + path, {
      method: 'POST',
      redirect: 'error',
      headers: token ? { authorization: 'Bearer ' + token } : {},
      body,
    });
    assert.equal(res.status, status);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    if (result) {
      assert.match(res.headers.get('content-type'), /^application\/json/);
      assert.deepEqual(await res.json(), { result });
    } else assert.equal(await res.text(), '');
  }
  await check(owner, 200, listing, '/library', {
    projects: [alpha, primary],
    lastProjectId: 'default',
    lastNoteId: null,
  });
  await check(scoped, 200, listing, '/library', {
    projects: [alpha],
    lastProjectId: 'alpha',
    lastNoteId: null,
  });
  const desktop = await httpLibrary(origin, scoped).getProjects();
  assert.deepEqual(desktop.projects, [alpha]);
  assert.equal(desktop.lastProjectId, 'alpha');
  await check(null, 403);
  await check(randomUUID(), 403, '{');
  await check(owner, 403, listing, '/library?x');
  await check(owner, 403, listing, '/other');
  await check(owner, 400, '{');
  await check(owner, 400, '{"method":"getProjects","args":[1]}');
  await check(owner, 400, '{"method":"unknown","args":[]}');
  await check(owner, 400, '{"method":"getProjects","args":[],"operationId":null}');
  const limit = 30 * 1024 * 1024;
  await check(scoped, 200, listing.padEnd(limit), '/library', {
    projects: [alpha],
    lastProjectId: 'alpha',
    lastNoteId: null,
  });
  const large = await fetch(origin + '/library', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + owner },
    body: listing.padEnd(limit + 1),
  });
  assert.equal(large.status, 413);
});

const { spawn, execFileSync } = require('node:child_process');
const { createServer } = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { methods } = require('../electron/main/http-library.cjs');
const pixel = require('pngjs').PNG.sync.write({
  width: 1,
  height: 1,
  data: Buffer.from([1, 2, 3, 255]),
});

async function seed(t) {
  const pool = await database(t);
  await require('./transaction.cjs')(pool, require('./storage.cjs').initialize);
  await pool.query(
    "INSERT INTO projects(id,name,public_id) VALUES('alpha','Alpha','p000000000001')",
  );
  return pool;
}

async function reference(t) {
  const pool = await seed(t);
  const server = await createBackend(pool, owner, { [scoped]: ['alpha'] });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { pool, origin: 'http://127.0.0.1:' + server.address().port };
}

let built = false;
async function rust(t, pool, allowed = ['alpha']) {
  if (!built) {
    execFileSync('cargo', ['build', '--locked', '--manifest-path', __dirname + '/Cargo.toml'], {
      env: { ...process.env, SQLX_OFFLINE: 'true' },
    });
    built = true;
  }
  const url = new URL(process.env.TEST_DATABASE_URL);
  const schema = (await pool.query('SELECT current_schema() AS name')).rows[0].name;
  url.searchParams.set('options', '-csearch_path=' + schema);
  const port = createServer().listen(0, '127.0.0.1');
  await once(port, 'listening');
  const bind = '127.0.0.1:' + port.address().port;
  port.close();
  const child = spawn(__dirname + '/target/debug/feder-api', [], {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: url.href,
      FEDER_TOKEN: owner,
      FEDER_GRANTS: JSON.stringify({ [scoped]: allowed }),
      FEDER_BIND: bind,
      TOKIO_WORKER_THREADS: '1',
    },
  });
  t.after(async () => {
    if (child.exitCode === null && child.kill()) await once(child, 'exit');
  });
  const origin = 'http://' + bind;
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    if (await fetch(origin).catch(() => null)) return origin;
    await delay(30);
  }
  throw Error('Rust startup failed');
}

async function request(origin, method, args, operationId, token = scoped) {
  const res = await fetch(origin + '/library', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
    body: JSON.stringify({ method, args, operationId }),
  });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.text();
  if (body) assert.match(res.headers.get('content-type'), /^application\/json/);
  return [res.status, body && JSON.parse(body)];
}

async function exercise({ pool, origin }) {
  const client = httpLibrary(origin, owner);
  const seen = new Set();
  const results = [];
  const call = async (method, ...args) => {
    seen.add(method);
    const result = await client[method](...args);
    results.push(result);
    return result;
  };
  await call('getProjects');

  const p = 'alpha';
  await call('openProject', p);
  const folder = await call('createFolder', p, ' Group ', null);
  const markdown =
    '\uFEFF---\r\n# keep\r\ntags: [Café, CAFÉ, 42, true, Zürich]\r\ntemplate: yes\r\n---\r\n\r\n# Heading\r\n**cobalt** 東京';
  const note = await call('saveNote', { markdown, title: ' Test ', projectId: p });
  await call('moveNote', p, note.id, folder.id);
  await call('setExplorerSort', p, 'name');
  await call('getExplorer', p);
  await call('openNote', p, note.id);
  await call('changedNote', p, note.id, 0);
  await call('changedNote', p, note.id, 1);
  await call('listTemplates');
  await call('readTemplate', note.id);
  await call('searchNoteBodies', { projectId: p, query: 'COB 東' });
  await call('projectExcerpts', p, ['cobalt'], { local: true });
  await call('projectExcerpts', p, ['cobalt'], { local: false, completion: { noteId: note.id } });
  const image = await call('addImage', p, note.id, pixel, 'image/jpeg');
  await call('readImage', p, note.id, image);
  const copy = await call(
    'copyNote',
    p,
    note.id,
    'Copy',
    '![escaped](attachment&#47;' +
      image +
      ')\n\n![pixel][a]\n\n[a]: <attachment/' +
      image +
      '>\n\n`![alt](attachment/' +
      image +
      ')`',
  );
  await call('readImage', p, copy.id, copy.markdown.match(/attachment\/(.{36})/)[1]);
  await call('saveNote', {
    projectId: p,
    noteId: note.id,
    expectedRevision: 1,
    markdown: '---\ntags: [unclosed\n---\nnext',
  });
  await call('noteHistory', p, note.id);
  await call('readVersion', p, note.id, 1);
  await call('changeNoteArchive', p, copy.id, 1, 'archive');
  await call('importNote', p, 'Imported', 'plain');
  await call('getExplorer', p);
  await call('libraryVersion');
  await call('createProject', 'Cafe\u0301');
  assert.deepEqual(seen, new Set([...methods, 'projectExcerpts']));
  for (const [method, args] of [
    ['openNote', ['default', note.id]],
    ['readImage', [p, copy.id, image]],
    ['projectExcerpts', [p, ['x!'], { local: false }]],
    ['saveNote', [{ projectId: p, title: 'x', markdown: '', extra: true }]],
    ['addImage', [p, note.id, pixel.subarray(0, -1).toString('base64')]],
    ['saveNote', [{ projectId: p, noteId: note.id, expectedRevision: 1, title: 'stale' }]],
  ]) {
    results.push(await request(origin, method, args));
  }
  const stored = await pool.query(
    'SELECT id,project,folder,title,markdown,revision,tags,template,archived,token_count FROM notes ORDER BY title',
  );
  // Keep repeated identities comparable while ignoring allocation time and random IDs.
  const ids = new Map();
  return JSON.stringify([results, stored.rows], (k, v) => (k === 'updatedAt' ? 0 : v)).replace(
    /[a-f0-9-]{8}-[a-f0-9-]{27}|[np][a-f0-9]{12}/g,
    (id) => {
      if (!ids.has(id)) ids.set(id, ids.size);
      return '@' + ids.get(id);
    },
  );
}

if (!proxy) {
  test('all desktop operations and stored notes match the Node reference', async (t) => {
    const expected = await exercise(await reference(t));
    const pool = await seed(t);
    assert.deepEqual(
      JSON.parse(await exercise({ pool, origin: await rust(t, pool) })),
      JSON.parse(expected),
    );
  });
  require('../electron/storage/library-contract.test.cjs')(async (t) => {
    const pool = await seed(t);
    return httpLibrary(await rust(t, pool), owner);
  });

  test('Rust replays Node note and raw image receipts only with current access and matching identity', async (t) => {
    const { pool, origin } = await reference(t);
    const save = [
      'saveNote',
      [{ markdown: 'body 🪶', projectId: 'alpha', title: 'Résumé' }],
      randomUUID(),
    ];
    const note = await request(origin, ...save);
    assert.equal(note[0], 200);
    const upload = [
      'addImage',
      ['alpha', note[1].result.id, pixel.toString('base64'), 'ignored'],
      randomUUID(),
    ];
    const image = await request(origin, ...upload);
    assert.equal(image[0], 200);
    const expanded = await rust(t, pool, ['default', 'alpha']);
    const revoked = await rust(t, pool, []);
    for (const [args, result] of [
      [save, note],
      [upload, image],
    ]) {
      assert.deepEqual(await request(expanded, ...args), result);
      assert.deepEqual(await request(revoked, ...args), [403, '']);
      assert.deepEqual(await request(expanded, ...args, owner), [403, '']);
    }
    assert.deepEqual(
      await request(expanded, 'saveNote', [{ ...save[1][0], title: 'different' }], save[2]),
      [403, ''],
    );
    assert.equal((await pool.query('SELECT * FROM notes')).rowCount, 1);
    assert.equal((await pool.query('SELECT * FROM images')).rowCount, 1);
    assert.equal((await pool.query('SELECT * FROM creation_receipts')).rowCount, 2);
  });

  test('lost success, competing edits, both conflicts, and transaction rollback through the adapter', async (t) => {
    const pool = await seed(t);
    const origin = await rust(t, pool);
    const client = httpLibrary(origin, scoped);
    const draft = { projectId: 'alpha', title: 'One', markdown: 'initial' };
    const original = global.fetch;
    let lose = true;
    t.mock.method(global, 'fetch', async (...args) => {
      const result = await original(...args);
      if (lose && result.ok) {
        lose = false;
        await result.text();
        return new Response(null, { status: 503 });
      }
      return result;
    });
    await assert.rejects(client.saveNote(draft), { definitive: false });
    const note = await client.saveNote(draft);
    assert.equal((await pool.query('SELECT * FROM notes')).rowCount, 1);
    const edit = { projectId: 'alpha', noteId: note.id, expectedRevision: 1 };
    const edits = await Promise.allSettled(
      ['first', 'second'].map((markdown) => client.saveNote({ ...edit, markdown })),
    );
    assert.equal(edits.filter((r) => r.status === 'fulfilled').length, 1);
    assert.match(edits.find((r) => r.status === 'rejected').reason.message, /REVISION_CONFLICT/);
    assert.equal((await client.noteHistory('alpha', note.id)).length, 1);
    lose = true;
    const second = { ...draft, title: 'Two' };
    await assert.rejects(client.saveNote(second), { definitive: false });
    const created = (await client.getExplorer('alpha')).notes.find((n) => n.title === 'Two');
    await client.saveNote({ ...edit, noteId: created.id, title: 'edited elsewhere' });
    await assert.rejects(client.saveNote(second), { createdId: created.id, definitive: true });
    const id = randomUUID();
    const version = await client.libraryVersion();
    assert.deepEqual(await request(origin, 'createFolder', ['alpha', 'broken', 'missing'], id), [
      400,
      '',
    ]);
    assert.equal(await client.libraryVersion(), version);
    assert.equal(
      (await pool.query('SELECT * FROM creation_receipts WHERE id=$1', [id])).rowCount,
      0,
    );
    const retry = () => request(origin, 'saveNote', [draft], id);
    const [a, b] = await Promise.all([retry(), retry()]);
    assert.equal(a[0], 200);
    assert.deepEqual(a, b);
    assert.equal((await pool.query('SELECT * FROM notes')).rowCount, 3);
  });

  test('aborting excerpts releases the blocked PostgreSQL session before lock timeout', async (t) => {
    const pool = await seed(t);
    const client = httpLibrary(await rust(t, pool), scoped);
    await client.openProject('alpha');
    const lock = await pool.connect();
    const controller = new AbortController();
    async function blocked(expected) {
      for (let i = 0; i < 60; i++) {
        const result = await lock.query(
          "SELECT pid FROM pg_locks WHERE relation='notes'::regclass AND NOT granted",
        );
        if (Boolean(result.rowCount) === expected) return result.rows[0]?.pid;
        await delay(20);
      }
      assert.fail(expected ? 'query never blocked' : 'query still blocked');
    }
    try {
      await lock.query('BEGIN; LOCK notes IN ACCESS EXCLUSIVE MODE');
      const stopped = assert.rejects(
        client.projectExcerpts('alpha', ['word'], { local: true }, controller.signal),
        { name: 'AbortError' },
      );
      const pid = await blocked(true);
      controller.abort();
      await stopped;
      await blocked(false);
      await lock.query('ROLLBACK');
      await client.getExplorer('alpha');
      assert.equal(
        (
          await lock.query(
            'SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND xact_start IS NOT NULL',
            [pid],
          )
        ).rowCount,
        0,
      );
    } finally {
      controller.abort();
      await lock.query('ROLLBACK');
      lock.release();
    }
  });

  test('a single Tokio worker serves a project read while decoding a large image', async (t) => {
    const pool = await seed(t);
    const client = httpLibrary(await rust(t, pool), scoped);
    const note = await client.saveNote({ projectId: 'alpha', title: 'Image', markdown: '' });
    const large = require('pngjs').PNG.sync.write({
      width: 4000,
      height: 4000,
      data: Buffer.alloc(64000000),
    });
    let done = false;
    const upload = client.addImage('alpha', note.id, large, 'image/png').then((id) => {
      done = true;
      return id;
    });
    await delay(20);
    const list = await client.getProjects();
    assert.deepEqual(list.projects, [alpha]);
    assert.equal(done, false);
    const id = await upload;
    assert.deepEqual((await client.readImage('alpha', note.id, id)).bytes, large);
  });

  test('Rust reads an imported snapshot, keeps templates private and edits with the existing IDs', async (t) => {
    const { mkdtempSync, rmSync } = require('node:fs');
    const root = mkdtempSync(
      require('node:path').join(require('node:os').tmpdir(), 'feder-contract-'),
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const local = require('../electron/storage/notes.cjs').openLibrary(root);
    const { id: projectId } = local.createProject('Private');
    const original = local.saveNote({
      projectId,
      title: 'Private template',
      markdown: '---\ntemplate: yes\n---\nPrivate body',
    });
    const image = await local.addImage(projectId, original.id, pixel, 'image/png');
    const backup = await local.exportLibrary(root);
    local.close();
    const pool = await database(t);
    await require('./transaction.cjs')(pool, require('./migrations.cjs').upgrade);
    await require('./import.cjs').importSnapshot(pool, backup);
    const origin = await rust(t, pool, ['default']);
    const admin = httpLibrary(origin, owner);
    const limited = httpLibrary(origin, scoped);
    assert.deepEqual(await admin.openNote(projectId, original.id), original);
    assert.deepEqual((await admin.readImage(projectId, original.id, image)).bytes, pixel);
    assert.equal(await admin.readTemplate(original.id), 'Private body');
    assert.ok(!(await limited.listTemplates()).some((n) => n.id === original.id));
    await assert.rejects(limited.readTemplate(original.id));
    await assert.rejects(limited.readImage(projectId, original.id, image));
    const updated = await admin.saveNote({
      projectId,
      noteId: original.id,
      expectedRevision: original.revision,
      markdown: 'Updated',
    });
    assert.equal(
      updated.markdown,
      original.markdown.replace('template: yes\n', '').replace('Private body', 'Updated'),
    );
  });

  test('front matter, image validation and error bodies match across servers', async (t) => {
    const { pool, origin } = await reference(t);
    const api = await rust(t, pool);
    const headers = [
      '# keep\ntags: a, A, b',
      '{tags: [yes], note_id: old}',
      'note_id: |\n  old\ntags: [wow]',
      'project_id: &original !!int 42\ncustom: *original # preserve\ntags: [wow]\nnote_id: old',
      'tags: [broken',
      '- item',
      'note_id: old # keep\nproject_id: old',
      '',
    ];
    const normalize = (s) => s.replace(/n[a-f0-9]{12}/g, 'note');
    for (const header of headers) {
      const params = [
        { title: 'Metadata', projectId: 'alpha', markdown: '---\n' + header + '\n---\nBody' },
      ];
      const expected = await request(origin, 'saveNote', params);
      const actual = await request(api, 'saveNote', params);
      assert.equal(
        normalize(actual[1].result.markdown),
        normalize(expected[1].result.markdown),
        header,
      );
      assert.deepEqual(actual[1].result.tags, expected[1].result.tags);
    }
    const note = (await httpLibrary(api, scoped).getExplorer('alpha')).notes[0];
    const jpeg = require('jpeg-js').encode({
      width: 1,
      height: 1,
      data: Buffer.from([1, 2, 3, 255]),
    }).data;
    const damaged = Buffer.from(pixel);
    damaged[damaged.length - 1] ^= 1;
    for (const bytes of [
      jpeg,
      damaged,
      Buffer.concat([pixel, pixel]),
      Buffer.from('bad'),
      jpeg.subarray(0, 20),
    ]) {
      const args = ['alpha', note.id, bytes.toString('base64')];
      const expected = await request(origin, 'addImage', args);
      const actual = await request(api, 'addImage', args);
      assert.equal(actual[0], expected[0]);
      if (bytes === jpeg) assert.equal(actual[0], 200);
      else assert.deepEqual(actual, [400, '']);
    }
    await pool.query('ALTER TABLE creation_receipts RENAME TO unavailable_receipts');
    for (const server of [origin, api]) {
      assert.deepEqual(
        await request(server, 'createFolder', ['alpha', 'Folder', null], randomUUID()),
        [503, ''],
      );
    }
  });

  test('legacy receipt requires the original scope before upgrade and replays after expansion', async (t) => {
    const { pool, origin } = await reference(t);
    const args = ['alpha', 'Folder', null];
    const id = randomUUID();
    const expected = await request(origin, 'createFolder', args, id);
    const legacy = require('node:crypto')
      .createHash('sha256')
      .update(JSON.stringify([scoped, ['alpha'], 'createFolder']))
      .update(JSON.stringify(args))
      .digest('hex');
    await pool.query('UPDATE creation_receipts SET fingerprint=$1 WHERE id=$2', [legacy, id]);
    const expanded = await rust(t, pool, ['default', 'alpha']);
    const replay = (server) => request(server, 'createFolder', args, id);
    assert.deepEqual(await replay(expanded), [403, '']);
    assert.deepEqual(await replay(await rust(t, pool)), expected);
    assert.deepEqual(await replay(expanded), expected);
    assert.equal((await pool.query('SELECT * FROM folders')).rowCount, 1);
  });

  test('search across chunks and oversized terms stays in scope with SQL-like input', async (t) => {
    const pool = await seed(t);
    const origin = await rust(t, pool);
    const client = httpLibrary(origin, scoped);
    const projectId = 'alpha';
    const long = 'q'.repeat(2047);
    const title = "x'); DROP TABLE notes; --";
    const markdown = 'first ' + 'filler '.repeat(300) + long + ' last';
    const note = await client.saveNote({ projectId, title, markdown });
    assert.equal(note.title, title);
    assert.deepEqual(await client.searchNoteBodies({ projectId, query: 'first last ' + long }), [
      { noteId: note.id },
    ]);
    assert.deepEqual(await request(origin, 'openNote', [projectId, "' OR true --"]), [400, '']);
    assert.deepEqual(
      await request(origin, 'getExplorer', ["alpha' OR true --"], undefined, owner),
      [400, ''],
    );
    await client.openProject(projectId);
    const context = await client.projectExcerpts(projectId, ['last'], { local: true });
    assert.ok(context[0].text.includes('last'));
    assert.ok(context[0].text.length <= 1200);
    await client.saveNote({
      projectId,
      noteId: note.id,
      expectedRevision: 1,
      markdown: 'replaced',
    });
    assert.deepEqual(await client.searchNoteBodies({ projectId, query: long }), []);
  });
}
