import { expect, test } from '../fixtures';
import { expectNoAccessibilityViolations } from '../utils/accessibility';

test('template entry points preserve selection, slash text and note identity', async ({
  window,
  editorPage,
}, testInfo) => {
  const { editor } = editorPage;
  await editor.click();
  const source = await window.evaluate(async () => {
    const api = window.electronAPI!;
    const project = await api.createProject('Planning');
    return api.saveNote({
      projectId: project.id,
      title: 'Agenda',
      markdown: '---\ntemplate: yes\nid: source\n---\n# Discuss',
    });
  });
  await editor.fill('Replace');
  await editor.press('ControlOrMeta+s');
  await editorPage.saveDialog.getByLabel('Note title').fill('Destination');
  await editorPage.saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editorPage.saveDialog).toBeHidden();
  const destination = () =>
    window.evaluate(
      async () =>
        (await window.electronAPI!.getExplorer('default')).notes.find(
          (note) => note.title === 'Destination',
        )?.id,
    );
  const id = await destination();
  expect(id).toBeTruthy();
  const picker = window.getByRole('dialog', { name: 'Add template' });
  const search = picker.getByRole('combobox');
  await editor.press('ControlOrMeta+a');
  await editor.press('ControlOrMeta+t');
  await expect(picker.getByRole('option', { name: /Agenda/ })).toBeVisible();
  await picker.screenshot({ path: testInfo.outputPath('templates.png') });
  await expectNoAccessibilityViolations(window);
  await search.press('Escape');
  await expect(editor).toBeFocused();
  await editor.press('ControlOrMeta+t');
  await search.fill('agen');
  await expect(picker.getByRole('option')).toHaveCount(1);
  await search.press('Enter');
  await expect(editor).toHaveText('# Discuss');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveText('Replace');
  await editor.press('ControlOrMeta+a');
  await window.keyboard.type('/template');
  const slash = window.locator('.slash-menu').getByText('Add template');
  await slash.click();
  await search.press('Escape');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('/template');
  await editor.press('Backspace');
  await window.keyboard.type('e');
  await slash.click();
  await picker.getByRole('option', { name: /Agenda/ }).click();
  await expect(editor).toHaveText('# Discuss');
  await editor.press('ControlOrMeta+s');
  await expect.poll(destination).toBe(id);
  await expect
    .poll(() =>
      window.evaluate(
        async (noteId) => (await window.electronAPI!.openNote('default', noteId!)).markdown,
        id,
      ),
    )
    .toBe('# Discuss');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveText('/template');
  await editor.press('ControlOrMeta+k');
  await window.keyboard.type('template');
  await window.getByRole('option', { name: /Add template/ }).click();
  await search.press('Escape');
  expect(await destination()).toBe(id);
  expect(
    await window.evaluate(
      async (note) => (await window.electronAPI!.openNote(note.projectId, note.id)).markdown,
      source,
    ),
  ).toBe('---\ntemplate: yes\nid: source\n---\n# Discuss');
});

test('opens the global picker from the sidebar for a template in another project folder', async ({
  window,
  editorPage,
}, testInfo) => {
  const button = editorPage.library.getByRole('button', { name: 'Templates', exact: true });
  await expect(button).toBeVisible();
  await window.evaluate(async () => {
    const api = window.electronAPI!;
    const project = await api.createProject('Research');
    const folder = await api.createFolder(project.id, 'Reports', null);
    const note = await api.saveNote({
      projectId: project.id,
      title: 'Weekly report',
      markdown: '---\ntemplate: yes\n---\n# Summary',
    });
    await api.moveNote(project.id, note.id, folder.id);
  });
  await editorPage.library.screenshot({ path: testInfo.outputPath('sidebar.png') });
  await button.press('Enter');
  const picker = window.getByRole('dialog', { name: 'Add template' });
  await expect(picker.getByRole('combobox')).toBeFocused();
  await picker.getByRole('option', { name: /Weekly report.*Research/ }).click();
  await expect(editorPage.editor).toHaveText('# Summary');
  await expect(editorPage.editor).toBeFocused();
});

test('offers all four starter templates on first launch', async ({ editorPage, window }) => {
  await editorPage.library.getByRole('button', { name: 'Templates', exact: true }).click();
  const picker = window.getByRole('dialog', { name: 'Add template' });
  await expect(picker.getByRole('option')).toHaveCount(4);
  await picker.getByRole('option', { name: /Implementation plan/ }).click();
  await expect(editorPage.editor).toContainText('## Follow-up');
  await editorPage.editor.press('ControlOrMeta+Home');
  await expect(editorPage.editor).toContainText('## Requirements');
  await expect(editorPage.editor).not.toContainText('template: yes');
});
