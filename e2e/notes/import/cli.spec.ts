import { _electron as electron } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '../../fixtures';
import { EditorPage } from '../../pages/editor-page';

test('shell files open in order and a bad second path keeps the editor intact', async ({
  dataDir,
}) => {
  const path = join(dataDir, 'Trip notes.md');
  await writeFile(path, 'Bring maps');
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + dataDir, path] });
  try {
    const page = await app.firstWindow();
    const editor = new EditorPage(page);
    const dialog = page.getByRole('dialog', { name: 'Import Markdown' });
    await expect(dialog.getByText('Trip notes.md')).toBeVisible();
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(editor.editor).toContainText('Bring maps');
    await app.evaluate(
      ({ app }, file) => {
        app.emit('second-instance', {}, [], '', { files: [file] });
      },
      join(dataDir, 'Missing file.md'),
    );
    await expect(dialog.getByText('Missing file.md')).toBeVisible();
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Could not import');
    await expect(editor.editor).toContainText('Bring maps');
  } finally {
    await app.close();
  }
});
