const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

test('packaged entry restricts scripts, frames and connections', () => {
  const html = readFileSync(join(__dirname, '../../src/index.html'), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  for (const directive of [
    "default-src 'none'",
    "script-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    'connect-src https://raw.githubusercontent.com',
  ])
    assert.ok(html.includes(directive + ';'), directive);
});
