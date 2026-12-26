const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { test } = require('node:test');
const { DialogRuns } = require('./dialog-runs');

test('only the latest dialog for each sender is cancellable', async () => {
  const runs = new DialogRuns();
  const a = new EventEmitter();
  const b = new EventEmitter();
  const pending = (signal) => once(signal, 'abort');
  const first = runs.run(a, pending);
  const other = runs.run(b, pending);
  let replacement;
  const second = runs.run(a, (signal) => {
    replacement = signal;
    return pending(signal);
  });
  await first;
  assert.equal(a.listenerCount('destroyed'), 1);
  assert.equal(replacement.aborted, false);
  b.emit('destroyed');
  await other;
  assert.equal(replacement.aborted, false);
  runs.cancel(a);
  await second;
  assert.equal(a.listenerCount('destroyed'), 0);
});

test('successful and failed dialog runs remove their destruction listeners', async () => {
  const runs = new DialogRuns();
  const sender = new EventEmitter();
  assert.equal(await runs.run(sender, async () => 'done'), 'done');
  await assert.rejects(
    runs.run(sender, () => {
      throw new Error('Failed to start');
    }),
    /Failed to start/,
  );
  assert.equal(sender.listenerCount('destroyed'), 0);
});
