const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { startLogging, logApp } = require('./logs');

test('application logs rotate and an unwritable destination never interrupts the app', (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'feder-logs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  startLogging(dir, '1.0');
  const file = join(dir, 'application.log');
  fs.truncateSync(file, 1024 * 1024);
  logApp('shutdown');
  assert.equal(fs.statSync(file + '.1').size, 1024 * 1024);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).event, 'shutdown');
  assert.doesNotThrow(() => startLogging(file, '1.0'));
});
