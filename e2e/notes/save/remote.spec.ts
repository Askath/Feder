import { expect, launchElectron, test } from '../../fixtures';
import { EditorPage } from '../../pages/editor-page';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('updates body matches in an open search as another client adds and patches a note', async ({
  server,
  editorPage,
  window,
}) => {
  await expect(editorPage.project).toHaveText('Default project');
  await editorPage.editor.press('ControlOrMeta+o');
  const dialog = window.getByRole('dialog', { name: 'Open note' });
  const search = dialog.getByRole('combobox');
  await search.fill('kingfisher');
  const empty = dialog.getByText('No matching notes.');
  await expect(empty).toBeVisible();

  const client = server.client;
  const ref = await client.saveNote({
    projectId: 'default',
    title: 'Field plan',
    markdown: 'Observe the kingfisher',
  });
  const option = dialog.getByRole('option', { name: /Field plan/ });
  await expect(option).toBeVisible();
  await client.saveNote({
    projectId: 'default',
    noteId: ref.id,
    expectedRevision: ref.revision,
    markdown: 'Observe the osprey',
  });
  await expect(empty).toBeVisible();
  await expect(search).toHaveValue('kingfisher');
  await expect(search).toBeFocused();
  await search.fill('osprey');
  await expect(option).toHaveAttribute('aria-selected', 'true');
  await expectNoAccessibilityViolations(window);
  await search.press('Enter');
  await expect(editorPage.editor).toContainText('Observe the osprey');
  await expect(editorPage.editor).toContainText('note_id: ');
});

async function savePlanAndQuit(dataDir: string) {
  const app = await launchElectron(dataDir);
  try {
    const window = await app.firstWindow();
    const { editor, saveDialog } = new EditorPage(window);
    await editor.fill('# Spring\n\nVisit the lake');
    await editor.press('ControlOrMeta+s');
    await saveDialog.getByLabel('Note title').fill('Field plan');
    await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(window.getByRole('heading', { name: 'Field plan' })).toBeVisible();
    await expect(editor).toContainText('note_id: ');
  } finally {
    await app.close();
  }
}

test('reopens the latest remote revision after restart and saves back to the same note', async ({
  dataDir,
  server,
}) => {
  await savePlanAndQuit(dataDir);
  const client = server.client;
  const id = (await client.getExplorer('default')).notes.find((n) => n.title === 'Field plan')!.id;
  const read = () => client.openNote('default', id);
  const original = await read();
  const updated = await client.saveNote({
    projectId: 'default',
    noteId: id,
    expectedRevision: original.revision,
    markdown: original.markdown.replace('Spring', 'Summer').replace('lake', 'river'),
  });
  const second = await launchElectron(dataDir);
  try {
    const window = await second.firstWindow();
    const { editor } = new EditorPage(window);
    await expect(editor).toContainText('Visit the river');
    await expect(window.getByRole('heading', { name: 'Summer' })).toBeVisible();
    await editor.fill(updated.markdown + ' at noon');
    await expect(editor).toContainText('Visit the river at noon');
    await expect(window.getByRole('main').getByText('Unsaved changes')).toBeVisible();
    await editor.press('ControlOrMeta+s');
    await expect(window.getByRole('main').getByText('Unsaved changes')).toBeHidden();
    expect(await read()).toMatchObject({
      id,
      revision: updated.revision + 1,
      markdown: updated.markdown + ' at noon',
    });
  } finally {
    await second.close();
  }
});
