import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test.use({ connected: false });

test('checks the server before switching and protects unsaved edits', async ({
  server,
  app,
  window,
  editorPage,
}, info) => {
  const settings = async () => {
    await editorPage.settings.click();
    const dialog = window.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('button', { name: 'Library', exact: true }).click();
    return dialog;
  };
  await expect(editorPage.project).toHaveText('Project');
  // A library-only switch must still work when local preferences are read-only.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('save-editor-preferences');
    ipcMain.handle('save-editor-preferences', () => {
      throw Error('Read-only preferences');
    });
  });
  const dialog = await settings();
  await dialog.getByLabel('Server URL').fill(server.url);
  await dialog.getByLabel('Access token').fill('wrong');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('set-language');
    ipcMain.handle(
      'set-language',
      () =>
        new Promise<void>((resolve) => {
          ipcMain.once('release-language', () => {
            resolve();
          });
        }),
    );
  });
  await save.click();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await window.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connecting…' })).toBeDisabled();
  await app.evaluate(({ ipcMain }) => {
    ipcMain.emit('release-language');
    ipcMain.removeHandler('set-language');
    ipcMain.handle('set-language', () => undefined);
  });
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(editorPage.project).toHaveText('Project');
  await dialog.getByLabel('Access token').fill(server.token);
  await save.click();
  await expect(editorPage.project).toHaveText('Default project');
  await settings();
  await expect(dialog.getByText(/Configure Feder-MCP separately/)).toBeVisible();
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  await expect(dialog.getByLabel('Access token')).toHaveValue('');
  await expect(dialog.getByRole('button', { name: /Export library/ })).toHaveCount(0);
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: info.outputPath('library-switch.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await editorPage.editor.fill('Unsaved');
  await settings();
  await expect(dialog.getByLabel('Server URL')).toBeDisabled();
});

test('drops a staged Cloud switch when invalid CSS returns to another page', async ({
  app,
  window,
  editorPage,
}) => {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('switch-library');
    ipcMain.handle('switch-library', () => {
      throw Error('Unexpected switch');
    });
  });
  await expect(editorPage.project).toHaveText('Project');
  await editorPage.settings.click();
  const dialog = window.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Custom CSS' }).click();
  const stylesheet = dialog.getByLabel('Workspace stylesheet');
  await stylesheet.fill('invalid');
  const library = dialog.getByRole('button', { name: 'Library', exact: true });
  await library.click();
  await dialog.getByLabel('Server URL').fill('https://cloud.example.org');
  await dialog.getByLabel('Access token').fill('synthetic');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await stylesheet.fill('');
  await library.click();
  await expect(dialog.getByLabel('Access token')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Theme', exact: true }).click();
  await expectNoAccessibilityViolations(window);
  await save.click();
  await expect(dialog).toBeHidden({ timeout: 3000 });
  await expect(editorPage.project).toHaveText('Project');
});

test('chooses a database on this PC and explains MCP reconnection', async ({
  editorPage,
  window,
}, info) => {
  await editorPage.settings.click();
  const dialog = window.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Library', exact: true }).click();
  const selector = dialog.getByLabel('Library on this PC');
  await expect(selector).toBeVisible();
  if (await selector.locator('option[value=local]').isDisabled()) {
    await expect(dialog.getByText(/Keyring unavailable/)).toBeVisible();
    return;
  }
  await selector.focus();
  await selector.press('Home');
  await selector.selectOption('local');
  await expect(dialog.getByLabel('PostgreSQL connection string')).toBeVisible();
  await selector.selectOption('supabase');
  await expect(dialog.getByLabel('CA certificate path (optional)')).toBeVisible();
  await expect(dialog.getByText(/Restart MCP/)).toBeVisible();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: info.outputPath('database-choice.png') });
});
