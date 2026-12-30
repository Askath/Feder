const { execFileSync } = require('node:child_process');
const { copyFileSync } = require('node:fs');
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
function apiName(platform, arch, host = process.platform, cpu = process.arch) {
  if (platform !== host || arch !== cpu) throw Error('Build Feder on the target architecture');
  return platform === 'win32' ? 'feder-api.exe' : 'feder-api';
}

module.exports = async ({ electronPlatformName, arch }) => {
  const name = apiName(electronPlatformName, require('electron-builder').Arch[arch]);
  await bundleDesktopRuntime();
  const target = join(project, 'backend/target');
  execFileSync('cargo', ['build', '--locked', '--release', '--bin', 'feder-api'], {
    cwd: join(project, 'backend'),
    env: { ...process.env, SQLX_OFFLINE: 'true', CARGO_TARGET_DIR: target },
    stdio: 'inherit',
  });
  copyFileSync(join(target, 'release', name), join(defaultOutput, name));
};
module.exports.apiName = apiName;
module.exports.bundleDesktopRuntime = bundleDesktopRuntime;
