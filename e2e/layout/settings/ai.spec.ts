import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('AI settings, project questions and selection tools', async ({
  app,
  window,
  editorPage,
}, info) => {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('ai-run');
    ipcMain.handle('ai-run', (_, request) => {
      if (request.mode === 'ask' && request.projectId && !request.text)
        return 'The launch is set for Tuesday, May 12. Maya will send the announcement after the final QA check on Monday.\n\nSources: Launch plan · Team sync, May 6';
      if (request.mode === 'write' && request.text === 'Original draft') return 'Edited draft';
      throw new Error('Unexpected request');
    });
  });
  const editor = editorPage.editor;
  await editor.fill('Original draft');
  await window.keyboard.press('ControlOrMeta+,');
  await window.screenshot({ path: info.outputPath('before.png') });
  await window.getByRole('button', { name: 'AI', exact: true }).click();
  await window.getByLabel('AI provider').selectOption('openrouter');
  await expect(window.getByLabel('API key')).toHaveAttribute('type', 'password');
  await window.screenshot({ path: info.outputPath('settings.png') });
  await expectNoAccessibilityViolations(window);
  await window.keyboard.press('Escape');
  await window.keyboard.press('ControlOrMeta+Shift+a');
  await expect(window.getByLabel('Question', { exact: true })).toBeFocused();
  await window.screenshot({ path: info.outputPath('question.png') });
  await window.keyboard.type('When do we launch?');
  await window.keyboard.press('Enter');
  const answer = window.getByRole('region', { name: 'Answer' });
  await expect(answer).toContainText('Tuesday, May 12');
  await expect(answer).toContainText('Launch plan');
  await expect(window.getByRole('button', { name: 'Apply' })).toHaveCount(0);
  await window.screenshot({ path: info.outputPath('answer.png') });
  await expectNoAccessibilityViolations(window);
  await window.keyboard.press('Escape');
  await expect(editor).toHaveText('Original draft');
  await editor.press('ControlOrMeta+a');
  await editor.press('ControlOrMeta+Shift+j');
  await expect(window.getByRole('dialog', { name: 'Writing tools' })).toBeVisible();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: info.outputPath('writing-tools.png') });
  await window.getByRole('button', { name: 'Proofread' }).click();
  await expect(window.getByRole('region', { name: 'Suggested Markdown' })).toHaveText(
    'Edited draft',
  );
  await expect(window.locator('.cm-content')).toHaveText('Original draft');
  await window.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(editor).toHaveText('Edited draft');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveText('Original draft');
});
