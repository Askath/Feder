const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { existsSync, statSync } = require('node:fs');

function build(directory) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return;
  const source = join(__dirname, 'FederCompletion.swift');
  const output = join(directory, 'FederCompletion');
  if (existsSync(output) && statSync(output).mtimeMs >= statSync(source).mtimeMs) return;
  let sdk;
  try {
    sdk = execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return;
  }
  if (Number.parseInt(sdk, 10) < 26) return;
  execFileSync(
    'xcrun',
    [
      '--sdk',
      'macosx',
      'swiftc',
      '-parse-as-library',
      '-target',
      'arm64-apple-macos26.0',
      source,
      '-o',
      output,
    ],
    { stdio: 'inherit' },
  );
}

if (require.main === module) build('dist/dev');

// electron-builder calls this before signing the app.
module.exports = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName === 'darwin')
    build(join(appOutDir, packager.appInfo.productFilename + '.app', 'Contents', 'MacOS'));
};
