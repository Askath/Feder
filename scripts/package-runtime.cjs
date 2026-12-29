const { build } = require('esbuild');
const { join } = require('node:path');

const project = join(__dirname, '..');
const defaultOutput = join(project, 'dist/desktop-runtime');

async function bundleDesktopRuntime(outdir = defaultOutput) {
  // Keep the IPC validators self-contained in the packaged app.
  const options = {
    absWorkingDir: project,
    outdir,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    bundle: true,
    legalComments: 'eof',
  };
  await build({ ...options, entryPoints: ['electron/main/ipc-schemas.js'] });
}

// electron-builder invokes beforePack before constructing its file matchers.
module.exports = async () => bundleDesktopRuntime();
module.exports.bundleDesktopRuntime = bundleDesktopRuntime;
