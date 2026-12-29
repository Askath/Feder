import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('a failed creation keeps the draft and retries once on the same server', async ({
  window,
  editorPage,
  server,
}) => {
  await expect(editorPage.project).toHaveText('Default project');
  const { editor, saveDialog } = editorPage;
  await editor.fill('Cobalt recovery');
  const save = async () => {
    await editor.press('ControlOrMeta+s');
    await saveDialog.getByLabel('Note title').fill('Recovery');
    await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  };
  await server.setWritesUnavailable(true);
  await save();
  await expect(window.getByRole('alert')).toContainText('Could not save');
  await expect(editor).toContainText('Cobalt recovery');
  await expectNoAccessibilityViolations(window);
  await server.setWritesUnavailable(false);
  await save();
  await expect(window.getByText('Saved to server')).toBeVisible();
  const hits = await server.client.searchNoteBodies({
    projectId: 'default',
    query: 'cobalt recovery',
  });
  expect(hits).toHaveLength(1);
  await window.reload();
  await expect(editor).toContainText('Cobalt recovery');
});
