const test = require('node:test');
const assert = require('node:assert/strict');
const { apiName } = require('./package-runtime.cjs');

test('only package the native API for the matching release target', () => {
  assert.equal(apiName('win32', 'x64', 'win32', 'x64'), 'feder-api.exe');
  assert.equal(apiName('darwin', 'arm64', 'darwin', 'arm64'), 'feder-api');
  assert.equal(apiName('linux', 'x64', 'linux', 'x64'), 'feder-api');
  assert.throws(() => apiName('linux', 'x64', 'darwin', 'x64'));
  assert.throws(() => apiName('darwin', 'arm64', 'darwin', 'x64'));
});
