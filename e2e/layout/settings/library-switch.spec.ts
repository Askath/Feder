import { createServer } from 'node:http';
import { once } from 'node:events';
import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('changes libraries only after a successful connection and returns to SQLite', async ({
  app,
  window,
  editorPage,
}, info) => {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += String(chunk);
    });
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer synthetic') {
        res.writeHead(401).end();
        return;
      }
      const { method } = JSON.parse(raw) as { method: string };
      const result =
        method === 'getProjects'
          ? {
              projects: [{ id: 'remote', name: 'Cloud project' }],
              lastProjectId: 'remote',
              lastNoteId: null,
            }
          : method === 'getExplorer'
            ? { notes: [], folders: [], sort: 'recent' }
            : '1';
      res.end(JSON.stringify({ result }));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing server');
    const settings = async () => {
      await editorPage.settings.click();
      const dialog = window.getByRole('dialog', { name: 'Settings' });
      await dialog.getByRole('button', { name: 'Library', exact: true }).click();
      return dialog;
    };
    await expect(editorPage.project).toHaveText('Default project');
    // A library-only switch must still work when local preferences are read-only.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('save-editor-preferences');
      ipcMain.handle('save-editor-preferences', () => {
        throw Error('Read-only preferences');
      });
    });
    const dialog = await settings();
    await dialog.getByRole('radio', { name: /Cloud/ }).check();
    await dialog.getByLabel('Server URL').fill('http://127.0.0.1:' + String(address.port));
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
    await expect(editorPage.project).toHaveText('Default project');
    await dialog.getByLabel('Access token').fill('synthetic');
    await save.click();
    await expect(editorPage.project).toHaveText('Cloud project');
    await settings();
    await expect(dialog.getByText(/MCP uses local SQLite/)).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Cloud/ })).toBeChecked();
    await expect(dialog.getByLabel('Access token')).toHaveValue('');
    await expect(dialog.getByRole('button', { name: /Export library/ })).toHaveCount(0);
    await expectNoAccessibilityViolations(window);
    await window.screenshot({ path: info.outputPath('library-switch.png') });
    await dialog.getByRole('radio', { name: /Local/ }).check();
    await save.click();
    await expect(editorPage.project).toHaveText('Default project');
    await editorPage.editor.fill('Unsaved');
    await settings();
    await expect(dialog.getByRole('radio', { name: /Cloud/ })).toBeDisabled();
  } finally {
    server.close();
  }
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
  await expect(editorPage.project).toHaveText('Default project');
  await editorPage.settings.click();
  const dialog = window.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Custom CSS' }).click();
  const stylesheet = dialog.getByLabel('Workspace stylesheet');
  await stylesheet.fill('invalid');
  const library = dialog.getByRole('button', { name: 'Library', exact: true });
  await library.click();
  await dialog.getByRole('radio', { name: /Cloud/ }).check();
  await dialog.getByLabel('Server URL').fill('https://cloud.example.org');
  await dialog.getByLabel('Access token').fill('synthetic');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await stylesheet.fill('');
  await library.click();
  await expect(dialog.getByRole('radio', { name: /Local/ })).toBeChecked();
  await expectNoAccessibilityViolations(window);
  await save.click();
  await expect(dialog).toBeHidden({ timeout: 3000 });
  await expect(editorPage.project).toHaveText('Default project');
});
