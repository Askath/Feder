import { copyFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '../fixtures';
import { expectNoAccessibilityViolations } from '../utils/accessibility';

test('Place Image saves first and previews the library copy after reopening', async ({
  app,
  window,
  editorPage,
  dataDir,
}, testInfo) => {
  const { editor, saveDialog } = editorPage;
  const source = join(dataDir, 'Light theme.png');
  const pick = (file: string) =>
    app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = () =>
        Promise.resolve({
          canceled: !filename,
          filePaths: filename ? [filename] : [],
        });
    }, file);
  const place = async () => {
    await editor.press('ControlOrMeta+k');
    await window.getByRole('option', { name: /Place Image/ }).click();
  };
  await editor.fill('Feder in light mode: .');
  await copyFile('.github/images/feder-light.png', source);
  await editor.press('End');
  await editor.press('ArrowLeft');
  await pick(source);
  await place();
  await saveDialog.getByLabel('Note title').fill('Workspace comparison');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveText(
    /Feder in light mode: !\[Light theme\]\(attachment\/[a-f0-9-]+\)\.$/,
  );
  const image = window.getByRole('img', { name: 'Light theme' });
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await editor.press('ControlOrMeta+s');
  await expect
    .poll(() =>
      window.evaluate(async () => {
        const api = globalThis.window.electronAPI;
        if (!api) throw new Error('Electron preload API unavailable');
        const note = (await api.getExplorer('default')).notes.find(
          (n) => n.title === 'Workspace comparison',
        );
        if (!note) return undefined;
        return (await api.openNote('default', note.id)).markdown;
      }),
    )
    .toContain('attachment/');
  await rename(source, source + '.moved');
  await window.reload();
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await window.screenshot({ path: testInfo.outputPath('image.png') });
  await expectNoAccessibilityViolations(window);
  const markdown = await editor.innerText();
  await pick('');
  await place();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText(markdown, { useInnerText: true });
  await writeFile(source, '<svg/>');
  await pick(source);
  await place();
  await expect(window.getByText(/Could not place image/)).toBeVisible();
  await expect(editor).toHaveText(markdown, { useInnerText: true });
  await rm(join(dataDir, 'attachments', markdown.split('attachment/')[1].split(')')[0]));
  await window.reload();
  await expect(window.locator('app-preview')).toContainText('Feder in light mode: Light theme.');
  await expect(image).toHaveCount(0);
});
