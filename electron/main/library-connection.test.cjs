const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { LibraryConnection } = require('./library-connection.cjs');

const token = 'synthetic-key-for-the-feder-service';
const url = 'https://notes.example.org';
function setup(t, secure = true) {
  const root = mkdtempSync(join(tmpdir(), 'feder-connection-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'connection.json');
  const vault = {
    isEncryptionAvailable: () => secure,
    getSelectedStorageBackend: () => 'test',
    encryptString: (message) => Buffer.from(message),
    decryptString: (data) => data.toString(),
  };
  const open = (env = {}) =>
    new LibraryConnection(file, vault, env, (address, secret) => ({
      getProjects: async () => {
        if (address !== url || secret !== token) throw Error('Rejected');
        return { projects: [{ id: 'p', name: 'Project' }], lastProjectId: 'p', lastNoteId: null };
      },
    }));
  return { open, file };
}
test('checks a library before switching, remembers the choice and keeps credentials private', async (t) => {
  const { open, file } = setup(t);
  const session = open();
  assert.equal(session.status().hasToken, false);
  await assert.rejects(session.select({ remote: true, url, token: 'bad' }));
  assert.equal(session.status().hasToken, false);
  await session.select({ remote: true, url, token });
  assert.equal(open().status().remote, true);
  assert.ok(!readFileSync(file, 'utf8').includes(token));
  assert.ok(!JSON.stringify(session.status()).includes(token));
  await assert.rejects(session.select({ remote: false }));
  assert.equal(open().status().hasToken, true);
  await assert.rejects(
    session.select({ remote: true, url: 'https://other.example.org', token: '' }),
  );
  await open().select({ remote: true, url, token: '' });
  assert.equal(open().status().remote, true);
});
test('refuses insecure endpoints and never sends an existing token to another host', async (t) => {
  const { open } = setup(t);
  const session = open({ FEDER_LIBRARY_URL: url, FEDER_TOKEN: token });
  for (const address of [
    'http://example.org',
    'https://user:pass@example.org',
    'https://example.org/?token=value',
    'postgres://example.org',
    'https://example.org/path',
  ]) {
    await assert.rejects(session.select({ remote: true, url: address, token }));
  }
  await assert.rejects(session.select({ remote: false }));
});
test('without a keyring, cloud access lasts only for this process', async (t) => {
  const { open } = setup(t, false);
  const session = open();
  await session.select({ remote: true, url, token });
  assert.equal(session.status().remote, true);
  assert.equal(open().status().hasToken, false);
  assert.throws(() => open().current(), /token/i);
  assert.equal(JSON.parse(readFileSync(session.file, 'utf8')).remote, true);
});

test('cutover persists the MCP opt-out without activating old credentials or opening SQLite', (t) => {
  const { open, file } = setup(t);
  for (const old of [undefined, JSON.stringify({ remote: false, url, encrypted: 'old' }), '{']) {
    if (old) writeFileSync(file, old);
    const session = open();
    session.announce();
    assert.equal(session.status().remote, true);
    assert.equal(session.status().hasToken, false);
    assert.throws(() => session.current(), /token/i);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).remote, true);
    assert.equal(existsSync(join(file, '..', 'notes.sqlite')), false);
  }
  assert.equal(open({ FEDER_LIBRARY_URL: url, FEDER_TOKEN: token }).status().hasToken, true);
  assert.equal(
    require('./ipc-schemas').requests['switch-library'].safeParse([{ remote: false }]).success,
    false,
  );
});

test('managed targets require secure storage and hide database credentials', async (t) => {
  const choice = { mode: 'local', url: 'postgres://me:private@localhost/library' };
  await assert.rejects(setup(t, false).open().select(choice), /keyring/i);
  const { open } = setup(t);
  const connection = open();
  await assert.rejects(connection.select({ ...choice, url: 'https://example.org' }));
  assert.ok(!JSON.stringify(connection.status()).includes('private'));
});
