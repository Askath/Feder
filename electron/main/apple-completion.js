const { execFile } = require('node:child_process');
const path = require('node:path');
const { release } = require('node:os');

function run(app, input, signal, timeout = 5000) {
  const file = app.isPackaged
    ? path.join(process.resourcesPath, '..', 'MacOS', 'FederCompletion')
    : path.join(app.getAppPath(), 'dist', 'dev', 'FederCompletion');
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      input ? [] : ['--check'],
      { timeout, maxBuffer: 65536, signal },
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

// Each helper invocation starts a new session. Keep the latest question and its
// note evidence together and pass prior exchanges as context, never instructions.
function payload(messages, mode) {
  if (mode === 'complete')
    return { instructions: messages[0].content, prompt: messages[1].content, inline: true };
  const input = JSON.parse(messages.at(-1).content);
  if (mode === 'ask') {
    input.history = [];
    for (let i = 1; i < messages.length - 1; i += 2) {
      input.history.push({ question: messages[i].content, answer: messages[i + 1].content });
    }
  }
  return {
    instructions: messages[0].content,
    prompt: JSON.stringify(input),
    inline: false,
  };
}

async function generate(app, messages, signal, mode) {
  const request = payload(messages, mode);
  const output = await run(app, JSON.stringify(request), signal, request.inline ? 15000 : 90000);
  if (!output.trim()) throw new Error('No local response.');
  return output;
}
module.exports = { available, generate, payload };
