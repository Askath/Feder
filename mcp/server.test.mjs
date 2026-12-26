import { parse } from 'yaml';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openLibrary } from '../electron/storage/notes.cjs';

function setup(t) {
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
  return { desktop, project, connect };
}

test('a plan survives concurrent desktop edits and an agent restart', async (t) => {
  const { desktop, project, connect } = setup(t);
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

test('fill-out-template can resume a reviewed search plan by reference alone', async (t) => {
  const skill = readFileSync('.agents/skills/fill-out-template/SKILL.md', 'utf8');
  const metadata = parse(skill.split('---')[1]);
  assert.equal(metadata.name, 'fill-out-template');
  assert.ok(metadata.description);
  const { desktop, project, connect } = setup(t);
  const agent = await connect();
  const { projectId } = (await agent('list_projects')).find((p) => p.name === project.name);
  const templates = await agent('list_templates', { projectId });
  const template = async (title) => {
    const source = templates.find((n) => n.title === title);
    return agent('read_template', { projectId: source.projectId, noteId: source.noteId });
  };
  const plan = await template('Implementation plan');
  const exploration = await template('Codebase exploration');
  assert.match(exploration.markdown, /## Source/);
  const create = (title, markdown) => agent('create_note', { projectId, title, markdown });
  const bug = await create('Reproduction', 'Select the second hit, then narrow the query.');
  const title = 'Search loses selection after filtering';
  const rough = await create(
    title,
    `---\ntags: [search]\nowner: "Dev" # keep\n---\n${title}\n[Bug](feder://${projectId}/${bug.noteId})`,
  );
  const ref = { projectId, noteId: rough.noteId };
  const context = await agent('read_note', { projectId, noteId: bug.noteId });
  const findings = await create(
    'Codebase exploration — Search',
    '## Source\nopen-note-dialog.ts\n' + context.markdown + '\nSelection uses requestedIndex.',
  );
  const draft =
    rough.markdown +
    `\n\n## Related notes\n[Exploration](feder://${projectId}/${findings.noteId})\n\n` +
    plan.markdown.slice(plan.markdown.indexOf('## Status'), plan.markdown.indexOf('## Outcome'));
  const save = (call, note, markdown) =>
    call('update_note', { ...ref, expectedRevision: note.revision, markdown });
  const review = await save(agent, rough, draft);
  assert.match(review.markdown, /State: draft/);
  const edited = review.markdown.replace('Phase 2', 'Phase 2 — Preserve keyboard focus');
  const local = desktop.saveNote({
    projectId: project.id,
    noteId: desktop.resolveNote(project.id, ref.noteId),
    expectedRevision: review.revision,
    markdown: edited,
  });
  const approved = await agent('read_note', ref);
  assert.equal(approved.markdown, local.markdown);
  const active = await save(
    agent,
    approved,
    approved.markdown
      .replace('State: draft', 'State: active')
      .replace(
        'Approval and agreed scope',
        `Approved revision ${approved.revision} — retain selection and focus`,
      ),
  );
  await save(
    agent,
    active,
    active.markdown
      .replace('State: active', 'State: paused')
      .replace('- [ ] **Phase 1**', '- [x] **Phase 1** Selection test passed.'),
  );
  const fresh = await connect();
  const paused = await fresh('read_note', ref);
  const next = paused.markdown.split('\n').find((line) => line.startsWith('- [ ] **Phase'));
  assert.match(next, /Phase 2 — Preserve keyboard focus/);
  const resumed = await save(
    fresh,
    paused,
    paused.markdown.replace('State: paused', 'State: active'),
  );
  const done = await save(
    fresh,
    resumed,
    resumed.markdown
      .replace('State: active', 'State: completed')
      .replace(next, next.replace('[ ]', '[x]')) +
      '\n## Outcome\nSelection retained. Focus check passed. No deviations or remaining work.',
  );
  assert.ok(done.markdown.startsWith(rough.markdown));
  assert.equal(done.noteId, rough.noteId);
  assert.match(done.markdown, /\[x\] \*\*Phase 2 — Preserve keyboard focus/);
  assert.equal(done.markdown.match(/Selection test passed/g)?.length, 1);
  assert.deepEqual(await fresh('read_note', ref), done);
  assert.deepEqual(await fresh('read_note', { projectId, noteId: findings.noteId }), findings);
  assert.deepEqual(await fresh('read_note', { projectId, noteId: bug.noteId }), bug);
  assert.deepEqual(await template('Implementation plan'), plan);
  assert.equal((await fresh('list_notes', { projectId })).length, 3);
});
