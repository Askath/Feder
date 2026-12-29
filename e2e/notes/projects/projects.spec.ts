import { type ElectronApplication } from '@playwright/test';
import { expect, launchElectron, test } from '../../fixtures';
import { EditorPage } from '../../pages/editor-page';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

async function clickProjectMenu(app: ElectronApplication, id: 'new-project' | 'open-project') {
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!item) throw new Error('Project menu item missing');
    const window = BrowserWindow.getAllWindows()[0];
    item.click(undefined, window, window?.webContents);
  }, id);
}

test('creates and opens a project after saving the current draft', async ({
  app,
  window,
  editorPage,
}, testInfo) => {
  await editorPage.showLibrary();
  await editorPage.editor.fill('Keep this draft');
  await clickProjectMenu(app, 'new-project');
  const dialog = window.getByRole('dialog', { name: 'New project' });
  const name = dialog.getByLabel('Project name');
  await expect(name).toBeFocused();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: testInfo.outputPath('new-project.png') });
  await name.fill('Default project');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(dialog.getByRole('alert')).toContainText('already exists');
  await name.fill('Research');
  await dialog.getByRole('button', { name: 'Create project' }).click();

  const unsaved = editorPage.unsavedDialog;
  await unsaved.getByRole('button', { name: 'Save', exact: true }).click();
  const save = editorPage.saveDialog;
  await save.getByLabel('Note title').fill('Original note');
  await save.getByRole('button', { name: 'Save', exact: true }).click();
  const explorer = window.getByRole('complementary', { name: 'Project explorer' });
  await expect(editorPage.project).toHaveText('Research');
  await expect(explorer.getByText('No notes here yet.')).toBeVisible();
  await expect(editorPage.editor).toBeEmpty();

  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: testInfo.outputPath('empty.png') });
  await explorer.getByRole('button', { name: 'Start writing' }).click();
  await expect(editorPage.editor).toBeFocused();
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['/example.md'] });
  });
  await explorer.getByRole('button', { name: 'Import Markdown' }).click();
  const confirmation = window.getByRole('dialog', { name: 'Import Markdown' });
  await expect(confirmation).toContainText('example.md');
  await confirmation.press('Escape');
  await clickProjectMenu(app, 'open-project');
  const open = window.getByRole('dialog', { name: 'Open project' });
  await expect(open.getByLabel('Project')).toBeFocused();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: testInfo.outputPath('open-project.png') });
  await open.getByLabel('Project').selectOption({ label: 'Default project' });
  await open.getByRole('button', { name: 'Open', exact: true }).click();
  await explorer.getByRole('button', { name: /^Original note/ }).click();
  await expect(editorPage.editor).toContainText('Keep this draft');
});

test('preserves the current project on cancel and restores the last opened project on restart', async ({
  dataDir,
}) => {
  let app = await launchElectron(dataDir);
  let closedByWindow = false;
  try {
    let window = await app.firstWindow();
    const editorPage = new EditorPage(window);
    await editorPage.showLibrary();
    await expect(editorPage.project).toHaveText('Default project');
    await clickProjectMenu(app, 'new-project');
    const create = window.getByRole('dialog', { name: 'New project' });
    await create.getByLabel('Project name').fill('Research');
    await create.getByRole('button', { name: 'Create project' }).click();
    await expect(new EditorPage(window).project).toHaveText('Research');

    await editorPage.editor.fill('Unfinished');
    await clickProjectMenu(app, 'open-project');
    const open = window.getByRole('dialog', { name: 'Open project' });
    await open.getByLabel('Project').selectOption({ label: 'Default project' });
    await open.getByRole('button', { name: 'Open', exact: true }).click();
    await editorPage.unsavedDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(new EditorPage(window).project).toHaveText('Research');
    await expect(editorPage.editor).toContainText('Unfinished');
    // The restart intentionally leaves this draft behind.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 1;
    });
    await app.close();

    app = await launchElectron(dataDir);
    window = await app.firstWindow();
    const reopenedEditor = new EditorPage(window);
    await reopenedEditor.showLibrary();
    await expect(reopenedEditor.project).toHaveText('Research');
    await clickProjectMenu(app, 'open-project');
    const project = window.getByRole('dialog', { name: 'Open project' }).getByLabel('Project');
    await expect(project.locator('option:checked')).toHaveText('Research');
    // Only macOS keeps the app menu alive after closing the last window.
    if (process.platform !== 'darwin') {
      const closed = app.waitForEvent('close');
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
      await closed;
      closedByWindow = true;
      return;
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await expect
      .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length))
      .toBe(0);
    const [reopened] = await Promise.all([
      app.waitForEvent('window'),
      clickProjectMenu(app, 'open-project'),
    ]);
    await expect(reopened.getByRole('dialog', { name: 'Open project' })).toBeVisible();
  } finally {
    if (!closedByWindow) await app.close();
  }
});

test('requires confirmation before resetting the development library', async ({
  app,
  window,
  editorPage,
}) => {
  await editorPage.editor.fill('Unsaved draft');
  const reset = (answer: number) =>
    app.evaluate(({ Menu, BrowserWindow, dialog }, answer) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById('reset-library');
      if (!item) throw new Error('Missing development menu');
      // Keep the response installed until the asynchronous reload has completed.
      dialog.showMessageBoxSync = () => answer;
      const win = BrowserWindow.getAllWindows()[0];
      item.click(undefined, win, win.webContents);
    }, answer);
  await reset(0);
  await expect(editorPage.editor).toContainText('Unsaved draft');
  await Promise.all([window.waitForEvent('domcontentloaded'), reset(1)]);
  await expect(editorPage.editor).toContainText('Welcome to Feder');
  const explorer = window.getByRole('complementary', { name: 'Project explorer' });
  await expect(explorer.getByRole('button', { name: /^Keyboard shortcuts/ })).toBeVisible();
  await expect(explorer.getByRole('button', { name: /^How to use Feder/ })).toBeVisible();
  await expectNoAccessibilityViolations(window);
});

test('opens the new project dialog with the platform shortcut', async ({ app, window }) => {
  await expect
    .poll(() =>
      app.evaluate(
        ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('new-project')?.accelerator,
      ),
    )
    .toBe('CommandOrControl+Shift+N');
  await window.keyboard.press('ControlOrMeta+Shift+N');
  await expect(window.getByRole('dialog', { name: 'New project' })).toBeVisible();
});
