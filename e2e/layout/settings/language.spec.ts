import { expect, launchElectron, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('interface language persists independently of the note', async ({ dataDir }) => {
  const app = await launchElectron(dataDir);
  try {
    const page = await app.firstWindow();
    await page.locator('.cm-content').first().fill('New note');
    await page.getByRole('button', { name: 'Workspace settings' }).click();
    await page.getByLabel('Interface language').selectOption('de');
    await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('.cm-content').first()).toHaveText('New note');
    await expect(
      page.getByRole('button', { name: 'Neue Notiz', exact: true }).first(),
    ).toBeVisible();
    await page.screenshot({ path: 'test-results/language.png' });
    await expectNoAccessibilityViolations(page);
    await page.locator('.cm-content').first().press('ControlOrMeta+z');
  } finally {
    // This test leaves a dirty draft in an isolated profile.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 1;
    });
    await app.close();
  }
  const restart = await launchElectron(dataDir);
  try {
    const page = await restart.firstWindow();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.getByRole('button', { name: 'Arbeitsbereich einstellen' }).click();
    await expect(page.getByLabel('Oberflächensprache')).toHaveValue('de');
  } finally {
    await restart.close();
  }
});

test('Keep editing protects an unsaved new note when the window closes', async ({
  app,
  editorPage,
}) => {
  await editorPage.editor.fill('Never saved');
  const message = await app.evaluate(
    ({ BrowserWindow, dialog }) =>
      new Promise<string>((resolve) => {
        dialog.showMessageBoxSync = (...args: unknown[]) => {
          const options = args.length === 2 ? args[1] : args[0];
          resolve(
            options && typeof options === 'object' && 'message' in options
              ? String(options.message)
              : '',
          );
          return 0;
        };
        BrowserWindow.getAllWindows()[0].close();
      }),
  );
  expect(message).toBe('Discard unsaved edits?');
  await expect(editorPage.editor).toHaveText('Never saved');
});
