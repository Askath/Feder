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
    assert.equal(messages[1].content, 'Text with one gap:\nThe next step is |CURSOR|.');
    assert.equal(
      require('./apple-completion').payload(messages, 'complete').prompt,
      messages[1].content,
    );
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
    assert.equal(
      messages[1].content,
      'Reference only:\nLaunch plan\nMay 12\n\nText with one gap:\nLaunch |CURSOR|',
    );
    return 'May 12';
  };
  assert.equal(await suggest(library, request, settings, null, remote), 'May 12');
  await assert.rejects(
    suggest(library, { ...request, projectId: 'other' }, settings, null, remote),
    /Project changed/,
  );
});

test('Apple runs all three features without credentials, keeps follow-ups and fails closed', async (t) => {
  const { mkdtemp, rm } = require('node:fs/promises');
  const path = require('node:path');
  const dir = await mkdtemp(path.join(require('node:os').tmpdir(), 'feder-ai-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const prepared = [];
  const apple = {
    prepare: (_, instructions) => prepared.push(instructions),
    available: async () => true,
    generate: async (_, messages, signal, mode) => {
      calls.push({ mode, messages });
      return 'Local response';
    },
  };
  const library = {
    getProjects: () => ({ lastProjectId: 'p' }),
    listNotes: () =>
      Array.from({ length: 12 }, (_, i) => ({ id: String(i), title: 'Launch ' + i })),
    searchNoteBodies: async () => [],
    readNote: () => ({ markdown: 'x'.repeat(10000) }),
  };
  const runtime = { app: { getPath: () => dir }, safeStorage: {} };
  const handlers = require('./ai').createAI(() => library, runtime, apple);
  const settings = { enabled: true, provider: 'apple', engine: 'apple', scope: 'note', key: '' };
  await handlers.save(settings);
  await assert.rejects(handlers.save({ ...settings, engine: 'api' }));
  const chat = {
    mode: 'ask',
    prompt: 'Who owns it?',
    projectId: 'p',
    history: [{ question: 'Launch date?', answer: 'Tuesday' }],
  };
  assert.equal(await handlers.run(chat), 'Local response');
  const { prompt } = require('./apple-completion').payload(calls[0].messages, 'ask');
  const data = JSON.parse(prompt);
  assert.equal(data.question, chat.prompt);
  assert.deepEqual(data.history, chat.history);
  assert.ok(data.notes.length && data.notes.reduce((n, x) => n + x.text.length, 0) <= 4000);
  const writing = { mode: 'write', prompt: 'Proofread', text: 'My draft' };
  assert.equal(await handlers.run(writing), 'Local response');
  assert.equal(
    await handlers.completeInline({ ...settings, prefix: 'The next step is ', suffix: '' }),
    'Local response',
  );
  assert.deepEqual(
    calls.map((c) => c.mode),
    ['ask', 'write', 'complete'],
  );
  assert.match((await handlers.run({ ...writing, text: 'x'.repeat(6000) })).error, /shorter/i);
  apple.generate = async () => {
    throw new Error('unavailable');
  };
  assert.match((await handlers.run(chat)).error, /Apple/);
  assert.deepEqual(prepared, [calls[2].messages[0].content]);
  await handlers.save({ ...settings, enabled: false });
  assert.equal(prepared.at(-1), null);
  assert.deepEqual(await handlers.run(chat), { error: 'AI is disabled.' });
});

test('switching to Apple preserves existing credentials only for their original provider', async (t) => {
  const { mkdtemp, rm, writeFile } = require('node:fs/promises');
  const path = require('node:path');
  const dir = await mkdtemp(path.join(require('node:os').tmpdir(), 'feder-ai-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(
    path.join(dir, 'ai.json'),
    JSON.stringify({ provider: 'openrouter', encrypted: 'test-ciphertext' }),
  );
  const handlers = require('./ai').createAI(
    () => null,
    { app: { getPath: () => dir }, safeStorage: {} },
    { available: async () => true },
  );
  const settings = { enabled: true, provider: 'apple', engine: 'off', scope: 'note', key: '' };
  await handlers.save(settings);
  const config = await handlers.provider();
  assert.equal(config.keyProvider, 'openrouter');
  assert.equal(config.encrypted, undefined);
  await assert.rejects(handlers.save({ ...settings, provider: 'openai' }), /key/);
  await handlers.save({ ...settings, provider: 'openrouter' });
  await handlers.save({ ...settings, provider: 'off' });
  assert.equal((await handlers.provider()).keyProvider, undefined);
});

test('language instructions apply to chat, edits and both completion engines', async () => {
  const { suggest } = require('./ai');
  const library = {
    getProjects: () => ({ lastProjectId: 'p' }),
    listNotes: () => [{ title: 'Launch', id: '1' }],
    searchNoteBodies: async () => [],
    readNote: () => ({ markdown: 'English context' }),
  };
  const german = (messages) => {
    assert.match(messages[0].content, /^The person's locale is de_DE\. You MUST respond in German/);
    return Promise.resolve('weiter');
  };
  await german(
    await messagesFor(library, { mode: 'ask', prompt: 'Wann?', projectId: 'p' }, true, 'de_DE'),
  );
  await german(
    await messagesFor(
      null,
      { mode: 'write', prompt: 'Proofread', text: 'Guten Tag' },
      false,
      'de_DE',
    ),
  );
  const request = { prefix: 'Wir machen ', suffix: '', projectId: 'p' };
  for (const engine of ['apple', 'api']) {
    assert.equal(
      await suggest(
        library,
        request,
        { engine, scope: 'project', language: 'de_DE' },
        german,
        german,
      ),
      'weiter',
    );
  }
  await suggest(null, request, { engine: 'api', scope: 'note' }, null, async (messages) => {
    assert.match(messages[0].content, /language of the sentence at the cursor/);
    return 'weiter';
  });
});

test('inline generation returns just the gap or nothing for echoed notes', async () => {
  const { suggest } = require('./ai');
  for (const engine of ['apple', 'api']) {
    for (const [prefix, suffix, output, expected] of [
      ['Das ist wirklich ', '', 'Das ist wirklich. # Another document\\n\\nPrivate text', ''],
      ['Das ist wirklich', '', 'Das ist wirklich', ''],
      ['Das ist wirklich ', '', 'Das ist wirklich.', ''],
      ['Vorher.\nDas ist wirklich ', '', 'das ist wirklich schön.', 'schön.'],
      ['Vorher.\nDas ist wirklich', '', 'ist wirklich schön.', ' schön.'],
      ['Wir prüfen ', ' morgen.', 'Wir prüfen den Plan morgen.', 'den Plan'],
      ['Wir prüfen ', ' morgen.', 'den Plan morgen', 'den Plan'],
      ['Wir sehen ', ' an', 'den Plan', 'den Plan'],
      ['Wir prüfen ', '.', 'den Plan.', 'den Plan'],
      ['Das ist wun', '', 'wunderbar', 'derbar'],
      ['Das ist ', '', 'schön\\n\\nWeitere Notizen', ''],
      ['Das ist ', '', 'schön. # Another note', ''],
      ['Das ist ', '', '{"prefix":"Das ist "}', ''],
      ['Das ist ', '', 'a'.repeat(160), ''],
    ]) {
      const generate = async () => output;
      assert.equal(
        await suggest(null, { prefix, suffix }, { engine, scope: 'note' }, generate, generate),
        expected,
        engine + ' ' + output,
      );
    }
  }
});

test('inline spacing distinguishes a completed word from a new word', () => {
  const { inlineFill } = require('./inline-fill');
  for (const [prefix, suffix, output, expected] of [
    ['Ich bin echt', '', 'müde nach dem langen Tag.', ' müde nach dem langen Tag.'],
    ['Ich bin echt ', '', '  müde nach dem langen Tag.', 'müde nach dem langen Tag.'],
    ['Ich bin mü', '', 'müde nach dem langen Tag.', 'de nach dem langen Tag.'],
    ['Ich bin mü', '', 'Ich bin müde nach dem langen Tag.', 'de nach dem langen Tag.'],
    ['Das ist wun', 'bar.', 'wunderbar.', 'der'],
    ['Wir planen,', '', 'am Freitag zu starten.', ' am Freitag zu starten.'],
    ['Wir planen', '', '.', '.'],
    ['Hier steht (', '', 'ein kurzer Satz)', 'ein kurzer Satz)'],
    ['This is', '', ' interesting to me', ' interesting to me'],
    ['This is', '', ' issued this week', ' issued this week'],
    ['This is ', 'today.', 'a good idea', 'a good idea '],
    ['This is ', ' today.', 'a good idea', 'a good idea'],
    ['This is ', '.', 'a good idea.', 'a good idea'],
    ['今日は', '', '晴れです。', '晴れです。'],
    ['The new docu', '', 'document is ready', 'ment is ready'],
    ['A document. The new docu', '', 'ment is ready', 'ment is ready'],
    ['Wir sind ', '', '<gleich zu Hause>', 'gleich zu Hause'],
    ['Wir sind', '', '\\<gleich zu Hause>', ' gleich zu Hause'],
    ['Wir sind ', '', '\\<gleich zu Hause\\>', 'gleich zu Hause'],
    ['Wir sind ', '', '<FILL>', ''],
    ['Wir sind ', '', '|CURSOR|', ''],
    ['Wir sind ', '', '<b>gleich</b>', ''],
    ['Wir sind ', '', '<gleich zu Hause', ''],
    ['Es ist wun', '', '<wunderbar warm heute>', 'derbar warm heute'],
  ])
    assert.equal(
      inlineFill(output, prefix, suffix, []),
      expected,
      JSON.stringify({ prefix, suffix, output }),
    );
});

test('a fresh inline request cancels stale generation without waiting for it', async (t) => {
  const { mkdtemp, rm } = require('node:fs/promises');
  const path = require('node:path');
  const dir = await mkdtemp(path.join(require('node:os').tmpdir(), 'feder-ai-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const started = Promise.withResolvers();
  const apple = {
    generate: async (_, messages, signal) => {
      if (messages[1].content.includes('first')) {
        started.resolve(signal);
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        );
      }
      return 'a short useful phrase';
    },
  };
  const handlers = require('./ai').createAI(() => null, { app: { getPath: () => dir } }, apple);
  const options = { provider: 'apple', engine: 'apple', enabled: true, key: '', scope: 'note' };
  await handlers.save(options);
  const complete = (prefix) => handlers.completeInline({ ...options, prefix, suffix: '' });
  const stale = complete('first ');
  const signal = await started.promise;
  assert.equal(await complete('second '), 'a short useful phrase');
  assert.equal(signal.aborted, true);
  assert.equal(await stale, '');
});

test('Apple helper stays warm, streams snapshots and ignores cancelled replies', async (t) => {
  const { PassThrough } = require('node:stream');
  const { EventEmitter } = require('node:events');
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: () => child.emit('exit'),
  });
  const commands = [];
  child.stdin.on('data', (data) => commands.push(JSON.parse(data)));
  let launches = 0;
  const worker = require('./apple-completion').createWorker(() => {
    launches++;
    return child;
  });
  t.after(() => worker.stop());
  worker.warm('instructions');
  assert.deepEqual(commands[0], { instructions: 'instructions' });
  const controller = new AbortController();
  const updates = [];
  const request = { instructions: 'instructions', prompt: 'private note' };
  const first = worker.generate(request, controller.signal, (text) => updates.push(text));
  const reply = (id, text, done = false) =>
    child.stdout.write(JSON.stringify({ id, text, done }) + '\n');
  reply(commands[1].id, 'müde nach');
  controller.abort();
  await assert.rejects(first);
  const second = worker.generate(request, new AbortController().signal, (text) =>
    updates.push(text),
  );
  const id = commands.at(-1).id;
  reply(commands[1].id, 'obsolete', true);
  reply(id, 'another');
  reply(id, 'another phrase', true);
  assert.equal(await second, 'another phrase');
  assert.deepEqual(updates, ['müde nach', 'another']);
  assert.equal(launches, 1);
});

test('Apple previews apply the fill guards and wait for complete words', async () => {
  const previews = [];
  const result = await require('./ai').suggest(
    null,
    { prefix: 'Ich bin mü', suffix: '' },
    { engine: 'apple', scope: 'note' },
    async (_, preview) => {
      preview('Ich bin');
      preview('Ich bin mü');
      preview('mü');
      preview('müde nach');
      preview('<foobar');
      return 'müde nach dem langen Tag.';
    },
    null,
    (text) => previews.push(text),
  );
  assert.deepEqual(previews, ['de']);
  assert.equal(result, 'de nach dem langen Tag.');
});

test('OpenRouter streams split UTF-8 SSE events and rejects interrupted edits', async () => {
  const event = (content, finish_reason = null) =>
    'data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason }] }) + '\r\n\r\n';
  const ask = (end, preview) =>
    complete(
      'openrouter',
      'test',
      [],
      async (_, options) => {
        assert.equal(JSON.parse(options.body).stream, true);
        const bytes = Buffer.from(
          ': OPENROUTER PROCESSING\n\n' + event('Für') + event(' dich') + end,
        );
        return new Response(
          new ReadableStream({
            start(controller) {
              for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
              controller.close();
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        );
      },
      false,
      undefined,
      preview,
    );
  const updates = [];
  const done = 'data: [DONE]\n\n';
  assert.equal(await ask(event('!', 'stop') + done, (text) => updates.push(text)), 'Für dich!');
  assert.deepEqual(updates, ['Für', 'Für dich', 'Für dich!']);
  const stopped = event('!', 'stop');
  const usage =
    'data: {"choices":[{"delta":{},"finish_reason":null}],"usage":{"total_tokens":12}}\n\n';
  assert.equal(await ask(stopped + usage + event('', 'stop') + done, () => {}), 'Für dich!');
  await assert.rejects(
    ask(stopped + event('extra') + done, () => {}),
    { reason: 'data-after-stop' },
  );
  await assert.rejects(
    ask(stopped + event('', 'length') + done, () => {}),
    { reason: 'token-limit' },
  );
  for (const end of [
    event('', 'length') + done,
    event('', 'stop'),
    done,
    'data: {"error":{}}\n\n' + done,
  ])
    await assert.rejects(
      ask(end, () => {}),
      /incomplete/,
    );
});

test('Apple long responses stream independently of inline completions', async () => {
  const { PassThrough } = require('node:stream');
  const { EventEmitter } = require('node:events');
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: () => {},
  });
  const worker = require('./apple-completion').createWorker(() => child);
  const parts = [];
  child.stdin.on('data', (data) => {
    const { id } = JSON.parse(data);
    for (const [text, done] of [
      ['Erste', false],
      ['Erste\nZeile', true],
    ])
      child.stdout.write(JSON.stringify({ id, text, done }) + '\n');
  });
  const result = await worker.generate(
    { instructions: 'Rewrite', prompt: 'Text', inline: false },
    new AbortController().signal,
    (text) => parts.push(text),
  );
  worker.stop();
  assert.equal(result, 'Erste\nZeile');
  assert.deepEqual(parts, ['Erste']);
});

test('OpenRouter inline returns only the final filtered suggestion', async (t) => {
  const { mkdtemp, rm, writeFile } = require('node:fs/promises');
  const path = require('node:path');
  const dir = await mkdtemp(path.join(require('node:os').tmpdir(), 'feder-inline-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const settings = {
    enabled: true,
    provider: 'openrouter',
    engine: 'api',
    scope: 'note',
    encrypted: 'dGVzdA==',
  };
  await writeFile(path.join(dir, 'ai.json'), JSON.stringify(settings));
  const handlers = require('./ai').createAI(() => null, {
    app: { getPath: () => dir },
    safeStorage: {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => 'mock',
      decryptStringAsync: async () => ({ result: 'test' }),
    },
  });
  let body;
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    body = JSON.parse(options.body);
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: 'Ich bin müde nach dem Tag.' } }],
    });
  });
  const updates = [];
  const result = await handlers.completeInline(
    { ...settings, prefix: 'Ich bin mü', suffix: '' },
    (text) => updates.push(text),
  );
  assert.equal(body.stream, undefined);
  assert.equal(body.max_tokens, 128);
  assert.deepEqual(body.stop, ['\n']);
  assert.deepEqual(updates, []);
  assert.equal(result, 'de nach dem Tag.');

  const { startLogging } = require('./logs');
  startLogging(dir, '1.0');
  globalThis.fetch.mock.mockImplementation(
    async () => new Response('private response', { status: 429 }),
  );
  await handlers.completeInline({ ...settings, prefix: 'private draft', suffix: '' });
  const read = (file) => require('node:fs').readFileSync(path.join(dir, file), 'utf8');
  globalThis.fetch.mock.mockImplementation(async () =>
    Response.json({ choices: [{ finish_reason: 'length', message: { content: 'private' } }] }),
  );
  const capped = await handlers.completeInline({
    ...settings,
    prefix: 'private draft',
    suffix: '',
  });
  assert.equal(capped, '');
  const log = read('ai.log');
  const entries = log
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  for (const entry of [...entries, JSON.parse(read('application.log'))]) {
    assert.match(entry.localTime, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/);
    assert.equal(new Date(entry.localTime.replace(' ', 'T')).toISOString(), entry.time);
  }
  for (const entry of entries)
    assert.ok(Number.isInteger(entry.durationMs) && entry.durationMs >= 0);
  assert.match(log, /incomplete.*token-limit/);
  assert.match(log, /inline.*openrouter.*gpt-4o-mini.*429/);
  assert.doesNotMatch(log, /private|test|dGVzdA==/);
  assert.match(read('application.log'), /startup/);
  assert.doesNotMatch(read('application.log'), /openrouter/);
});

test('aborting during retrieval stops further searches and reads', async () => {
  const controller = new AbortController();
  let searches = 0;
  let reads = 0;
  const library = {
    getProjects: () => ({ lastProjectId: 'p' }),
    listNotes: () => [{ id: 'n', title: 'Title' }],
    searchNoteBodies: async () => {
      searches++;
      controller.abort();
      return [];
    },
    readNote: () => {
      reads++;
      return { markdown: 'Text' };
    },
  };
  await assert.rejects(
    messagesFor(
      library,
      { mode: 'ask', projectId: 'p', prompt: 'one two three' },
      false,
      'auto',
      controller.signal,
    ),
    { name: 'AbortError' },
  );
  assert.equal(searches, 1);
  assert.equal(reads, 0);
});

test('the final excerpt retains the full term when it just fits', () => {
  const { clipExcerpt } = require('./project-excerpts.cjs');
  assert.equal(clipExcerpt('xxxxneedleyyyy', ['needle'], 6), 'needle');
  assert.equal(clipExcerpt('xxxxNeedleyyyy', ['needle'], 7), 'xNeedle');
  assert.equal(clipExcerpt('xxxxneedleyyyy', ['needle'], 3), 'nee');
});

test('inline diagnostics distinguish truncated, refused, empty and interrupted responses', async () => {
  for (const [choice, reason] of [
    [{ finish_reason: 'length' }, 'token-limit'],
    [{ finish_reason: 'content_filter' }, 'content-filter'],
    [{ finish_reason: 'stop', message: { refusal: 'private' } }, 'refusal'],
    [{ finish_reason: 'stop', message: { content: '' } }, 'empty-response'],
    [{ finish_reason: 'private' }, 'unexpected-finish'],
    [{ message: { content: 'private' } }, 'missing-stop'],
  ]) {
    const fetcher = async () => Response.json({ choices: [choice] });
    await assert.rejects(
      complete('openrouter', 'test', [], fetcher, true, undefined, () => {}),
      { reason },
    );
  }
});
