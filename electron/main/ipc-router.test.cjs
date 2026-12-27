const { test } = require('node:test');
const assert = require('node:assert/strict');
const { registerHandlers } = require('./ipc-router');

function setup(operation) {
  const handles = new Map();
  const events = new Map();
  const parent = {};
  const frame = {};
  const sender = { mainFrame: frame };
  const event = { senderFrame: frame, sender };
  const ipc = {
    handle: (name, fn) => handles.set(name, fn),
    on: (name, fn) => events.set(name, fn),
  };
  registerHandlers(
    ipc,
    (candidate) => (candidate === sender ? parent : null),
    {
      'open-note': operation,
      'save-note': operation,
      'export-user-css': operation,
      'pick-markdown': operation,
      'set-move-note-enabled': operation,
    },
    { 'ai-cancel': operation },
  );
  return { handles, events, event, parent };
}

test('rejects subframes, detached frames and unknown windows before dispatch', async () => {
  const { event, handles, events } = setup(() => assert.fail('must not dispatch'));
  for (const invalid of [
    { ...event, senderFrame: {} },
    { ...event, senderFrame: null },
    { ...event, sender: { mainFrame: event.senderFrame } },
  ]) {
    await assert.rejects(handles.get('pick-markdown')(invalid), /Window not found/);
    await assert.rejects(handles.get('export-user-css')(invalid, 'css'), /Window not found/);
    events.get('ai-cancel')(invalid);
  }
});

test('discards commands and requests from a detached main frame', async () => {
  const { event, handles, events } = setup(() => assert.fail('must not dispatch'));
  event.senderFrame.detached = true;
  await assert.rejects(handles.get('pick-markdown')(event), /Window not found/);
  events.get('ai-cancel')(event);
});

test('rejects malformed requests before effects and invalid results without reflecting data', async () => {
  let calls = 0;
  const { handles, event } = setup(() => {
    calls++;
    return { markdown: 'private draft' };
  });
  const open = handles.get('open-note');
  await assert.rejects(open(event, 'p'), /^Error: Invalid request for open-note$/);
  await assert.rejects(open(event, 'p', 12), /Invalid request/);
  assert.equal(calls, 0);
  await assert.rejects(open(event, 'p', 'n'), /^Error: Invalid response for open-note$/);
  assert.equal(calls, 1);
});

test('passes window context and validated arguments and drops malformed one-way messages', async () => {
  const calls = [];
  const { event, parent, handles, events } = setup((context, ...args) => {
    calls.push([context.window, context.event, ...args]);
  });
  await handles.get('set-move-note-enabled')(event, false);
  events.get('ai-cancel')(event, 'extra');
  events.get('ai-cancel')(event);
  assert.deepEqual(calls, [
    [parent, event, false],
    [parent, event],
  ]);
});

test('redacts internal failures while preserving public conflict messages', async () => {
  for (const [message, expected] of [
    ['ENOENT: /secret/notes.sqlite', 'Could not complete the request.'],
    ['REVISION_CONFLICT: Note revision conflict', 'REVISION_CONFLICT: Note revision conflict'],
  ]) {
    const { handles, event } = setup(async () => {
      throw Error(message);
    });
    await assert.rejects(handles.get('open-note')(event, 'p', 'n'), { message: expected });
  }
});

test('only sends a validated committed note ID to a saving renderer', async () => {
  const { CreationChanged } = require('./creation-changed.cjs');
  const id = '9870e3c2-df99-4f66-887a-740f17a459e9';
  const save = { projectId: 'p', title: 'New', markdown: 'body' };
  const { handles, event } = setup(() => {
    throw new CreationChanged(id);
  });
  await assert.rejects(handles.get('save-note')(event, save), {
    message: 'CREATION_CHANGED: ' + id,
  });
  await assert.rejects(handles.get('open-note')(event, 'p', 'n'), /Could not complete/);
  const invalid = setup(() => {
    throw new CreationChanged(id + ' private text');
  });
  await assert.rejects(invalid.handles.get('save-note')(invalid.event, save), /Could not complete/);
});
