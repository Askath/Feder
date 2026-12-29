import { expect, test } from '../fixtures';
import { expectNoAccessibilityViolations } from '../utils/accessibility';

test('template entry points preserve selection, slash text and note identity', async ({
  window,
  editorPage,
}, testInfo) => {
  const { editor } = editorPage;
  await editor.click();
  const source = await window.evaluate(async () => {
    const api = globalThis.window.electronAPI;
    if (!api) throw new Error('Electron preload API unavailable');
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
        (await globalThis.window.electronAPI?.getExplorer('default'))?.notes.find(
          (note) => note.title === 'Destination',
        )?.id,
    );
  await expect(editor).toContainText('note_id:');
  const saved = await editor.innerText();
  const id = await destination();
  if (!id) throw new Error('Destination note missing');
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
  await expect(editor).toHaveText(saved, { useInnerText: true });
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
        async (noteId) =>
          (await globalThis.window.electronAPI?.openNote('default', noteId))?.markdown,
        id,
      ),
    )
    .toBe(saved.replace('Replace', '# Discuss'));
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveText(saved.replace('Replace', '/template'), { useInnerText: true });
  await editor.press('ControlOrMeta+k');
  await window.keyboard.type('template');
  await window.getByRole('option', { name: /Add template/ }).click();
  await search.press('Escape');
  expect(await destination()).toBe(id);
  expect(
    await window.evaluate(
      async (note) =>
        (await globalThis.window.electronAPI?.openNote(note.projectId, note.id))?.markdown,
      source,
    ),
  ).toBe(source.markdown);
});

test('browses global templates separately and opens the source in its own project', async ({
  window,
  editorPage,
}, testInfo) => {
  const button = editorPage.library.getByRole('button', { name: 'Templates', exact: true });
  await expect(button).toBeVisible();
  await window.evaluate(async () => {
    const api = globalThis.window.electronAPI;
    if (!api) throw new Error('Electron preload API unavailable');
    const project = await api.createProject('Research');
    const folder = await api.createFolder(project.id, 'Reports', null);
    const note = await api.saveNote({
      projectId: project.id,
      title: 'Weekly report',
      markdown: '---\ntemplate: yes\n---\n# Summary',
    });
    await api.moveNote(project.id, note.id, folder.id);
    await api.openProject('default');
  });
  await window.reload();
  const explorer = window.getByRole('complementary', { name: 'Project explorer' });
  const all = editorPage.library.getByRole('button', { name: 'All notes 3' });
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(explorer.locator('.note-entry')).toHaveCount(3);
  await expect(explorer.getByText('Bug fix')).toHaveCount(0);
  await editorPage.editor.fill('Unsaved draft');
  await button.press('Enter');
  await expect(window.getByRole('dialog')).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(explorer.getByRole('heading', { name: 'Templates' })).toBeVisible();
  await expect(explorer.locator('.note-entry')).toHaveCount(5);
  await expect(explorer.getByText('Welcome to Feder')).toHaveCount(0);
  await expect(explorer.getByRole('button', { name: 'Codebase exploration' })).toContainText(
    'code exploration',
  );
  await window.screenshot({ path: testInfo.outputPath('templates-explorer.png') });
  await expectNoAccessibilityViolations(window);
  const search = explorer.getByRole('searchbox');
  await search.fill('Weekly');
  await expect(explorer.locator('.note-entry')).toHaveCount(1);
  const report = explorer.getByRole('button', { name: 'Weekly report' });
  await expect(report).toContainText('Research');
  await report.click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(editorPage.editor).toHaveText('Unsaved draft');
  await report.click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Discard' }).click();
  await expect(editorPage.editor).toContainText('template: yes');
  await expect(editorPage.project).toHaveText('Research');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await editorPage.library.getByRole('button', { name: 'All notes 0' }).click();
  await expect(explorer.locator('.note-entry')).toHaveCount(0);
  await editorPage.sidebarToggle.click();
  await explorer.getByRole('button', { name: 'Reports', exact: true }).click();
  await expect(report).toBeVisible();
  await editorPage.sidebarToggle.click();
  await expect(report).toHaveCount(0);
  await editorPage.library.getByRole('button', { name: 'Reports 1' }).click();
  await expect(explorer.getByText('Weekly report')).toBeVisible();
  await editorPage.editor.fill('Ordinary note');
  await editorPage.editor.press('ControlOrMeta+s');
  await editorPage.library.getByRole('button', { name: 'All notes 1' }).click();
  await expect(explorer.getByText('Weekly report')).toBeVisible();
});

test('offers all four starter templates on first launch', async ({ editorPage, window }, info) => {
  await expect(window.getByRole('button', { name: /Welcome to Feder/ }).first()).toBeVisible();
  await window.evaluate(async () => {
    const api = globalThis.window.electronAPI;
    if (api)
      await api.saveEditorPreferences({
        ...(await api.getEditorPreferences()),
        theme: 'raven-dark',
      });
  });
  await window.reload();
  await expect(window.locator('html')).toHaveAttribute('data-palette', 'raven');
  await editorPage.editor.press('ControlOrMeta+t');
  const picker = window.getByRole('dialog', { name: 'Add template' });
  await expect(picker.getByRole('option')).toHaveCount(4);
  await picker.getByRole('option', { name: /Implementation plan/ }).click();
  const preview = window.getByRole('region', { name: 'Markdown preview' });
  await expect(preview).toContainText('status:draft');
  await expect(preview).toContainText('Follow-up');
  await editorPage.editor.press('ControlOrMeta+Home');
  await expect(editorPage.editor).toContainText('## Requirements');
  await expect(editorPage.editor).not.toContainText('template: yes');
  await expect(editorPage.editor).toContainText('tags: ["status:draft"]');
  await editorPage.editor.press('ControlOrMeta+s');
  await editorPage.saveDialog.getByLabel('Note title').fill('Release plan');
  await editorPage.saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editorPage.saveDialog).toBeHidden();
  await expect
    .poll(() =>
      window.evaluate(
        async () =>
          (await globalThis.window.electronAPI?.getExplorer('default'))?.notes.find(
            (n) => n.title === 'Release plan',
          )?.tags,
      ),
    )
    .toEqual(['status:draft']);
  await editorPage.editor.press('ControlOrMeta+Home');
  const card = window
    .getByRole('complementary', { name: 'Project explorer' })
    .getByRole('button', { name: 'Release plan' });
  const label = card.getByText('implementation plan', { exact: true });
  await expect(label).toBeVisible();
  await expect(label).not.toHaveCSS(
    'color',
    await card.getByText('Release plan').evaluate((node) => getComputedStyle(node).color),
  );
  await expect(card).toContainText('Requirements');
  await window.getByRole('button', { name: 'Editor only' }).click();
  await expectNoAccessibilityViolations(window);
  await card.screenshot({ path: info.outputPath('plan-card.png') });
  await window.screenshot({ path: info.outputPath('plan-status.png') });
});

test('starts a blank Codebase exploration as a draft', async ({ editorPage, window }) => {
  await editorPage.editor.press('ControlOrMeta+t');
  const picker = window.getByRole('dialog', { name: 'Add template' });
  await picker.getByRole('option', { name: /Codebase exploration/ }).click();
  await expect(window.getByRole('region', { name: 'Markdown preview' })).toContainText(
    'status:draft',
  );
  await editorPage.editor.press('ControlOrMeta+Home');
  await expect(editorPage.editor).toContainText('tags: ["status:draft"]');
  await expect(editorPage.editor).toContainText('show_template_in_explorer: "code_exploration"');
  await expect(editorPage.editor).not.toContainText('template: yes');
});
