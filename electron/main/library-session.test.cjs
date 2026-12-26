const assert = require('node:assert/strict');
const { test } = require('node:test');
const { LibrarySession } = require('./library-session');

test('reuses one library per directory and never returns a closed handle', () => {
  const calls = [];
  const session = new LibrarySession((directory) => {
    calls.push('open ' + directory);
    return { close: () => calls.push('close ' + directory) };
  });
  const first = session.get('A');
  assert.equal(session.get('A'), first);
  const second = session.get('B');
  session.close();
  session.close();
  assert.notEqual(session.get('B'), second);
  assert.deepEqual(calls, ['open A', 'close A', 'open B', 'close B', 'open B']);
});

test('a failed directory switch leaves no stale handle and allows retry', () => {
  let available = false;
  const session = new LibrarySession((directory) => {
    if (directory === 'B' && !available) throw new Error('Unavailable');
    return { close() {} };
  });
  const first = session.get('A');
  assert.throws(() => session.get('B'), /Unavailable/);
  assert.notEqual(session.get('A'), first);
  available = true;
  assert.ok(session.get('B'));
});
