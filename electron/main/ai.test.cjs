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
