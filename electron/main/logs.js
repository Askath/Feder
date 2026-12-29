const fs = require('node:fs');
const { join } = require('node:path');

let directory;

function write(file, event, details) {
  if (!directory) return;
  try {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, file);
    if (fs.statSync(path, { throwIfNoEntry: false })?.size >= 1024 * 1024)
      fs.renameSync(path, path + '.1');
    const now = new Date();
    const offset = -now.getTimezoneOffset();
    const clock = new Date(now.getTime() + offset * 60000).toISOString().slice(0, -1);
    const zone = new Date(Math.abs(offset) * 60000).toISOString().slice(11, 16);
    const localTime = clock.replace('T', ' ') + (offset < 0 ? '-' : '+') + zone;
    const line = JSON.stringify({ time: now.toISOString(), localTime, event, ...details });
    fs.appendFileSync(path, line + '\n', { mode: 0o600 });
  } catch {
    // Diagnostics must never interrupt an operation.
  }
}

function logApp(event, details) {
  write('application.log', event, details);
}

function startLogging(folder, version) {
  directory = folder;
  logApp('startup', { version, platform: process.platform });
}

function logAI(event, details) {
  write('ai.log', event, details);
}

module.exports = { startLogging, logApp, logAI };
