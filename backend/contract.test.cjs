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
    const pool = await database(t);
    const server = await createBackend(pool, owner, undefined, { [scoped]: ['alpha'] });
    await pool.query(
      "INSERT INTO projects(id,name,public_id) VALUES('alpha','Alpha','p000000000001')",
    );
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    origin = 'http://127.0.0.1:' + server.address().port;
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
  if (proxy) {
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
  }
});
