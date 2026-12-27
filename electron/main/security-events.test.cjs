const assert = require('node:assert/strict');
const { test } = require('node:test');
const { recordSecurityEvent } = require('./security-events');

test('local events reject unknown values and never include error payloads', (t) => {
  const logged = [];
  t.mock.method(console, 'warn', (...args) => logged.push(args));
  const privateData = 'private-title https://example.invalid/credential /path/note.md';
  recordSecurityEvent(privateData);
  recordSecurityEvent('ipc-rejected', Error(privateData));
  assert.equal(logged.length, 1);
  assert.deepEqual(Object.keys(logged[0][0]).sort(), ['code', 'time']);
  assert.ok(!JSON.stringify(logged).includes(privateData));
});

test('logging failures cannot break operations', (t) => {
  t.mock.method(console, 'warn', () => {
    throw Error('unavailable');
  });
  assert.doesNotThrow(() => recordSecurityEvent('integrity-failure'));
});
