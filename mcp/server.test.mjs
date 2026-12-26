import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openLibrary } from '../electron/storage/notes.cjs';

test('a plan survives concurrent desktop edits and an agent restart', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'feder-mcp-'));
  const desktop = openLibrary(root);
  t.after(() => {
    desktop.close();
    rmSync(root, { recursive: true, force: true });
  });
  const project = desktop.createProject('Work');
  async function connect() {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: ['mcp/server.mts', root] }),
    );
    t.after(() => client.close());
    return async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const text = result.content[0].text;
      if (result.isError) throw Error(text);
      return JSON.parse(text);
    };
  }
  const call = await connect();
  const projects = await call('list_projects');
  const { projectId } = projects.find((p) => p.name === 'Work');
  const other = projects.find((p) => p.name !== 'Work');
  const template = (await call('list_templates', { projectId })).find(
    (t) => t.title === 'Implementation plan',
  );
  const readTemplate = () =>
    call('read_template', { projectId: template.projectId, noteId: template.noteId });
  const source = await readTemplate();
  const create = (markdown) => call('create_note', { projectId, title: 'Plan', markdown });
  const context = await create('---\ntags: [search]\n---\nSelection');
  const plan = await create(source.markdown + '\nSee ' + context.noteId);
  const ref = { projectId, noteId: plan.noteId };
  assert.equal((await call('list_notes', { projectId })).length, 2);
  assert.deepEqual(await call('list_tags', { projectId }), ['search']);
  assert.ok(
    (await call('search_notes', { projectId, query: 'Selection' })).some(
      (n) => n.noteId === context.noteId,
    ),
  );
  await assert.rejects(call('read_note', { noteId: plan.noteId }));
  await assert.rejects(call('read_note', { ...ref, projectId: other.projectId }));
  const local = desktop
    .listNotes(project.id)
    .find((n) => desktop.readNote(project.id, n.id).markdown === plan.markdown);
  const key = { projectId: project.id, noteId: local.id };
  desktop.saveNote({ ...key, title: 'Renamed', expectedRevision: plan.revision });
  desktop.saveNote({
    ...key,
    markdown: plan.markdown + '\nRequirement',
    expectedRevision: plan.revision + 1,
  });
  await assert.rejects(
    call('update_note', { ...ref, markdown: 'stale', expectedRevision: plan.revision }),
    /conflict/,
  );
  const resume = await connect();
  const current = await resume('read_note', ref);
  assert.equal(current.title, 'Renamed');
  const update = { ...ref, markdown: current.markdown + '\nDone' };
  await assert.rejects(resume('update_note', update));
  await assert.rejects(
    resume('update_note', {
      ...update,
      projectId: other.projectId,
      expectedRevision: current.revision,
    }),
  );
  const result = await resume('update_note', { ...update, expectedRevision: current.revision });
  assert.equal(result.revision, current.revision + 1);
  assert.match(desktop.openNote(project.id, local.id).markdown, /Requirement\nDone$/);
  assert.deepEqual(await readTemplate(), source);
  assert.deepEqual(await call('read_note', { projectId, noteId: context.noteId }), context);
});
