import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { mcpTransport } from '../../utils/mcp';
import { z } from 'zod';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('saves Markdown on first and subsequent shortcuts', async ({ app, window, editorPage }) => {
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => {
      throw new Error('Native dialog must not open');
    };
  });
  const editor = editorPage.editor;
  await editor.fill('# First');
  await editor.press('ControlOrMeta+s');
  const modal = editorPage.saveDialog;
  await expect(modal).toBeVisible();
  const box = await modal.boundingBox();
  const viewport = await window.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect(box).not.toBeNull();
  expect(Math.abs(box!.x + box!.width / 2 - viewport.width / 2)).toBeLessThan(2);
  expect(Math.abs(box!.y + box!.height / 2 - viewport.height / 2)).toBeLessThan(2);
  await expectNoAccessibilityViolations(window);
  await modal.getByLabel('Note title').fill('Note');
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
  const note = window
    .getByRole('complementary', { name: 'Project explorer' })
    .getByRole('button', { name: /^Note/ });
  await expect(note).toHaveAttribute('aria-current', 'true');
  await editor.fill('# Second');
  await editor.press('ControlOrMeta+s');
  await expect(window.getByRole('main').getByText('Unsaved changes')).toBeHidden();
  await window.getByRole('button', { name: 'Toggle sidebar' }).click();
  await editorPage.newNote.click();
  await expect(editor).toBeEmpty();
  await note.press('Enter');
  await expect(editor).toContainText('# Second');
});

test('preserves edits when saving is canceled or fails', async ({
  app,
  window,
  dataDir,
  editorPage,
}) => {
  const invalidDirectory = join(dataDir, 'file');
  await writeFile(invalidDirectory, 'not a directory');
  await app.evaluate(({ app }, userData) => app.setPath('userData', userData), invalidDirectory);
  const editor = editorPage.editor;
  await editor.fill('Unsaved text');
  await editor.press('ControlOrMeta+s');
  const modal = editorPage.saveDialog;
  await modal.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toContainText('Unsaved text');
  await expect(editor).toBeFocused();
  await editor.press('ControlOrMeta+s');
  await modal.press('Escape');
  await expect(modal).not.toBeVisible();
  await expect(editor).toBeFocused();
  await editor.press('ControlOrMeta+s');
  await modal.getByLabel('Note title').fill('Note');
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('alert')).toContainText('Could not save');
  await window.screenshot({ path: test.info().outputPath('error.png') });
  await expect(editor).toBeFocused();
  await expectNoAccessibilityViolations(window);
  await window.getByRole('button', { name: 'Dismiss error' }).click();
  await expect(window.getByRole('alert')).toHaveCount(0);
  await expect(editor).toBeFocused();
  await expect(editor).toContainText('Unsaved text');
});

test('autosaves edits made during the first save without another keystroke', async ({
  app,
  window,
  editorPage,
}) => {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('save-note');
    ipcMain.handle(
      'save-note',
      async (_event, request: { noteId?: string; expectedRevision?: number; markdown: string }) => {
        if (!request.noteId) await new Promise((resolve) => setTimeout(resolve, 500));
        const revision = (request.expectedRevision ?? 0) + 1;
        if (
          revision === 2 &&
          (request.noteId !== 'saved' || request.markdown !== 'Changed during save')
        )
          throw Error('Incorrect update');
        return {
          id: 'saved',
          projectId: 'default',
          notebookId: 'default',
          title: 'Note',
          revision,
          updatedAt: 0,
          tags: [],
          markdown: request.markdown,
        };
      },
    );
  });
  const editor = editorPage.editor;
  await expect(editorPage.project).toHaveText('Default project');
  await editor.fill('First');
  await editor.press('ControlOrMeta+s');
  const modal = editorPage.saveDialog;
  await modal.getByLabel('Note title').fill('Note');
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
  await editor.fill('Changed during save');
  await expect(window.getByRole('heading', { name: 'Note', exact: true })).toBeVisible();
  await expect(window.getByRole('main').getByText('Unsaved changes')).toBeVisible();
  await expect(editor).toContainText('Changed during save');
  await expect(window.getByText('Saved locally')).toBeVisible();
});

test('preserves Markdown through view and theme changes, save and reopen', async ({
  editorPage,
  window,
}) => {
  const { editor, saveDialog, newNote } = editorPage;
  const lines = [
    '---',
    'tags: [travel, ideas]',
    '---',
    '',
    '# Café at dawn',
    '',
    'First line  ',
    'second line',
    '',
    '- [ ] Pack',
  ];
  await editor.fill(lines.join('\n'));
  const preview = window.getByRole('region', { name: 'Markdown preview' });
  await expect(preview.getByRole('heading', { name: 'Café at dawn' })).toBeVisible();
  const views = window.getByRole('group', { name: 'Editor view' });
  await views.getByRole('button', { name: 'Preview only' }).click();
  await expect(editor).toBeHidden();
  await window.getByRole('button', { name: 'Dark mode' }).click();
  await expect(window.locator('html')).toHaveAttribute('data-theme', 'light');
  await views.getByRole('button', { name: 'Side-by-side' }).click();
  await expect(window.getByRole('main').getByText('Unsaved changes')).toBeVisible();
  await editor.press('ControlOrMeta+s');
  await saveDialog.getByLabel('Note title').fill('Route journal');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('heading', { name: 'Route journal', exact: true })).toBeVisible();
  await newNote.click();
  await expect(editor).toBeEmpty();
  await editor.press('ControlOrMeta+o');
  const dialog = window.getByRole('dialog', { name: 'Open note' });
  await dialog.getByRole('combobox').fill('Route journal');
  await dialog.getByRole('option', { name: /Route journal/ }).click();
  await expect(preview.getByRole('heading', { name: 'Café at dawn' })).toBeVisible();
  // Compare each line exactly, including the two spaces that encode a hard break.
  await expect
    .poll(() => editor.locator('.cm-line').allTextContents())
    .toEqual([
      '---',
      expect.stringMatching(/^project_id: p[a-f0-9]{12}$/),
      expect.stringMatching(/^note_id: n[a-f0-9]{12}$/),
      ...lines.slice(1),
    ]);
});

test('refreshes clean notes and offers to recover dirty edits', async ({
  window,
  editorPage,
  dataDir,
}) => {
  const { editor, saveDialog } = editorPage;
  await editor.fill('Plan');
  await editor.press('ControlOrMeta+s');
  await saveDialog.getByLabel('Note title').fill('Agent plan');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('heading', { name: 'Agent plan' })).toBeVisible();
  const client = new Client({ name: 'desktop-test', version: '1' });
  await client.connect(mcpTransport(dataDir));
  try {
    const original = await editor.innerText();
    const ref = {
      projectId: /project_id: (p\w+)/.exec(original)?.[1],
      noteId: /note_id: (n\w+)/.exec(original)?.[1],
    };
    const read = async () => {
      const result = await client.callTool({ name: 'read_note', arguments: ref });
      const [{ text }] = z.array(z.object({ text: z.string() })).parse(result.content);
      return z.object({ markdown: z.string(), revision: z.number() }).parse(JSON.parse(text));
    };
    const write = (expectedRevision: number, markdown: string) =>
      client.callTool({ name: 'update_note', arguments: { ...ref, expectedRevision, markdown } });
    const first = await read();
    await editor.fill('Developer requirement');
    await editor.press('ControlOrMeta+s');
    await expect(window.getByRole('main').getByText('Unsaved changes')).toBeHidden();
    expect((await write(first.revision, 'Stale')).isError).toBe(true);
    const latest = await read();
    expect(latest.markdown).toContain('Developer requirement');
    expect((await write(latest.revision, latest.markdown + '\n\n# Progress')).isError).toBeFalsy();
    const addition = editor.locator('.cm-remote-addition');
    await expect(addition).toContainText('Progress');
    await expect(addition).toHaveCSS('box-shadow', 'none');
    const highlight = window.locator('app-preview .remote-addition');
    await expect(highlight).toHaveText('Progress');
    const color = await addition.evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(color).not.toBe('rgba(0, 0, 0, 0)');
    await expect(highlight).toHaveCSS('background-color', color);
    await window.screenshot({ path: test.info().outputPath('remote-addition.png') });
    await expectNoAccessibilityViolations(window);
    await expect(
      window
        .getByRole('region', { name: 'Markdown preview' })
        .getByRole('heading', { name: 'Progress' }),
    ).toBeVisible();
    const imageData =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const attached = await client.callTool({
      name: 'attach_image',
      arguments: {
        ...ref,
        expectedRevision: (await read()).revision,
        alt: 'Diagram',
        data: imageData,
      },
    });
    expect(attached.isError).toBeFalsy();
    await expect(window.getByRole('img', { name: 'Diagram' })).toBeVisible();
    const originalImage = /attachment\/([a-f0-9-]+)/.exec((await read()).markdown)?.[1];
    expect(originalImage).toBeTruthy();
    await editor.fill((await read()).markdown + '\nLocal requirement');
    expect((await write((await read()).revision, 'Remote')).isError).toBeFalsy();
    const conflict = window.getByRole('dialog', { name: 'Save conflict' });
    await expect(conflict).toBeVisible();
    await expectNoAccessibilityViolations(window);
    await conflict.getByRole('button', { name: 'Save a copy' }).click();
    await expect(editor).toContainText('Local requirement');
    await expect(window.getByRole('heading', { name: 'Agent plan (copy)' })).toBeVisible();
    expect((await read()).markdown).toContain('Remote');
    await expect(editor).not.toContainText('attachment/' + originalImage);
    await expect(editor).not.toContainText('note_id: ' + ref.noteId);
    const copyMarkdown = await editor.innerText();
    const copyNoteId = /note_id: (n\w+)/.exec(copyMarkdown)?.[1];
    const copyImage = /attachment\/([a-f0-9-]+)/.exec(copyMarkdown)?.[1];
    expect(copyNoteId).toBeTruthy();
    expect(copyNoteId).not.toBe(ref.noteId);
    expect(copyImage).toBeTruthy();
    expect(copyImage).not.toBe(originalImage);
    const copiedImage = await client.callTool({
      name: 'read_image',
      arguments: { projectId: ref.projectId, noteId: copyNoteId, imageId: copyImage },
    });
    expect(copiedImage.isError).toBeFalsy();
    expect(z.array(z.object({ data: z.string() })).parse(copiedImage.content)[0].data).toBe(
      imageData,
    );
    await expect(window.getByRole('img', { name: 'Diagram' })).toBeVisible();
    await editor.press('ControlOrMeta+z');
    await expect(editor).toContainText(copyImage!);
  } finally {
    await client.close();
  }
});

test('shows external projects, folders and notes without an active note or a reload', async ({
  window,
  editorPage,
  dataDir,
}) => {
  await expect(editorPage.project).toHaveText('Default project');
  await editorPage.newNote.click();
  await expect(editorPage.editor).toBeEmpty();
  const client = new Client({ name: 'desktop-test', version: '1' });
  await client.connect(mcpTransport(dataDir));
  try {
    const projects = await client.callTool({ name: 'list_projects', arguments: {} });
    const [{ text }] = z.array(z.object({ text: z.string() })).parse(projects.content);
    const { projectId } = z.array(z.object({ projectId: z.string() })).parse(JSON.parse(text))[0];
    const folder = await client.callTool({
      name: 'create_folder',
      arguments: { projectId, name: 'Agent folder' },
    });
    expect(folder.isError).toBeFalsy();
    const note = await client.callTool({
      name: 'create_note',
      arguments: { projectId, title: 'Agent note', markdown: 'External note' },
    });
    expect(note.isError).toBeFalsy();
    await expect(editorPage.library.getByTitle('Agent folder', { exact: true })).toBeVisible();
    const toggle = window.getByRole('button', { name: 'Toggle project explorer' });
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    await expect(
      window
        .getByRole('complementary', { name: 'Project explorer' })
        .getByRole('button', { name: /^Agent note/ }),
    ).toBeVisible();
    await expect(editorPage.editor).toBeEmpty();
    await editorPage.project.click();
    const dialog = window.getByRole('dialog', { name: 'Open project' });
    await expect(dialog).toBeVisible();
    const project = await client.callTool({
      name: 'create_project',
      arguments: { name: 'Agent project' },
    });
    expect(project.isError).toBeFalsy();
    await expect(dialog.getByRole('option', { name: 'Agent project' })).toHaveCount(1);
    await expectNoAccessibilityViolations(window);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(editorPage.editor).toBeEmpty();
  } finally {
    await client.close();
  }
});

test('autosaves an existing library note after typing pauses', async ({ editorPage, window }) => {
  const editor = editorPage.editor;
  await editor.fill('Original');
  await editor.press('ControlOrMeta+s');
  const dialog = editorPage.saveDialog;
  await dialog.getByLabel('Note title').fill('Review');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByText('Saved locally')).toBeVisible();
  await editor.fill('First change');
  await editor.fill('Last change');
  await expect(window.getByText('Saved locally')).toBeVisible();
  const saved = await window.evaluate(async () => {
    const api = globalThis.window.electronAPI!;
    const note = (await api.getExplorer('default')).notes.find(
      (entry) => entry.title === 'Review',
    )!;
    return api.openNote('default', note.id);
  });
  expect(saved.markdown).toContain('Last change');
  expect(saved.revision).toBe(2);
});

test('reopens the committed draft after a lost reply and a concurrent edit', async ({
  app,
  window,
  editorPage,
}) => {
  await app.evaluate(({ ipcMain }) => {
    const id = '9870e3c2-df99-4f66-887a-740f17a459e9';
    ipcMain.removeHandler('save-note');
    ipcMain.handle('save-note', () => {
      throw Error('CREATION_CHANGED: ' + id);
    });
    ipcMain.removeHandler('open-note');
    ipcMain.handle('open-note', (_event, projectId, noteId) => {
      if (noteId !== id) throw Error('Wrong note');
      return {
        id,
        projectId,
        notebookId: projectId,
        revision: 2,
        title: 'Weekly plan',
        updatedAt: 0,
        tags: [],
        markdown: 'Thursday',
      };
    });
  });
  const { editor, saveDialog } = editorPage;
  await expect(editorPage.project).toHaveText('Default project');
  await editor.fill('Wednesday');
  await editor.press('ControlOrMeta+s');
  await saveDialog.getByLabel('Note title').fill('Weekly plan');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  const reopen = window.getByRole('button', { name: 'Reopen saved version' });
  await expect(reopen).toBeVisible();
  await expect(editor).toContainText('Wednesday');
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: test.info().outputPath('reopen-draft.png') });
  await reopen.click();
  await expect(editor).toContainText('Thursday');
});
