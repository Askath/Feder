import type { ElectronApplication, Page } from '@playwright/test';
import { EditorPage } from '../../pages/editor-page';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, launchElectron, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

async function prepareImport(app: ElectronApplication, window: Page, source: string) {
  const projectId = await window.evaluate(async () => {
    const api = globalThis.window.electronAPI;
    if (!api) throw new Error('Electron preload API unavailable');
    const project = await api.createProject('Work');
    await api.openProject('default');
    return project.id;
  });
  await app.evaluate(({ app }, filename) => {
    app.emit('open-file', { preventDefault: () => undefined }, filename);
  }, source);
  return projectId;
}

test('imports into a selected project and defaults to it on the next import', async ({
  app,
  dataDir,
  editorPage,
  window,
}) => {
  const source = join(dataDir, 'External.md');
  await writeFile(source, '# External');
  await expect(editorPage.project).toHaveText('Default project');
  const work = await prepareImport(app, window, source);
  const dialog = window.getByRole('dialog', { name: 'Import Markdown' });
  const project = dialog.getByLabel('Project');
  await expect(project).toHaveValue('default');
  await expectNoAccessibilityViolations(window);
  await project.selectOption(work);
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(editorPage.editor).toContainText('External');
  const explorer = window.getByRole('complementary', { name: 'Project explorer' });
  await expect(editorPage.project).toHaveText('Work');
  await expect(explorer.getByRole('button', { name: /^External/ })).toHaveCount(1);
  await expectNoAccessibilityViolations(window);
  await editorPage.editor.fill('Unsaved text');
  await app.evaluate(({ app }, filename) => {
    app.emit('open-file', { preventDefault: () => undefined }, filename);
  }, source);
  await expect(project).toHaveValue(work);
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(editorPage.editor).toContainText('Unsaved text');
  await expect(explorer.getByRole('button', { name: /^External/ })).toHaveCount(1);
  await app.evaluate(({ app }, filename) => {
    app.emit('open-file', { preventDefault: () => undefined }, filename);
  }, source);
  await expect(project).toHaveValue(work);
  await project.selectOption('default');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editorPage.editor).toContainText('External');
  await expect(editorPage.project).toHaveText('Default project');
  const saved = await window.evaluate(async (projectId) => {
    const api = globalThis.window.electronAPI;
    if (!api) throw new Error('Electron preload API unavailable');
    const { notes } = await api.getExplorer(projectId);
    const imported = notes.find((note) => note.title === 'External');
    if (!imported) throw new Error('Imported note missing');
    return (await api.openNote(projectId, imported.id)).markdown;
  }, work);
  expect(saved).toMatch(
    /^---\nproject_id: p[a-f0-9]{12}\nnote_id: n[a-f0-9]{12}\n---\nUnsaved text$/,
  );
  expect(await readFile(source, 'utf8')).toBe('# External');
});

test('uses the native picker and handles queued imports one at a time', async ({
  app,
  dataDir,
  editorPage,
  window,
}, testInfo) => {
  const first = join(dataDir, 'Picker.markdown');
  const second = join(dataDir, 'Finder.md');
  await writeFile(first, '# Picker copy');
  await writeFile(second, '# Finder copy');
  await app.evaluate(
    ({ app, dialog, Menu }, { first, second }) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [first] });
      const item = Menu.getApplicationMenu()?.getMenuItemById('import-markdown');
      if (!item) throw new Error('Import menu item missing');
      const click = item.click as () => void;
      click();
      // Append Finder's request once the picker has returned.
      setImmediate(() => app.emit('open-file', { preventDefault: () => undefined }, second));
    },
    { first, second },
  );
  const dialog = window.getByRole('dialog', { name: 'Import Markdown' });
  await expect(dialog.getByText('Picker.markdown')).toBeVisible();
  await window.screenshot({ path: testInfo.outputPath('import-dialog.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog.getByText('Finder.md')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(editorPage.editor).toContainText('Finder copy');
  const explorer = window.getByRole('complementary', { name: 'Project explorer' });
  await expect(explorer.getByRole('button', { name: /^Finder/ })).toHaveCount(1);
  await expect(explorer.getByRole('button', { name: /^Picker/ })).toHaveCount(0);
  await window.screenshot({ path: testInfo.outputPath('project-explorer.png') });
});

test('restores the last project and reopens its notes after restart', async ({ dataDir }) => {
  const source = join(dataDir, 'Reopen.md');
  await writeFile(source, '---\ntags: [Reference, Reading]\n---\n# Reopen');
  let app = await launchElectron(dataDir);
  try {
    let window = await app.firstWindow();
    await expect(new EditorPage(window).project).toHaveText('Default project');
    const work = await prepareImport(app, window, source);
    let dialog = window.getByRole('dialog', { name: 'Import Markdown' });
    await dialog.getByLabel('Project').selectOption(work);
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(new EditorPage(window).editor).toContainText('Reopen');
    await app.close();

    app = await launchElectron(dataDir);
    window = await app.firstWindow();
    const editor = new EditorPage(window).editor;
    await expect(editor).toContainText('Reopen');
    await expect(new EditorPage(window).project).toHaveText('Work');
    await expect(window.locator('main > header app-tag-pill')).toHaveText(['Reference', 'Reading']);
    await window.getByRole('button', { name: /^Reopen/ }).click();
    await expect(editor).toContainText('Reopen');
    await app.evaluate(({ app }, source) => {
      app.emit('open-file', { preventDefault: () => undefined }, source);
    }, source);
    dialog = window.getByRole('dialog', { name: 'Import Markdown' });
    await expect(dialog.getByLabel('Project')).toHaveValue(work);
  } finally {
    await app.close();
  }
});

test('canceling the save title releases only the current import', async ({
  app,
  dataDir,
  editorPage,
  window,
}) => {
  const first = join(dataDir, 'First.md');
  const second = join(dataDir, 'Second.md');
  await writeFile(first, '# First');
  await writeFile(second, '# Second');
  await expect(editorPage.project).toHaveText('Default project');
  await editorPage.editor.fill('Keep this draft');
  await app.evaluate(
    ({ app }, files) => {
      for (const file of files) app.emit('open-file', { preventDefault: () => undefined }, file);
    },
    [first, second],
  );
  const dialog = window.getByRole('dialog', { name: 'Import Markdown' });
  await expect(dialog.getByText('First.md')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('dialog')).toHaveCount(1);
  await editorPage.saveDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog.getByText('Second.md')).toBeVisible();
  await expect(window.getByRole('dialog')).toHaveCount(1);
  await expectNoAccessibilityViolations(window);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(editorPage.editor).toContainText('Keep this draft');
  await expect(editorPage.editor).toBeFocused();
});

test('temporary Markdown stays outside the library until explicitly imported', async ({
  app,
  dataDir,
  editorPage,
  window,
}) => {
  const source = join(dataDir, 'Review notes.md');
  const output = join(dataDir, 'Edited.md');
  await writeFile(source, 'Original');
  await expect(editorPage.project).toHaveText('Default project');
  await app.evaluate(
    ({ app, dialog }, { source, output }) => {
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: output });
      app.emit('open-file', { preventDefault: () => undefined }, source);
    },
    { source, output },
  );
  await window.getByRole('button', { name: 'Open temporarily' }).click();
  await expect(editorPage.editor).toContainText('Original');
  await window.screenshot({ path: test.info().outputPath('temporary.png') });
  await editorPage.editor.fill('Edited');
  await expectNoAccessibilityViolations(window);
  await window.getByRole('button', { name: 'Save to disk' }).click();
  await expect.poll(() => readFile(output, 'utf8').catch(() => undefined)).toBe('Edited');
  expect(await readFile(source, 'utf8')).toBe('Original');
  const explorer = window.getByRole('complementary', { name: 'Project explorer' });
  await expect(explorer.getByRole('button', { name: /^Review notes/ })).toHaveCount(0);
  await window.getByRole('button', { name: 'Import into library' }).click();
  await expect(explorer.getByRole('button', { name: /^Review notes/ })).toHaveCount(1);
});

test('opens and saves temporary files when project lookup fails', async ({
  app,
  dataDir,
  window,
  editorPage,
}) => {
  await expect(editorPage.project).toHaveText('Default project');
  const source = join(dataDir, 'Offline.md');
  const output = join(dataDir, 'Saved.md');
  await writeFile(source, 'Source');
  await app.evaluate(
    ({ app, dialog, ipcMain }, { source, output }) => {
      ipcMain.removeHandler('get-projects');
      ipcMain.handle('get-projects', () => {
        throw Error('Offline');
      });
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: output });
      app.emit('open-file', { preventDefault: () => undefined }, source);
    },
    { source, output },
  );
  const dialog = window.getByRole('dialog', { name: 'Import Markdown' });
  await expect(dialog.getByRole('status')).toContainText('Library unavailable');
  await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: test.info().outputPath('offline.png') });
  await dialog.getByRole('button', { name: 'Open temporarily' }).click();
  await expect(editorPage.editor).toHaveText('Source');
  await editorPage.editor.fill('New content');
  await editorPage.editor.press('ControlOrMeta+s');
  await expect.poll(() => readFile(output, 'utf8').catch(() => undefined)).toBe('New content');
  expect(await readFile(source, 'utf8')).toBe('Source');
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('get-projects');
    ipcMain.handle('get-projects', () => ({
      projects: [{ id: 'default', name: 'Default project' }],
      lastProjectId: 'default',
      lastNoteId: null,
    }));
  });
  await editorPage.editor.fill('Edited during outage');
  await window.getByRole('button', { name: 'Import into library' }).click();
  const explorer = window.getByRole('complementary', { name: 'Project explorer' });
  await expect(explorer.getByRole('button', { name: /^Offline/ })).toBeVisible();
  await expect(editorPage.editor).toContainText('Edited during outage');
  expect(await readFile(source, 'utf8')).toBe('Source');
});
