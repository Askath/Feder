import type { AIConfig, InlineRequest } from '../../../src/app/notes.types';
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
    ipcMain.handle('ai-settings', (_, settings: AIConfig & { key: string }) => {
      enabled = settings.scope === 'project' && settings.engine === 'api' && !settings.key;
    });
    ipcMain.handle('ai-complete', (_, request: InlineRequest) =>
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
  window: page,
  editorPage,
}) => {
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const master = settings.getByLabel('Enable AI');
  const open = async () => {
    await page.keyboard.press('ControlOrMeta+,');
    await settings.getByRole('button', { name: 'AI', exact: true }).click();
  };
  await editorPage.editor.click();
  await open();
  await expect(master).not.toBeChecked();
  await master.check();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+Shift+a');
  await expect(page.getByLabel('Question', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await open();
  await master.uncheck();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await editorPage.editor.click();
  await page.keyboard.press('ControlOrMeta+Shift+a');
  await page.keyboard.press('ControlOrMeta+Shift+j');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const results = await page.evaluate(async () => {
    const api = window.electronAPI;
    return [
      await api?.runAI({ mode: 'write', prompt: 'Change', text: 'Note' }),
      await api?.runAI({ mode: 'ask', prompt: 'Question', projectId: 'test', history: [] }),
      await api?.completeAI({ engine: 'api', scope: 'note', prefix: 'Note', suffix: '' }),
    ];
  });
  expect(results).toEqual([{ error: 'AI is disabled.' }, { error: 'AI is disabled.' }, '']);
});

for (const provider of ['apple', 'openrouter']) {
  test(
    'Tab accepts the visible ' + provider + ' preview and ignores late snapshots',
    async ({ app, window, editorPage }) => {
      await app.evaluate(({ ipcMain }, provider) => {
        ipcMain.removeHandler('ai-provider');
        ipcMain.handle('ai-provider', () => ({
          provider,
          enabled: true,
          engine: provider === 'apple' ? 'apple' : 'api',
          scope: 'note',
          apple: provider === 'apple',
        }));
        ipcMain.removeHandler('ai-complete');
        ipcMain.handle(
          'ai-complete',
          async (event, request: InlineRequest & { streamId: string }) => {
            event.senderFrame?.send('ai-preview', request.streamId, 'de');
            await new Promise<void>((resolve) =>
              ipcMain.once('continue-test-stream', () => {
                resolve();
              }),
            );
            event.senderFrame?.send('ai-preview', request.streamId, 'de nach');
            await new Promise<void>((resolve) =>
              ipcMain.once('finish-test-stream', () => {
                resolve();
              }),
            );
            event.senderFrame?.send('ai-preview', request.streamId, 'de nach dem');
            return 'de nach dem langen Tag.';
          },
        );
      }, provider);
      await window.reload();
      const editor = editorPage.editor;
      await editor.click();
      await window.keyboard.type('Ich bin mü');
      const hint = editor.locator('.cm-ai-suggestion');
      await expect(hint).toHaveText('de');
      await window.keyboard.type('d');
      await expect(hint).toHaveText('e');
      await app.evaluate(({ ipcMain }) => ipcMain.emit('continue-test-stream'));
      await expect(hint).toHaveText('e nach');
      await window.keyboard.press('Tab');
      await app.evaluate(({ ipcMain }) => ipcMain.emit('finish-test-stream'));
      await expect(editor).toHaveText('Ich bin müde nach');
      await expect(hint).toHaveCount(0);
    },
  );
}
