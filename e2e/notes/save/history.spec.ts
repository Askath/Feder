import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('inspects and restores earlier saved Markdown', async ({ window, editorPage }) => {
  await expect(editorPage.project).toHaveText('Default project');
  await window.evaluate(async () => {
    const api = globalThis.window.electronAPI!;
    const note = await api.saveNote({
      projectId: 'default',
      title: 'Trip plan',
      markdown: 'Visit Berlin',
    });
    await api.saveNote({
      projectId: 'default',
      noteId: note.id,
      expectedRevision: note.revision,
      markdown: 'Visit Munich',
    });
  });
  await window.reload();
  await expect(editorPage.editor).toContainText('Visit Munich');
  await window.getByRole('button', { name: 'Version history' }).click();
  const history = window.getByRole('dialog', { name: 'Version history' });
  await expect(history.getByRole('textbox')).toHaveValue(/Visit Berlin/);
  await expectNoAccessibilityViolations(window);
  await history.getByRole('button', { name: 'Restore version' }).click();
  await expect(history).not.toBeVisible();
  await window.reload();
  await expect(editorPage.editor).toContainText('Visit Berlin');
});
