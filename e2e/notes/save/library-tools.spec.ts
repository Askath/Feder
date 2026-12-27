import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('cancelling removal keeps the starter library intact', async ({ window, app, editorPage }) => {
  await expect(editorPage.project).toHaveText('Default project');
  await editorPage.settings.click();
  const settings = window.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Library' }).click();
  await expectNoAccessibilityViolations(window);
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  });
  await settings.getByRole('button', { name: 'Remove default notes and templates' }).click();
  await expect(settings.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  expect(
    await window.evaluate(
      async () => (await globalThis.window.electronAPI!.getExplorer('default')).notes.length,
    ),
  ).toBeGreaterThan(0);
});
