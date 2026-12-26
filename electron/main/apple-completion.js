const { execFile } = require('node:child_process');
const path = require('node:path');
const { release } = require('node:os');

function run(app, input, signal) {
  const file = app.isPackaged
    ? path.join(process.resourcesPath, '..', 'MacOS', 'FederCompletion')
    : path.join(app.getAppPath(), 'dist', 'dev', 'FederCompletion');
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      input ? [] : ['--check'],
      { timeout: input ? 15000 : 5000, maxBuffer: 16384, signal },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    child.stdin.on('error', reject);
    child.stdin.end(input);
  });
}

async function available(app) {
  if (process.platform !== 'darwin' || Number.parseInt(release(), 10) < 25) return false;
  try {
    return (await run(app)).trim() === 'ready';
  } catch {
    return false;
  }
}

function generate(app, messages, signal) {
  return run(
    app,
    JSON.stringify({ instructions: messages[0].content, prompt: messages[1].content }),
    signal,
  );
}
module.exports = { available, generate };
