const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtemp, mkdir, cp, rm } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const { build } = require('../../package.json');

const project = resolve(__dirname, '../..');
const runtimeSource = join(project, 'electron/storage');
const { bundleDesktopRuntime } = require('../../scripts/package-runtime.cjs');

test('packaged storage and IPC helpers run without the development node_modules', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'feder-packaged-runtime-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const storage = join(root, 'electron/storage');
  await mkdir(storage, { recursive: true });
  // Recreate the runtime files from the packaging manifest, deliberately without
  // the developer's dependencies or a NODE_PATH pointing to them.
  for (const name of ['pngjs', 'jpeg-js']) {
    const spec = build.files.find((entry) => entry.to === `node_modules/${name}`);
    assert.ok(spec, `packaged runtime missing ${name}`);
    const destination = join(root, spec.to);
    await mkdir(destination, { recursive: true });
    for (const filter of spec.filter) {
      const relative = filter.replace(/\/\*\*\/\*$/, '');
      await cp(resolve(project, spec.from, relative), join(destination, relative), {
        recursive: true,
      });
    }
  }
  await cp(join(runtimeSource, 'image-validation.cjs'), join(storage, 'image-validation.cjs'));
  assert.equal(build.beforePack, 'scripts/package-runtime.cjs');
  assert.ok(build.files.includes('!electron/storage/attachment-markdown.cjs'));
  assert.ok(
    build.files.some(
      (entry) =>
        entry.from === 'dist/desktop-runtime' &&
        entry.to === 'electron/storage' &&
        entry.filter.includes('attachment-markdown.cjs'),
    ),
  );
  assert.ok(build.files.includes('!electron/main/ipc-schemas.js'));
  assert.ok(
    build.files.some(
      (entry) =>
        entry.from === 'dist/desktop-runtime' &&
        entry.to === 'electron/main' &&
        entry.filter.includes('ipc-schemas.js'),
    ),
  );
  await bundleDesktopRuntime(storage);
  execFileSync(
    process.execPath,
    [
      '-e',
      `
      const assert = require('node:assert/strict');
      const { requests } = require(${JSON.stringify(join(storage, 'ipc-schemas.js'))});
      assert.equal(requests['open-note'].safeParse(['p','n']).success, true);
      const { validateImage } = require(${JSON.stringify(join(storage, 'image-validation.cjs'))});
      const { attachmentDestinations } = require(${JSON.stringify(join(storage, 'attachment-markdown.cjs'))});
      const {PNG} = require(${JSON.stringify(join(root, 'node_modules/pngjs'))});
      const jpeg = require(${JSON.stringify(join(root, 'node_modules/jpeg-js'))});
      assert.equal(validateImage(PNG.sync.write(new PNG({width:1,height:1}))), 'image/png');
      assert.equal(validateImage(jpeg.encode({width:1,height:1,data:Buffer.alloc(4)}, 80).data), 'image/jpeg');
      const id = '12345678-1234-1234-1234-123456789abc';
      assert.equal(attachmentDestinations('![a](attachment/' + id + ')')[0].id, id);
    `,
    ],
    { env: { ...process.env, NODE_PATH: '' } },
  );
});
