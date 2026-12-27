import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('requires separate consent to restore when a live attachment is missing', async ({
  app,
  dataDir,
  editorPage,
  window,
}) => {
  const image = join(dataDir, 'fixture.png');
  await copyFile('.github/images/feder-light.png', image);
  const destination = join(dataDir, 'exports');
  await mkdir(destination);
  await expect(editorPage.project).toHaveText('Default project');
  await app.evaluate(
    ({ dialog }, files) => {
      const queue = [...files];
      dialog.showOpenDialog = () =>
        Promise.resolve({ canceled: false, filePaths: [queue.shift() ?? ''] });
      dialog.showMessageBox = () => Promise.resolve({ response: 0, checkboxChecked: false });
    },
    [image, destination],
  );
  const { id, noteId } = await window.evaluate(async () => {
    const api = globalThis.window.electronAPI;
    if (!api?.maintainLibrary) throw Error('Missing maintenance API');
    const [note] = (await api.getExplorer('default')).notes;
    const result = await api.placeImage('default', note.id);
    if (!result) throw Error('Failed to place image');
    await api.maintainLibrary('export');
    return { id: result.id, noteId: note.id };
  });
  const source = join(destination, (await readdir(destination))[0]);
  await rm(join(dataDir, 'attachments', id));
  await app.evaluate(({ dialog }, backup) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [backup] });
    const choices = [1, 0, 1, 1];
    dialog.showMessageBox = () =>
      Promise.resolve({ response: choices.shift() ?? 0, checkboxChecked: false });
  }, source);
  await editorPage.settings.click();
  const settings = window.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Library', exact: true }).click();
  const restore = settings.getByRole('button', { name: /Restore library/ });
  await restore.click();
  await expect(restore).toBeEnabled();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: test.info().outputPath('recovery.png') });
  const hasImage = () =>
    window.evaluate(
      async ({ id, noteId }) =>
        !!(await globalThis.window.electronAPI?.readImage('default', noteId, id)),
      { id, noteId },
    );
  expect(await hasImage()).toBe(false);
  await Promise.all([window.waitForEvent('load'), restore.click()]);
  await expect(settings).toBeHidden();
  await expect(editorPage.project).toHaveText('Default project');
  expect(await hasImage()).toBe(true);
});
