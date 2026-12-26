import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('inline suggestions are opt-in, dismissible and undoable', async ({
  app,
  window,
  editorPage,
}, info) => {
  await app.evaluate(({ ipcMain }) => {
    for (const name of ['ai-provider', 'ai-settings', 'ai-complete']) ipcMain.removeHandler(name);
    ipcMain.handle('ai-provider', () => ({
      provider: 'openrouter',
      enabled: true,
      engine: 'off',
      scope: 'note',
      apple: false,
    }));
    let enabled = false;
    ipcMain.handle('ai-settings', (_, settings) => {
      enabled = settings.scope === 'project' && settings.engine === 'api' && !settings.key;
    });
    ipcMain.handle('ai-complete', (_, request) =>
      enabled && request.projectId && request.prefix.endsWith('The next step is ')
        ? 'to review the launch plan.'
        : '',
    );
  });
  await window.reload();
  const editor = editorPage.editor;
  await editor.click();
  await window.keyboard.press('ControlOrMeta+,');
  await window.getByRole('button', { name: 'AI', exact: true }).click();
  const engine = window.getByRole('combobox', { name: 'Inline completion' });
  await expect(engine).toHaveValue('off');
  await engine.selectOption('api');
  await window.getByLabel('Completion context').selectOption('project');
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: info.outputPath('completion-settings.png') });
  await window
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await editor.click();
  await window.keyboard.type('The next step is ');
  const hint = editor.locator('.cm-ai-suggestion');
  await expect(hint).toHaveText('to review the launch plan.');
  await window.screenshot({ path: info.outputPath('completion.png') });
  await window.keyboard.press('Escape');
  await expect(hint).toHaveCount(0);
  await window.keyboard.press('Backspace');
  await window.keyboard.press('Space');
  await expect(hint).toBeVisible();
  await window.keyboard.type('to rev');
  await expect(hint).toHaveText('iew the launch plan.');
  await window.keyboard.press('Tab');
  await expect(hint).toHaveCount(0);
  await expect(editor).toHaveText('The next step is to review the launch plan.');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveText('The next step is to rev');
});

test('the master switch persists and blocks all AI entry points', async ({
  window,
  editorPage,
}) => {
  const settings = window.getByRole('dialog', { name: 'Settings' });
  const master = settings.getByLabel('Enable AI');
  const open = async () => {
    await window.keyboard.press('ControlOrMeta+,');
    await settings.getByRole('button', { name: 'AI', exact: true }).click();
  };
  await editorPage.editor.click();
  await open();
  await expect(master).not.toBeChecked();
  await master.check();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await window.keyboard.press('ControlOrMeta+Shift+a');
  await expect(window.getByLabel('Question', { exact: true })).toBeVisible();
  await window.keyboard.press('Escape');
  await open();
  await master.uncheck();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await window.reload();
  await editorPage.editor.click();
  await window.keyboard.press('ControlOrMeta+Shift+a');
  await window.keyboard.press('ControlOrMeta+Shift+j');
  await expect(window.getByRole('dialog')).toHaveCount(0);
  const results = await window.evaluate(async () => {
    const api = window.electronAPI;
    return [
      await api?.runAI({ mode: 'write', prompt: 'Change', text: 'Note' }),
      await api?.runAI({ mode: 'ask', prompt: 'Question', projectId: 'test', history: [] }),
      await api?.completeAI({ engine: 'api', scope: 'note', prefix: 'Note', suffix: '' }),
    ];
  });
  expect(results).toEqual([{ error: 'AI is disabled.' }, { error: 'AI is disabled.' }, '']);
});
