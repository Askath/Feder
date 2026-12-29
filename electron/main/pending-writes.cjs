const { createHash, randomUUID } = require('node:crypto');
const { readFileSync, writeFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');

// Keep an operation ID only until a create receives a definite response.
// Reopening a profile after a lost reply must not manufacture a second copy.
function pendingWrites(directory, origin, token) {
  const pending = new Map();
  const running = new Map();
  function create(method, args, request) {
    const key = createHash('sha256')
      .update(JSON.stringify([origin, token, method, args]))
      .digest('hex');
    if (running.has(key)) return running.get(key);
    const file = directory && join(directory, 'pending-' + key + '.txt');
    let id = pending.get(key);
    if (!id && file) {
      try {
        id = readFileSync(file, 'utf8');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (!id) {
      id = randomUUID();
      if (file) writeFileSync(file, id, { mode: 0o600, flag: 'wx' });
    }
    pending.set(key, id);
    const forget = () => {
      pending.delete(key);
      if (file) rmSync(file, { force: true });
    };
    const result = request(id)
      .then(
        (value) => {
          forget();
          return value;
        },
        (error) => {
          if (error.definitive) forget();
          throw error;
        },
      )
      .finally(() => running.delete(key));
    running.set(key, result);
    return result;
  }
  create.unsettled = () =>
    pending.size > 0 ||
    running.size > 0 ||
    (directory &&
      require('node:fs')
        .readdirSync(directory)
        .some((name) => /^pending-[a-f0-9]{64}\.txt$/.test(name)));
  return create;
}
module.exports = { pendingWrites };
