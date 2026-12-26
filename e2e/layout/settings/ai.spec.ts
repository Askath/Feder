import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('AI settings, project questions and selection tools', async ({
  app,
  window,
  editorPage,
}, info) => {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('ai-provider');
    ipcMain.handle('ai-provider', () => ({
      provider: 'off',
      enabled: true,
      engine: 'off',
      scope: 'note',
      apple: false,
    }));
    ipcMain.removeHandler('ai-run');
    ipcMain.handle('ai-run', (_, request) => {
      if (
        request.mode === 'ask' &&
        request.prompt === 'Who sends it?' &&
        request.history.length === 1 &&
        request.history[0].question === 'When do we launch?' &&
        request.history[0].answer.includes('Maya')
      )
        return 'Maya sends the announcement after QA signs off. (Launch plan)';
      if (request.mode === 'ask' && request.projectId && !request.text && !request.history.length)
        return 'The launch is set for Tuesday, May 12. Maya will send the announcement after the final QA check on Monday.\n\nSources: Launch plan · Team sync, May 6';
      if (request.mode === 'write' && request.text === 'Original draft') return 'Edited draft';
      throw new Error('Unexpected request');
    });
  });
  await window.reload();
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
  const followup = window.getByPlaceholder('Ask a follow-up…');
  await expect(followup).toBeFocused();
  await followup.fill('Who sends it?');
  await expect(answer).toContainText('Tuesday, May 12');
  await followup.press('Enter');
  await expect(answer).toContainText('Maya sends the announcement');
  await expect(answer).toContainText('Tuesday, May 12');
  await window.screenshot({ path: info.outputPath('follow-up.png') });
  await expectNoAccessibilityViolations(window);
  await window.keyboard.press('Escape');
  await expect(editor).toHaveText('Original draft');
  await window.keyboard.press('ControlOrMeta+Shift+a');
  await expect(answer).toHaveCount(0);
  await expect(window.getByLabel('Question', { exact: true })).toHaveValue('');
  await window.keyboard.press('Escape');
  await editor.press('ControlOrMeta+a');
  await editor.press('ControlOrMeta+Shift+j');
  await expect(window.getByRole('dialog', { name: 'Writing tools' })).toBeVisible();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: info.outputPath('writing-tools.png') });
  for (const name of ['Checklist', 'Numbered', 'Table', 'Headings', 'Summarize', 'Rewrite']) {
    await expect(window.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await window.getByRole('button', { name: 'Checklist' }).click();
  await expect(window.getByRole('region', { name: 'Suggested Markdown' })).toHaveText(
    'Edited draft',
  );
  await expect(window.locator('.cm-content')).toHaveText('Original draft');
  await window.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(editor).toHaveText('Edited draft');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveText('Original draft');
});

test('Apple keeps chat, selection editing and enabled completion on device', async ({
  app,
  window,
  editorPage,
}, info) => {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('ai-provider');
    ipcMain.handle('ai-provider', () => ({
      provider: 'openai',
      enabled: true,
      engine: 'api',
      scope: 'note',
      apple: true,
    }));
  });
  await window.reload();
  await editorPage.editor.click();
  await window.keyboard.press('ControlOrMeta+,');
  await window.getByRole('button', { name: 'AI', exact: true }).click();
  await window.getByRole('combobox', { name: 'AI provider' }).selectOption('apple');
  await expect(window.getByLabel('API key')).toHaveCount(0);
  await expect(window.getByRole('combobox', { name: 'Inline completion' })).toHaveValue('apple');
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: info.outputPath('apple.png') });
  await window
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await window.keyboard.press('ControlOrMeta+Shift+a');
  await expect(window.getByText('Read only · Processed on this Mac.')).toBeVisible();
  await window.keyboard.press('Escape');
  await editorPage.editor.fill('My draft');
  await editorPage.editor.press('ControlOrMeta+a');
  await editorPage.editor.press('ControlOrMeta+Shift+j');
  await expect(window.getByText('Processed on this Mac.', { exact: true })).toBeVisible();
});
