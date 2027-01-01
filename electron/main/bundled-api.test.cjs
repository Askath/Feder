const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { verifyApi, deviceProfile } = require('./bundled-api.cjs');

test('an unrelated loopback listener receives no credentials', async (t) => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.headers);
    res.end('wrong');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  await assert.rejects(verifyApi('http://127.0.0.1:' + server.address().port, 'private'));
  assert.equal(requests.length, 1);
  assert.ok(!JSON.stringify(requests).includes('private'));
});

test('each target has separate credentials and changing library rotates the MCP grant', () => {
  const local = deviceProfile({ mode: 'local', url: 'postgres://me:pass@localhost/db' });
  const cloud = deviceProfile({ mode: 'supabase', url: 'postgres://me:pass@db.example.org/db' });
  assert.notEqual(local.owner, cloud.owner);
  assert.notEqual(local.mcp, cloud.mcp);
  assert.notEqual(local.id, cloud.id);
  assert.notEqual(local.owner, local.mcp);
});

test(
  'native helper supports reuse, scoped reads and shutdown',
  { skip: !process.env.TEST_BUNDLED_LOCAL },
  async (t) => {
    const { startApi, stopApi } = require('./bundled-api.cjs');
    const address = 'http://127.0.0.1:39452';
    const profile = deviceProfile({ mode: 'local', url: process.env.TEST_BUNDLED_LOCAL });
    const binary =
      process.env.TEST_API_BINARY || require('node:path').resolve('backend/target/debug/feder-api');
    await startApi(profile, address, binary);
    t.after(() => stopApi(profile, address));
    await startApi(profile, address, binary);
    await assert.rejects(startApi({ ...profile, control: 'wrong' }, address, binary));
    const read = async (token, method = 'getProjects', args = []) =>
      fetch(address + '/library', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ method, args }),
      });
    assert.equal((await read(profile.owner)).status, 200);
    assert.equal((await read(profile.mcp)).status, 200);
    assert.equal((await read('invalid')).status, 403);
    assert.equal((await read(profile.mcp, 'previewReset')).status, 403);
    assert.equal((await read(profile.mcp, 'getExplorer', ['ungranted'])).status, 400);
    await stopApi(profile, address);
    await assert.rejects(verifyApi(address, profile.control));
  },
);

test(
  'two profiles share a selector without leaking credentials or retry state',
  { skip: !process.env.TEST_BUNDLED_LOCAL || !process.env.TEST_BUNDLED_REMOTE },
  async (t) => {
    const { LibraryConnection } = require('./library-connection.cjs');
    const fs = require('node:fs');
    const { join } = require('node:path');
    const root = fs.mkdtempSync(join(require('node:os').tmpdir(), 'feder-helper-'));
    const vault = {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => 'test',
      encryptString: (s) => Buffer.from(s),
      decryptString: (b) => b.toString(),
    };
    const open = () => new LibraryConnection(join(root, 'library.json'), vault, {});
    let connection = open();
    t.after(async () => {
      await connection.disconnect();
      fs.rmSync(root, { recursive: true, force: true });
    });
    await connection.select({ mode: 'local', url: process.env.TEST_BUNDLED_LOCAL });
    const first = connection.status();
    const token = () => fs.readFileSync(join(root, 'mcp-token'), 'utf8');
    const firstToken = token();
    connection = open();
    await connection.resume();
    assert.equal((await connection.current().getProjects()).lastProjectId, 'default');
    await connection.select({
      mode: 'supabase',
      url: process.env.TEST_BUNDLED_REMOTE,
      ca: process.env.FEDER_DATABASE_CA,
    });
    assert.notEqual(connection.status().libraryId, first.libraryId);
    assert.notEqual(token(), firstToken);
    assert.equal(connection.status().url, '');
    await connection.select({ mode: 'local', url: '' });
    assert.equal(connection.status().libraryId, first.libraryId);
    assert.notEqual(token(), firstToken);
    await assert.rejects(
      connection.select({ mode: 'local', url: 'postgres://me:password@db.example.org/db' }),
    );
    assert.throws(() => connection.current());
    assert.throws(() => open().current());
  },
);

test('returning to a database recovers the pending import ID across same-mode switches', async (t) => {
  const { pendingWrites } = require('./pending-writes.cjs');
  const fs = require('node:fs');
  const root = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'retry-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const a = { mode: 'local', url: 'postgres://me@localhost/a' };
  const b = { mode: 'local', url: 'postgres://me@localhost/b' };
  const first = deviceProfile(a);
  const retry = (profile, send) =>
    pendingWrites(root, 'http://127.0.0.1:3132', profile.owner)(
      'importNote',
      [{ projectId: 'default', title: 'Test', markdown: 'body' }],
      send,
    );
  let committed;
  await assert.rejects(
    retry(first, async (id) => {
      committed = id;
      throw Error('Lost response');
    }),
    /Lost response/,
  );
  const other = deviceProfile(b, first);
  assert.notEqual(other.owner, first.owner);
  const restored = deviceProfile(a, JSON.parse(JSON.stringify(other)));
  assert.notEqual(restored.mcp, first.mcp);
  assert.equal(await retry(restored, async (id) => id), committed);
});

test(
  'bundled MCP follows only the replacement default project after a permanent reset',
  { skip: !process.env.TEST_BUNDLED_RESET },
  async (t) => {
    const { startApi, stopApi } = require('./bundled-api.cjs');
    const address = 'http://127.0.0.1:39453';
    const profile = deviceProfile({ mode: 'local', url: process.env.TEST_BUNDLED_RESET });
    await startApi(profile, address);
    t.after(() => stopApi(profile, address));
    const call = (token, method, args = [], generation) =>
      fetch(address + '/library', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
          ...(generation ? { 'x-feder-generation': generation } : {}),
        },
        body: JSON.stringify({ method, args }),
      });
    const preview = await (await call(profile.owner, 'previewReset')).json();
    const generation = preview.result.id;
    assert.equal(
      (await call(profile.owner, 'resetLibrary', [generation, 'DELETE LIBRARY'])).status,
      200,
    );
    assert.equal((await call(profile.owner, 'createProject', ['Alpha'], generation)).status, 200);
    const owner = await (await call(profile.owner, 'getProjects')).json();
    const replacement = owner.result.projects.find((p) => p.name === 'Default project');
    assert.notEqual(replacement.id, 'default');
    const scoped = await call(profile.mcp, 'getProjects');
    assert.equal(scoped.status, 200);
    assert.deepEqual((await scoped.json()).result.projects, [replacement]);
    assert.equal(
      (await call(profile.mcp, 'getExplorer', [owner.result.lastProjectId])).status,
      400,
    );
    assert.equal((await call(profile.mcp, 'previewReset')).status, 403);
    await stopApi(profile, address);
    await startApi(profile, address);
    assert.equal((await call(profile.mcp, 'getExplorer', [replacement.id])).status, 200);
  },
);
