import { expect, test } from '../../fixtures';

test('opens external links in the default browser without navigating the app', async ({
  app,
  window,
  editorPage,
}) => {
  await app.evaluate(({ shell, dialog }) => {
    // Electron asks about the dirty draft before will-navigate cancels navigation.
    dialog.showMessageBoxSync = () => 1;
    Reflect.set(globalThis, 'openedLinks', []);
    shell.openExternal = async (target: string) => {
      (Reflect.get(globalThis, 'openedLinks') as string[]).push(target);
    };
  });
  await editorPage.editor.fill('[Example](https://example.com/path)');
  const link = window.getByRole('link', { name: 'Example' });
  await expect(link).toBeVisible();
  const originalUrl = window.url();
  await link.click({ noWaitAfter: true });
  await expect
    .poll(() => app.evaluate(() => Reflect.get(globalThis, 'openedLinks') as string[]))
    .toEqual(['https://example.com/path']);
  expect(window.url()).toBe(originalUrl);
  expect(await window.evaluate(() => document.querySelector('.cm-content')?.textContent)).toContain(
    'https://example.com/path',
  );
  expect(
    await window.evaluate(() => !!document.querySelector('[aria-label="Markdown editor"]')),
  ).toBe(true);

  await window.evaluate(() => {
    const element = document.querySelector<HTMLAnchorElement>('app-preview a');
    if (!element) throw new Error('Preview link not found');
    element.href = 'http://example.com/other';
    element.target = '_blank';
    element.click();
  });
  await expect
    .poll(() => app.evaluate(() => Reflect.get(globalThis, 'openedLinks') as string[]))
    .toEqual(['https://example.com/path', 'http://example.com/other']);
  expect(await window.evaluate(() => globalThis.open('file:///etc/passwd', '_blank'))).toBeNull();
  expect(await app.evaluate(() => Reflect.get(globalThis, 'openedLinks') as string[])).toEqual([
    'https://example.com/path',
    'http://example.com/other',
  ]);
  expect(app.windows()).toHaveLength(1);
  expect(window.url()).toBe(originalUrl);
});

test('opens a Feder link after confirming unsaved changes', async ({ window, editorPage }) => {
  await editorPage.editor.fill('Linked body');
  await editorPage.editor.press('ControlOrMeta+s');
  await editorPage.saveDialog.getByLabel('Note title').fill('Target');
  await editorPage.saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editorPage.saveDialog).toBeHidden();
  const markdown = await window.evaluate(async () => {
    const api = globalThis.window.electronAPI!;
    const projects = await api.getProjects();
    return (await api.openNote(projects.lastProjectId, projects.lastNoteId!)).markdown;
  });
  const project = /project_id: (p[a-f0-9]{12})/.exec(markdown)?.[1];
  const note = /note_id: (n[a-f0-9]{12})/.exec(markdown)?.[1];
  await editorPage.newNote.click();
  await editorPage.editor.fill(`- [Findings](feder://${project}/${note})`);
  await window.getByRole('link', { name: 'Findings' }).click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Cancel' }).click();
  const label = editorPage.editor.getByText('Findings');
  await label.hover();
  await expect(label).not.toHaveCSS('cursor', 'pointer');
  await window.keyboard.down('ControlOrMeta');
  await expect(label).toHaveCSS('cursor', 'pointer', { timeout: 1500 });
  await window.keyboard.up('ControlOrMeta');
  await expect(label).not.toHaveCSS('cursor', 'pointer');
  await label.click();
  await expect(editorPage.unsavedDialog).toBeHidden();
  await label.click({ modifiers: ['ControlOrMeta'] });
  await editorPage.unsavedDialog.getByRole('button', { name: 'Discard' }).click();
  await expect(editorPage.editor).toContainText('Linked body');
});

test('opens only web links on modifier click in the editor', async ({
  app,
  window,
  editorPage,
}) => {
  await app.evaluate(({ shell }) => {
    Reflect.set(globalThis, 'openedLinks', []);
    shell.openExternal = async (target: string) => {
      (Reflect.get(globalThis, 'openedLinks') as string[]).push(target);
    };
  });
  const originalUrl = window.url();
  await editorPage.editor.fill('[Website](https://example.org/docs) [Blocked](file:///etc/passwd)');
  const website = editorPage.editor.getByText('Website');
  await window.keyboard.down('ControlOrMeta');
  await website.hover();
  await expect(website).toHaveCSS('cursor', 'pointer', { timeout: 1500 });
  await website.click();
  const blocked = editorPage.editor.getByText('Blocked');
  await blocked.hover();
  await expect(blocked).not.toHaveCSS('cursor', 'pointer');
  await blocked.click();
  await window.keyboard.up('ControlOrMeta');
  await expect
    .poll(() => app.evaluate(() => Reflect.get(globalThis, 'openedLinks') as string[]))
    .toEqual(['https://example.org/docs']);
  expect(app.windows()).toHaveLength(1);
  expect(window.url()).toBe(originalUrl);
});
