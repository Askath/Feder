import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { expect, launchElectron, test } from '../../fixtures';
import { EditorPage } from '../../pages/editor-page';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

const note = z.object({
  noteId: z.string(),
  revision: z.number(),
  markdown: z.string(),
});

async function connect(dataDir: string) {
  const client = new Client({ name: 'desktop-test', version: '1' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: ['mcp/server.mts', dataDir] }),
  );
  return client;
}

async function createPlan(client: Client, markdown: string) {
  const projects = await client.callTool({ name: 'list_projects', arguments: {} });
  const { items } = z
    .object({ items: z.array(z.object({ projectId: z.string() })).length(1) })
    .parse(projects.structuredContent);
  const { projectId } = items[0];
  const result = await client.callTool({
    name: 'create_note',
    arguments: { projectId, title: 'Field plan', markdown },
  });
  const { noteId, revision } = note.parse(result.structuredContent);
  return { projectId, noteId, expectedRevision: revision };
}

test('updates body matches in an open search as MCP adds and patches a note', async ({
  dataDir,
  editorPage,
  window,
}) => {
  await expect(editorPage.project).toHaveText('Default project');
  await editorPage.editor.press('ControlOrMeta+o');
  const dialog = window.getByRole('dialog', { name: 'Open note' });
  const search = dialog.getByRole('combobox');
  await search.fill('kingfisher');
  const empty = dialog.getByText('No matching notes.');
  await expect(empty).toBeVisible();

  const client = await connect(dataDir);
  try {
    const ref = await createPlan(client, 'Observe the kingfisher');
    const option = dialog.getByRole('option', { name: /Field plan/ });
    await expect(option).toBeVisible();
    const patch = await client.callTool({
      name: 'patch_note',
      arguments: { ...ref, find: 'kingfisher', replacement: 'osprey' },
    });
    expect(patch.isError).toBeFalsy();
    await expect(empty).toBeVisible();
    await expect(search).toHaveValue('kingfisher');
    await expect(search).toBeFocused();
    await search.fill('osprey');
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await expectNoAccessibilityViolations(window);
    await search.press('Enter');
    await expect(editorPage.editor).toContainText('Observe the osprey');
    await expect(editorPage.editor).toContainText('note_id: ' + ref.noteId);
  } finally {
    await client.close();
  }
});

async function savePlanAndQuit(dataDir: string) {
  const app = await launchElectron(dataDir);
  try {
    const window = await app.firstWindow();
    const { editor, saveDialog } = new EditorPage(window);
    await editor.fill('# Spring\n\nVisit the lake');
    await editor.press('ControlOrMeta+s');
    await saveDialog.getByLabel('Note title').fill('Field plan');
    await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(window.getByRole('heading', { name: 'Field plan' })).toBeVisible();
    await expect(editor).toContainText('note_id: ');
    const markdown = await editor.innerText();
    return {
      projectId: z.string().parse(/project_id: (p[a-f0-9]{12})/.exec(markdown)?.[1]),
      noteId: z.string().parse(/note_id: (n[a-f0-9]{12})/.exec(markdown)?.[1]),
    };
  } finally {
    await app.close();
  }
}

test('reopens the latest MCP revision after restart and saves back to the same note', async ({
  dataDir,
}) => {
  const ref = await savePlanAndQuit(dataDir);
  const client = await connect(dataDir);
  try {
    const read = async () => {
      const result = await client.callTool({ name: 'read_note', arguments: ref });
      return note.parse(result.structuredContent);
    };
    const original = await read();
    const patch = await client.callTool({
      name: 'patch_note',
      arguments: {
        ...ref,
        expectedRevision: original.revision,
        edits: [
          { find: 'Spring', replacement: 'Summer' },
          { find: 'lake', replacement: 'river' },
        ],
      },
    });
    const updated = note.parse(patch.structuredContent);
    const second = await launchElectron(dataDir);
    try {
      const window = await second.firstWindow();
      const { editor } = new EditorPage(window);
      await expect(editor).toContainText('Visit the river');
      await expect(window.getByRole('heading', { name: 'Summer' })).toBeVisible();
      await editor.fill(updated.markdown + ' at noon');
      await expect(editor).toContainText('Visit the river at noon');
      await expect(window.getByRole('main').getByText('Unsaved changes')).toBeVisible();
      await editor.press('ControlOrMeta+s');
      await expect(window.getByRole('main').getByText('Unsaved changes')).toBeHidden();
      expect(await read()).toEqual({
        noteId: ref.noteId,
        revision: updated.revision + 1,
        markdown: updated.markdown + ' at noon',
      });
    } finally {
      await second.close();
    }
  } finally {
    await client.close();
  }
});
