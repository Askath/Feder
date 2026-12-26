const { execFile, spawn } = require('node:child_process');
const path = require('node:path');
const { release } = require('node:os');

function executable(app) {
  return app.isPackaged
    ? path.join(process.resourcesPath, '..', 'MacOS', 'FederCompletion')
    : path.join(app.getAppPath(), 'dist', 'dev', 'FederCompletion');
}

function run(app, input, signal, timeout = 5000) {
  const file = executable(app);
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

// Each request starts a new session. Keep the latest question and its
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

async function generate(app, messages, signal, mode, preview) {
  const request = payload(messages, mode);
  if (request.inline) return workerFor(app).generate(request, signal, preview);
  const output = await run(app, JSON.stringify(request), signal, 90000);
  if (!output.trim()) throw new Error('No local response.');
  return output;
}

function createWorker(launch) {
  let child, pending, timer;
  let sequence = 0;
  function stop() {
    clearTimeout(timer);
    const previous = child;
    child = undefined;
    previous?.kill();
    pending?.finish('');
  }
  function idle() {
    clearTimeout(timer);
    timer = setTimeout(stop, 90000);
    timer.unref();
  }
  function send(command) {
    if (!child) {
      const current = launch();
      child = current;
      const failed = () => {
        if (child === current) stop();
      };
      current.once('error', failed);
      current.once('exit', failed);
      current.stdin.on('error', failed);
      current.stdout.on('error', failed);
      const lines = require('node:readline').createInterface({ input: current.stdout });
      lines.on('line', (line) => {
        if (current !== child || !pending) return;
        try {
          const { id, text, done } = JSON.parse(line);
          if (id !== pending.id) return;
          if (done) pending.finish(text);
          else pending.preview?.(text);
        } catch {
          failed();
        }
      });
    }
    child.stdin.write(JSON.stringify(command) + '\n');
  }
  return {
    stop,
    warm(instructions) {
      if (pending) return;
      send({ instructions });
      idle();
    },
    generate(request, signal, preview) {
      signal.throwIfAborted();
      pending?.finish('');
      clearTimeout(timer);
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const cancel = () => {
          send({});
          finish('');
        };
        function finish(text) {
          signal.removeEventListener('abort', cancel);
          pending = undefined;
          clearTimeout(timer);
          if (child) idle();
          if (text) resolve(text);
          else reject(signal.reason ?? new Error('No local response.'));
        }
        pending = { id, finish, preview };
        signal.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(stop, 15000);
        send({ ...request, id });
      });
    },
  };
}

let worker;
function workerFor(app) {
  if (!worker) {
    worker = createWorker(() =>
      spawn(executable(app), ['--stream'], { stdio: ['pipe', 'pipe', 'ignore'] }),
    );
    app.once('before-quit', worker.stop);
  }
  return worker;
}

function prepare(app, instructions) {
  if (!instructions) worker?.stop();
  else if (process.platform === 'darwin') workerFor(app).warm(instructions);
}

module.exports = { available, generate, payload, prepare, createWorker };
