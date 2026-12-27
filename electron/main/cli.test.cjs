const { test } = require('node:test');
const assert = require('node:assert/strict');
const { markdownArguments } = require('./cli');

test('resolve Markdown arguments relative to the launching shell without splitting spaces', () => {
  assert.deepEqual(
    markdownArguments(
      ['feder', '.', '--user-data-dir=profile.md', 'A B.md', '/X.MARKDOWN', 'unsupported.txt'],
      '/notes',
    ),
    ['/notes/A B.md', '/X.MARKDOWN'],
  );
});

test('accept a dash-prefixed filename after the option separator', () => {
  assert.deepEqual(markdownArguments(['feder', '--', '-test.md'], '/notes'), ['/notes/-test.md']);
});
