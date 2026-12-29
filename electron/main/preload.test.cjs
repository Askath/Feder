const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

function loadBridge() {
  const ipcRenderer = new EventEmitter();
  let api;
  const contextBridge = {
    exposeInMainWorld(name, value) {
      assert.equal(name, 'electronAPI');
      api = value;
    },
  };
  runInNewContext(readFileSync(require.resolve('../preload/index.js'), 'utf8'), {
    crypto,
    process: { platform: 'linux' },
    require(name) {
      assert.equal(name, 'electron');
      return { contextBridge, ipcRenderer };
    },
  });
  return { api, ipcRenderer };
}

test('subscriptions hide Electron events and return independent, void disposers', () => {
  const { api, ipcRenderer } = loadBridge();
  for (const [method, channel, payload] of [
    ['onAIAction', 'ai-action', ['ask']],
    ['onIdentifiersCopied', 'identifiers-copied', []],
    ['onNoteArchiveRequested', 'note-archive-requested', ['project', 'note', 'archive']],
    ['onMoveNoteRequested', 'move-note-requested', ['note']],
    ['onDisableUserStyles', 'disable-user-css', []],
    ['onProjectMenuAvailable', 'project-menu-available', []],
    ['onOpenNoteRequested', 'open-note-requested', []],
    ['onImportAvailable', 'import-available', []],
  ]) {
    const calls = [];
    const subscribe = () => api[method]((...args) => calls.push(args));
    const first = subscribe();
    const second = subscribe();
    assert.equal(first(), undefined);
    first();
    ipcRenderer.emit(channel, {}, ...payload, 'extra');
    assert.deepEqual(calls, [payload]);
    second();
    assert.equal(ipcRenderer.listenerCount(channel), 0);
  }
});

test('overlapping previews stay isolated and detach on both success and failure', async () => {
  const { api, ipcRenderer } = loadBridge();
  const requests = [];
  ipcRenderer.invoke = (channel, request) => {
    const pending = Promise.withResolvers();
    requests.push({ channel, ...request, ...pending });
    return pending.promise;
  };
  const previews = [];
  const first = api.runAI({ mode: 'write' }, (text) => previews.push(['write', text]));
  const second = api.completeAI({}, (text) => previews.push(['complete', text]));
  const [write, complete] = requests;
  assert.equal(write.channel, 'ai-run');
  assert.equal(complete.channel, 'ai-complete');
  ipcRenderer.emit('ai-preview', {}, complete.streamId, 'partial');
  complete.reject(new Error('cancelled'));
  await assert.rejects(second, /cancelled/);
  ipcRenderer.emit('ai-preview', {}, complete.streamId, 'late');
  ipcRenderer.emit('ai-preview', {}, write.streamId, 'draft');
  write.resolve('done');
  assert.equal(await first, 'done');
  assert.deepEqual(previews, [
    ['complete', 'partial'],
    ['write', 'draft'],
  ]);
  assert.equal(ipcRenderer.listenerCount('ai-preview'), 0);
});
