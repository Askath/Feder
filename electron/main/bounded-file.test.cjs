const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtemp, open, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { readBoundedFile } = require('../storage/bounded-file.cjs');

test('reads a regular file within the configured maximum', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'feder-file-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const file = join(root, 'image.png');
  await writeFile(file, 'image');
  const handle = await open(file, 'r');
  try {
    assert.deepEqual(await readBoundedFile(handle, 5), Buffer.from('image'));
    await assert.rejects(readBoundedFile(handle, 4), /size/i);
  } finally {
    await handle.close();
  }
});

test('rejects short reads and growing files without reading beyond the initial size plus one', async () => {
  for (const content of ['short', 'longer than expected']) {
    let total = 0;
    const handle = {
      stat: async () => ({ isFile: () => true, size: 6 }),
      read: async (buffer, offset, length, position) => {
        const bytesRead = Buffer.from(content).copy(buffer, offset, position, position + length);
        total += bytesRead;
        return { bytesRead };
      },
    };
    await assert.rejects(readBoundedFile(handle, 8), /size changed/i);
    assert.ok(total <= 7);
  }
});

test('rejects non-regular file handles before reading', async () => {
  const handle = {
    stat: async () => ({ isFile: () => false, size: 0 }),
    read: async () => assert.fail('must not read from a non-regular file'),
  };
  await assert.rejects(readBoundedFile(handle, 8), /regular/i);
});

test('Markdown imports enforce the byte boundary, extension and UTF-8 before use', async (t) => {
  const { readMarkdownFile } = require('../storage/bounded-file.cjs');
  const root = await mkdtemp(join(tmpdir(), 'feder-md-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const file = join(root, 'Example.MARKDOWN');
  const limit = 5 * 1024 * 1024;
  for (const size of [limit - 1, limit]) {
    const source = 'ü' + 'x'.repeat(size - 2);
    await writeFile(file, source);
    assert.equal(await readMarkdownFile(file), source);
  }
  await writeFile(file, Buffer.alloc(limit + 1));
  await assert.rejects(readMarkdownFile(file), /size/);
  await writeFile(file, Buffer.from([0xff]));
  await assert.rejects(readMarkdownFile(file), /utf-8/i);
  await assert.rejects(readMarkdownFile(join(root, 'image.png')), /Markdown/);
});
