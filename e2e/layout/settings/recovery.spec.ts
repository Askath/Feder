import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test.use({ connected: false });

test('missing credentials leave settings accessible without creating a SQLite library', async ({
  app,
  dataDir,
  editorPage,
  window,
}) => {
  await expect(window.getByText(/Library unavailable. Check the server URL/)).toBeVisible();
  expect(await readdir(dataDir)).not.toContain('notes.sqlite');
  expect(
    JSON.parse(await readFile(join(dataDir, 'library-connection.json'), 'utf8')),
  ).toMatchObject({ remote: true });
  expect(
    await app.evaluate(
      ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('open-library-folder')?.id,
    ),
  ).toBeUndefined();
  await editorPage.settings.click();
  const settings = window.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(settings.getByLabel('Server URL')).toHaveValue('http://127.0.0.1:3131');
  await expect(settings.getByLabel('Access token')).toHaveAttribute('required', '');
  await expect(settings.getByText(/Configure Feder-MCP separately/)).toBeVisible();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: test.info().outputPath('recovery.png') });
});
