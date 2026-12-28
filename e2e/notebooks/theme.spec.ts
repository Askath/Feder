import { readFile } from 'node:fs/promises';
import { expect, test } from '../fixtures';
import { expectNoAccessibilityViolations } from '../utils/accessibility';

test('Classic Dark restores the previous workspace palette and preserves light mode', async ({
  window,
  editorPage,
}, info) => {
  await editorPage.editor.press('ControlOrMeta+a');
  await window.keyboard.insertText(
    '# Field notes\n\nUse `npm start` to run locally.\n\n## Verification\n\nCheck the preview.',
  );
  const editor = window.locator('.cm-editor');
  // Raven paints one opaque editor surface beneath the transparent source/reading panes.
  const surface = window.locator('app-editor');
  const heading = editor.getByText('Field notes');
  await expect(surface).toHaveCSS('background-color', 'rgb(44, 42, 46)');
  await expect(editor).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(editor).toHaveCSS('--accent', '#ffd866');
  await expect(heading).toHaveCSS('color', 'rgb(179, 219, 130)');
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: info.outputPath('monokai.png') });
  await editorPage.settings.click();
  const dialog = window.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Custom CSS' }).click();
  await expect(dialog.getByRole('link', { name: 'Custom CSS guide' })).toHaveAttribute(
    'href',
    'https://askath.github.io/Feder/custom-css/',
  );
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: info.outputPath('settings.png') });
  await dialog
    .getByLabel('Workspace stylesheet')
    .fill(await readFile('assets/guide/classic-dark.css', 'utf8'));
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(surface).toHaveCSS('background-color', 'rgb(27, 28, 35)');
  await expect(heading).toHaveCSS('color', 'rgb(255, 216, 102)');
  await window.screenshot({ path: info.outputPath('classic.png') });
  await window.getByRole('button', { name: 'Dark mode' }).click();
  await expect(surface).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});
