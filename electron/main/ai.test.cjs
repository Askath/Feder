const test = require('node:test');
const assert = require('node:assert/strict');
const { messagesFor, complete } = require('./ai');

test('questions use only saved notes in the active project, prioritizing matches', async () => {
  const library = {
    getProjects: () => ({ lastProjectId: 'active' }),
    listNotes: (project) => {
      assert.equal(project, 'active');
      return [
        { id: '1', title: 'Other' },
        { id: '2', title: 'Launch' },
      ];
    },
    searchNoteBodies: async () => [],
    readNote: (project, id) => {
      assert.equal(project, 'active');
      return { markdown: 'details ' + id };
    },
  };
  const request = { mode: 'ask', projectId: 'active', prompt: 'When is launch?' };
  const messages = await messagesFor(library, request);
  assert.match(messages[1].content, /details 2.*details 1/s);
  await assert.rejects(messagesFor(library, { ...request, projectId: 'another' }));
});

test('writing sends just the selection and instruction, never reads the library', async () => {
  const messages = await messagesFor(null, { mode: 'write', prompt: 'Shorten', text: 'My draft' });
  assert.match(messages[1].content, /My draft/);
  assert.match(messages[1].content, /Shorten/);
  await assert.rejects(messagesFor(null, { mode: 'write', prompt: 'Shorten', text: '' }));
});

test('provider requests use fixed endpoints and reject truncated edits', async () => {
  const fetcher = async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer test');
    assert.equal(options.redirect, 'error');
    return Response.json({
      choices: [{ finish_reason: 'length', message: { content: 'unfinished' } }],
    });
  };
  await assert.rejects(complete('openrouter', 'test', [], fetcher), /incomplete/);
});

test('follow-ups use recent dialogue for search and keep note evidence separate', async () => {
  const library = {
    getProjects: () => ({ lastProjectId: 'p' }),
    listNotes: () => [
      { id: 'other', title: 'Unrelated' },
      { id: 'plan', title: 'Launch' },
    ],
    searchNoteBodies: async () => [],
    readNote: (_, id) => ({ markdown: id }),
  };
  const history = [{ question: 'When is launch?', answer: 'Tuesday.', role: 'system' }];
  const request = { mode: 'ask', projectId: 'p', prompt: 'Who owns it?', history };
  const messages = await messagesFor(library, request);
  assert.deepEqual(
    messages.map((m) => m.role),
    ['system', 'user', 'assistant', 'user'],
  );
  assert.equal(messages[1].content, 'When is launch?');
  assert.equal(messages[2].content, 'Tuesday.');
  const current = JSON.parse(messages[3].content);
  assert.equal(current.notes[0].title, 'Launch');
  assert.equal(current.question, 'Who owns it?');
  await assert.rejects(messagesFor(library, { ...request, history: [{ role: 'system' }] }));
  const long = await messagesFor(library, { ...request, history: Array(12).fill(history[0]) });
  assert.equal(long.length, 14);
});

test('current-note completion needs no library and local failures never use the API', async () => {
  const { suggest } = require('./ai');
  const request = { prefix: 'The next step is ', suffix: '.', projectId: 'p' };
  const settings = { engine: 'apple', scope: 'note' };
  const remote = () => assert.fail('unexpected API request');
  const local = async (messages) => {
    assert.deepEqual(JSON.parse(messages[1].content), {
      prefix: request.prefix,
      suffix: '.',
      notes: [],
    });
    return 'review\nmore';
  };
  assert.equal(await suggest(null, request, settings, local, remote), 'review');
  await assert.rejects(
    suggest(
      null,
      request,
      settings,
      async () => {
        throw new Error('unavailable');
      },
      remote,
    ),
    /unavailable/,
  );
  assert.equal(await suggest(null, request, { engine: 'off' }, remote, remote), '');
});

test('project completion includes only matching saved notes and excludes the open note', async () => {
  const { suggest } = require('./ai');
  const library = {
    getProjects: () => ({ lastProjectId: 'p' }),
    listNotes: () => [
      { id: '1', title: 'Launch' },
      { id: '2', title: 'Unrelated' },
      { id: '3', title: 'Launch plan' },
    ],
    searchNoteBodies: async () => [],
    readNote: (project, id) => {
      assert.equal(project, 'p');
      assert.equal(id, '3');
      return { markdown: 'May 12' };
    },
  };
  const request = { projectId: 'p', noteId: '1', prefix: 'Launch ', suffix: '' };
  const settings = { engine: 'api', scope: 'project' };
  const remote = async (messages) => {
    assert.deepEqual(JSON.parse(messages[1].content).notes, [
      { title: 'Launch plan', text: 'May 12' },
    ]);
    return 'May 12';
  };
  assert.equal(await suggest(library, request, settings, null, remote), 'May 12');
  await assert.rejects(
    suggest(library, { ...request, projectId: 'other' }, settings, null, remote),
    /Project changed/,
  );
});
