import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('edits a new note title inline before saving', async ({ window, editorPage }) => {
  const title = window.getByRole('textbox', { name: 'Note title' });
  await title.click({ timeout: 5000 });
  await expect(title).toBeFocused();
  await title.fill('First draft');
  await title.press('Enter');
  await editorPage.newNote.click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(title).toHaveValue('First draft');
  await title.fill('Canceled');
  await title.press('Escape');
  await expect(title).toHaveValue('First draft');
  await editorPage.editor.fill('Body');
  await title.fill('Final title');
  await title.press('ControlOrMeta+s');
  const explorer = window.getByRole('complementary', { name: 'Project explorer' });
  await expect(explorer.getByRole('button', { name: /^Final title/ })).toBeVisible();
  await editorPage.newNote.click();
  await expect(title).toHaveValue('');
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: test.info().outputPath('new-title.png') });
});

test('creates separate notes and protects unsaved changes', async ({ window, editorPage }) => {
  const editor = editorPage.editor;
  const newNote = editorPage.newNote;
  await expect(window.getByRole('heading', { name: 'Untitled' })).toBeVisible();
  await newNote.click();
  await expect(editor).toBeEmpty();
  await editor.fill('First note');
  await newNote.click();
  let prompt = editorPage.unsavedDialog;
  await expect(prompt).toBeVisible();
  await expectNoAccessibilityViolations(window);
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toContainText('First note');
  await newNote.click();
  prompt = editorPage.unsavedDialog;
  await prompt.getByRole('button', { name: 'Save', exact: true }).click();
  const saveDialog = editorPage.saveDialog;
  await saveDialog.getByLabel('Note title').fill('First');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toBeEmpty();
  await editor.press('ControlOrMeta+z');
  await expect(editor).toBeEmpty();
  const explorer = window.getByRole('complementary', { name: 'Project explorer' });
  const first = explorer.getByRole('button', { name: /^First/ });
  await expect(first).toBeVisible();
  await editor.fill('Second note');
  await editor.press('ControlOrMeta+s');
  await saveDialog.getByLabel('Note title').fill('Second');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('heading', { name: 'Second' })).toBeVisible();
  const second = explorer.getByRole('button', { name: /^Second/ });
  await expect(second).toHaveAttribute('aria-current', 'true');
  await editor.fill('Discard me');
  await newNote.click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Discard' }).click();
  await expect(editor).toBeEmpty();
  await expect(window.getByRole('heading', { name: 'Untitled' })).toBeVisible();
  await first.click();
  await expect(editor).toContainText('First note');
  await second.click();
  await expect(editor).toContainText('Second note');
});

test('keeps the current note when creating a note is canceled or saving fails', async ({
  app,
  window,
  dataDir,
  editorPage,
}) => {
  const invalidDirectory = join(dataDir, 'file');
  await writeFile(invalidDirectory, 'not a directory');
  await app.evaluate(({ app }, userData) => app.setPath('userData', userData), invalidDirectory);
  const editor = editorPage.editor;
  await editorPage.sidebarToggle.click();
  const newNote = editorPage.newNote;
  const prompt = editorPage.unsavedDialog;
  const saveDialog = editorPage.saveDialog;
  await editor.fill('Keep this');
  await newNote.click();
  await prompt.press('Escape');
  await expect(editor).toContainText('Keep this');
  await newNote.click();
  await prompt.getByRole('button', { name: 'Save', exact: true }).click();
  await saveDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toContainText('Keep this');
  await newNote.click();
  await prompt.getByRole('button', { name: 'Save', exact: true }).click();
  await saveDialog.getByLabel('Note title').fill('Note');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('alert')).toContainText('Could not save');
  await expect(editor).toContainText('Keep this');
});

test('keeps newer edits when saving before a new note', async ({ app, window, editorPage }) => {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('save-note');
    ipcMain.handle(
      'save-note',
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                id: 'saved',
                projectId: 'default',
                notebookId: 'default',
                title: 'Note',
                revision: 1,
                updatedAt: 0,
                tags: [],
              }),
            500,
          ),
        ),
    );
  });
  const editor = editorPage.editor;
  await editor.fill('First');
  await editorPage.sidebarToggle.click();
  await editorPage.newNote.click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Save', exact: true }).click();
  const saveDialog = editorPage.saveDialog;
  await saveDialog.getByLabel('Note title').fill('Note');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await editor.fill('Newer edits');
  await expect(window.getByRole('heading', { name: 'Note', exact: true })).toBeVisible();
  await expect(editor).toContainText('Newer edits');
  await expect(window.getByRole('main').getByText('Unsaved changes')).toBeVisible();
});

test('a title stays with its saved note across close, cancelled navigation and a failed rename', async ({
  app,
  window,
  editorPage,
}) => {
  const title = window.getByRole('textbox', { name: 'Note title' });
  await expect(editorPage.project).toHaveText('Default project');
  await title.fill('Original');
  await title.press('ControlOrMeta+s');
  await expect(window.getByText('Saved locally')).toBeVisible();
  await title.fill('Edited title');
  await title.press('ControlOrMeta+n');
  const prompt = editorPage.unsavedDialog;
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await expect(title).toHaveValue('Edited title');
  await app.evaluate(({ dialog, BrowserWindow }) => {
    dialog.showMessageBoxSync = () => 0;
    BrowserWindow.getAllWindows()[0].close();
  });
  await expect(title).toHaveValue('Edited title');
  await expect(window.getByRole('main').getByText('Unsaved changes')).toBeVisible();
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('save-note');
    ipcMain.handle('save-note', () => {
      throw Error('Synthetic failure');
    });
  });
  await title.press('ControlOrMeta+n');
  await prompt.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('alert')).toContainText('Could not save');
  await expect(title).toHaveValue('Edited title');
  await title.press('ControlOrMeta+n');
  await prompt.getByRole('button', { name: 'Discard' }).click();
  await expect(title).toHaveValue('');
  await expect(window.getByRole('button', { name: /^Original/ })).toBeVisible();
});

test('saving a pending title before New renames only the previous note', async ({
  window,
  editorPage,
}) => {
  await expect(editorPage.project).toHaveText('Default project');
  const title = window.getByRole('textbox', { name: 'Note title' });
  await title.fill('Old');
  await title.press('ControlOrMeta+s');
  await expect(window.getByText('Saved locally')).toBeVisible();
  await title.fill('Renamed');
  await title.press('ControlOrMeta+n');
  await editorPage.unsavedDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(title).toHaveValue('');
  await expect(window.getByRole('button', { name: /^Renamed/ })).toBeVisible();
});

test('locks the title and ignores Escape and Enter while opening another note', async ({
  app,
  window,
  editorPage,
}) => {
  await expect(editorPage.project).toHaveText('Default project');
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('open-note');
    ipcMain.handle(
      'open-note',
      () =>
        new Promise((_resolve, reject) => {
          ipcMain.once('finish-open', () => {
            reject(Error('Open failed'));
          });
        }),
    );
  });
  const title = window.getByRole('textbox', { name: 'Note title' });
  await title.fill('Keep this draft');
  await window.getByRole('button', { name: /^Welcome to Feder/ }).click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Discard' }).click();
  await expect(title).not.toBeEditable();
  await title.click();
  await title.press('Escape');
  await expect(title).toBeFocused();
  await title.press('Enter');
  await expect(title).toBeFocused();
  await app.evaluate(({ ipcMain }) => {
    ipcMain.emit('finish-open');
  });
  await expect(title).toBeEditable();
  await expect(title).toHaveValue('Keep this draft');
  await expectNoAccessibilityViolations(window);
});
