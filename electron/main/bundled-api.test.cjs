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
