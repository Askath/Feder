import { expect, test } from '../fixtures';
import { expectNoAccessibilityViolations } from '../utils/accessibility';

test('Vim can be enabled and disabled without replacing editor contents', async ({
  window,
  editorPage,
}, info) => {
  const editor = editorPage.editor;
  await editor.fill('Review');
  async function toggle() {
    await editorPage.settings.click();
    await window.getByRole('button', { name: 'Shortcuts', exact: true }).click();
    await window.getByRole('checkbox', { name: 'Vim mode' }).click();
    await expectNoAccessibilityViolations(window);
    if (await window.getByRole('checkbox', { name: 'Vim mode' }).isChecked())
      await window.screenshot({ path: info.outputPath('vim.png') });
    await window.getByRole('button', { name: 'Save', exact: true }).click();
    await editor.focus();
  }
  await toggle();
  const mode = window.locator('.cm-vim-panel');
  await expect(mode).toHaveText('--NORMAL--');
  await expect(editor).toHaveText('Review');
  await editor.press('Shift+a');
  await expect(mode).toHaveText('--INSERT--');
  await editor.pressSequentially(' now', { delay: 40 });
  await expect(editor).toHaveText('Review now');
  await editor.press('Escape');
  await expect(mode).toHaveText('--NORMAL--');
  await editor.press('u');
  await expect(editor).toHaveText('Review');
  await editor.press('ControlOrMeta+s');
  await expect(editorPage.saveDialog).toBeVisible();
  await editorPage.saveDialog.press('Escape');
  await toggle();
  await expect(window.locator('.cm-vim-panel')).toHaveCount(0);
  await editor.press('End');
  await editor.press('i');
  await expect(editor).toHaveText('Reviewi');
});

test('template picker keeps the selection and ignores view shortcuts in the search field', async ({
  window,
  editorPage,
}) => {
  const { editor } = editorPage;
  await editor.fill('Keep this');
  await editor.press('ControlOrMeta+a');
  await editor.press('ControlOrMeta+t');
  const dialog = window.getByRole('dialog', { name: 'Add template' });
  const search = dialog.getByRole('combobox');
  await expect(search).toBeFocused();
  await search.press('ControlOrMeta+e');
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('Keep this');
});
