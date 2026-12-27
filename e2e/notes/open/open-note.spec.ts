import { EditorPage } from '../../pages/editor-page';
import { type ElectronApplication } from '@playwright/test';
import { expect, launchElectron, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

async function openNoteMenu(app: ElectronApplication) {
  const accelerator = await app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('open-note');
    if (!item) return null;
    const window = BrowserWindow.getAllWindows()[0];
    const click = item.click as (menuItem: typeof item, target: typeof window) => void;
    click(item, window);
    return item.accelerator;
  });
  expect(accelerator).toBe('CommandOrControl+O');
}

test('opens notes with Enter or click while the explorer is closed', async ({
  app,
  window,
  editorPage,
}, testInfo) => {
  await window.getByRole('button', { name: 'Toggle project explorer' }).click();
  await expect(window.getByRole('button', { name: 'Toggle project explorer' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(editorPage.project).toHaveText('Default project');
  await editorPage.editor.press(process.platform === 'darwin' ? 'Meta+o' : 'Control+o');
  const dialog = window.getByRole('dialog', { name: 'Open note' });
  const search = dialog.getByRole('combobox', { name: 'Search notes and content' });
  await expect(search).toBeFocused();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: testInfo.outputPath('open-note.png') });
  await search.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(editorPage.editor).toBeFocused();

  await openNoteMenu(app);
  const firstTitle = await dialog.getByRole('option').first().locator('span').first().innerText();
  await search.press('Enter');
  await expect(
    window.getByRole('heading', { name: firstTitle, exact: true, level: 2 }),
  ).toBeVisible();

  await openNoteMenu(app);
  const second = dialog.getByRole('option').nth(1);
  const secondTitle = await second.locator('span').first().innerText();
  await second.click();
  await expect(
    window.getByRole('heading', { name: secondTitle, exact: true, level: 2 }),
  ).toBeVisible();
});

test('filters Open Note by exact tags and body prefixes', async ({
  app,
  window,
  editorPage,
}, testInfo) => {
  await expect(editorPage.project).toHaveText('Default project');
  await openNoteMenu(app);
  const dialog = window.getByRole('dialog', { name: 'Open note' });
  const search = dialog.getByRole('combobox', { name: 'Search notes and content' });
  await search.fill('#Markdown wri');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await expect(dialog.getByRole('option')).toContainText('How to use Feder');
  await window.screenshot({ path: testInfo.outputPath('open-note-tag-body-search.png') });
  await search.fill('#Ideas started');
  await expect(dialog.getByRole('option')).toHaveCount(0);
  await search.fill('#Reference und');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await expect(dialog.getByRole('option')).toContainText('Keyboard shortcuts');
  await dialog.getByRole('option').click();
  await expect(window.getByRole('heading', { name: 'Keyboard shortcuts', level: 2 })).toBeVisible();
  await expect(editorPage.editor).toContainText('Undo');
});

for (const action of ['Cancel', 'Discard', 'Save'] as const) {
  test(`handles ${action} before opening a note from a draft`, async ({
    app,
    window,
    editorPage,
  }) => {
    await expect(editorPage.project).toHaveText('Default project');
    await editorPage.editor.fill('Unsaved quick-open draft');
    await openNoteMenu(app);
    const dialog = window.getByRole('dialog', { name: 'Open note' });
    const first = dialog.getByRole('option').first();
    const title = await first.locator('span').first().innerText();
    await first.click();
    await editorPage.unsavedDialog.getByRole('button', { name: action, exact: true }).click();

    if (action === 'Cancel') {
      await expect(editorPage.editor).toContainText('Unsaved quick-open draft');
      return;
    }
    if (action === 'Save') {
      await editorPage.saveDialog.getByLabel('Note title').fill('Quick-open draft');
      await editorPage.saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
    }
    await expect(window.getByRole('heading', { name: title, exact: true, level: 2 })).toBeVisible();
    if (action === 'Save') {
      await openNoteMenu(app);
      await dialog.getByRole('combobox').fill('Quick-open draft');
      await dialog.getByRole('option').click();
      await expect(editorPage.editor).toContainText('Unsaved quick-open draft');
    }
  });
}

test('restores the last viewed note on launch', async ({ dataDir }) => {
  async function expectGuide(app: ElectronApplication) {
    const window = await app.firstWindow();
    await expect(window.getByRole('heading', { name: 'How to use Feder', level: 2 })).toBeVisible();
    await expect(new EditorPage(window).editor).toContainText('# How to use Feder');
    await expect(
      window.getByRole('region', { name: 'Markdown preview' }).getByRole('heading', {
        name: 'How to use Feder',
        exact: true,
      }),
    ).toBeVisible();
  }

  const first = await launchElectron(dataDir);
  try {
    const window = await first.firstWindow();
    await expect(new EditorPage(window).project).toHaveText('Default project');
    await openNoteMenu(first);
    const dialog = window.getByRole('dialog', { name: 'Open note' });
    await dialog.getByRole('combobox').fill('How to use Feder');
    await dialog.getByRole('option', { name: /How to use Feder/ }).click();
    await expectGuide(first);
  } finally {
    await first.close();
  }

  const reopened = await launchElectron(dataDir);
  try {
    await expectGuide(reopened);
  } finally {
    await reopened.close();
  }
});

test('restores editing and the dirty draft after a failed open', async ({
  app,
  window,
  editorPage,
}) => {
  await expect(editorPage.project).toHaveText('Default project');
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('open-note');
    ipcMain.handle('open-note', () => {
      throw new Error('Open failed');
    });
  });
  await editorPage.editor.fill('Keep this draft');
  await openNoteMenu(app);
  await window.getByRole('option').first().click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Discard' }).click();
  await expect(window.getByRole('alert')).toContainText('Could not open the note.');
  await expect(editorPage.editor).toBeFocused();
  await expect(editorPage.editor).toContainText('Keep this draft');
  await expect(editorPage.editor).toBeEditable();
  await expect(window.getByRole('main').getByText('Unsaved changes')).toBeVisible();
  await expectNoAccessibilityViolations(window);
});

test('keeps the active option visible across virtual pages in both themes', async ({
  window,
  app,
  editorPage,
}, testInfo) => {
  test.slow(); // Seed 99 notes and navigate both virtual lists with real key presses.
  await expect(editorPage.project).toHaveText('Default project');
  const initialCount = await window.evaluate(async () => {
    const api = globalThis.window.electronAPI;
    if (!api) throw new Error('Electron preload API unavailable');
    const initial = await api.getExplorer('default');
    for (let i = 0; i < 99; i++)
      await api.saveNote({
        projectId: 'default',
        title: 'Long label '.repeat(8) + String(i),
        markdown: 'meeting',
      });
    return initial.notes.length;
  });
  await editorPage.editor.fill('meeting');
  await editorPage.editor.press('ControlOrMeta+s');
  await editorPage.saveDialog.getByLabel('Note title').fill('Current');
  await editorPage.saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('heading', { name: 'Current', level: 2 })).toBeVisible();
  await expect(editorPage.project).toHaveText('Default project');
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await window.getByRole('button', { name: 'Dark mode' }).click();
    await openNoteMenu(app);
    const input = window.getByRole('combobox');
    await expect(input).toBeFocused();
    await expect(window.getByRole('option').first()).toHaveAttribute(
      'aria-setsize',
      String(initialCount + 100),
    );
    expect(await window.getByRole('option').count()).toBeLessThanOrEqual(50);
    for (let i = 0; i < 60; i++) await input.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-activedescendant', 'open-note-option-60');
    const active = window.getByRole('option', { selected: true });
    await expect(active).toHaveId('open-note-option-60');
    await expect(active).toBeInViewport({ ratio: 0.99 });
    expect(
      await window.getByRole('listbox').evaluate((el) => el.scrollWidth === el.clientWidth),
    ).toBe(true);
    await expect(active).toHaveAccessibleName(/Long label .*Project root/);
    await expect(input).toBeFocused();
    await expectNoAccessibilityViolations(window);
    await window.screenshot({ path: testInfo.outputPath('virtual-' + theme + '.png') });
    await input.press('Escape');
  }
});

test('keeps arrow selection while waiting for body matches', async ({
  window,
  editorPage,
}, testInfo) => {
  await expect(editorPage.project).toHaveText('Default project');
  await editorPage.editor.press('ControlOrMeta+o');
  const search = window.getByRole('combobox');
  await expect(search).toBeFocused();
  await search.fill('wri');
  await window.keyboard.press('ArrowDown');
  const active = window.getByRole('option', { selected: true });
  await expect(window.getByRole('option')).toHaveCount(2);
  await expect(active).toHaveId('open-note-option-1');
  await search.press('ArrowUp');
  await expect(active).toHaveId('open-note-option-0');
  await expect(search).toHaveAttribute('aria-activedescendant', 'open-note-option-0');
  await search.press('ArrowDown');
  await expect(active).toHaveId('open-note-option-1');
  await expect(search).toHaveAttribute('aria-activedescendant', 'open-note-option-1');
  await expect(active).toBeInViewport({ ratio: 0.99 });
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: testInfo.outputPath('filtered-selection.png') });
  const title = await active.locator('span').first().innerText();
  await search.press('Enter');
  await expect(window.getByRole('heading', { name: title, exact: true, level: 2 })).toBeVisible();
});

test('renames from the heading and restores the title in Recent and search', async ({
  dataDir,
}) => {
  let app = await launchElectron(dataDir);
  try {
    let window = await app.firstWindow();
    const page = new EditorPage(window);
    await expect(page.project).toHaveText('Default project');
    await page.editor.fill('Saved body');
    await page.editor.press('ControlOrMeta+s');
    await page.saveDialog.getByLabel('Note title').fill('Before rename');
    await page.saveDialog.getByRole('button', { name: 'Save' }).click();
    const heading = window.getByRole('heading', { name: 'Before rename', exact: true });
    const input = heading.getByRole('textbox', { name: 'Note title' });
    const transparent = 'rgba(0, 0, 0, 0)';
    await expect(input).toHaveCSS('background-color', transparent);
    await expect(input).toHaveCSS('cursor', 'pointer');
    const available = await heading.evaluate((element) => element.clientWidth);
    expect(await input.evaluate((element) => element.clientWidth)).toBeLessThan(available);
    await window.screenshot({ path: test.info().outputPath('idle.png') });
    await input.click({ position: { x: 3, y: 3 } });
    await expect(input).not.toHaveCSS('background-color', transparent);
    await expect(input).toHaveCSS('cursor', 'text');
    await expect(window.getByRole('dialog')).toHaveCount(0);
    await expect(input).toHaveValue('Before rename');
    await expectNoAccessibilityViolations(window);
    await window.screenshot({ path: test.info().outputPath('rename.png') });
    const originalBody = await page.editor.innerText();
    await input.fill('   ');
    await input.press('Enter');
    await expect(input).toHaveValue('Before rename');
    await input.fill('Long title '.repeat(30));
    expect(await input.evaluate((element) => element.clientWidth)).toBeLessThanOrEqual(available);
    await input.press('Escape');
    await expect(input).toHaveValue('Before rename');
    await expect(input).toHaveCSS('background-color', transparent);
    await input.fill('On blur');
    await page.editor.click();
    await expect(window.getByRole('heading', { name: 'On blur' })).toBeVisible();
    const renamed = window.getByRole('heading', { name: 'On blur' }).getByRole('textbox');
    await renamed.fill('  Revised title  ');
    await renamed.press('Enter');
    const explorer = window.getByRole('complementary', { name: 'Project explorer' });
    await expect(explorer.getByRole('button', { name: 'Revised title' })).toBeVisible();
    expect(await page.editor.innerText()).toBe(originalBody);
    await expect(window.getByText('Saved locally')).toBeVisible();
    await app.close();

    app = await launchElectron(dataDir);
    window = await app.firstWindow();
    await expect(window.getByRole('heading', { name: 'Revised title', level: 2 })).toBeVisible();
    await expect(new EditorPage(window).editor).toContainText('Saved body');
    await window.getByRole('button', { name: 'Recent', exact: true }).click();
    await expect(
      window
        .getByRole('complementary', { name: 'Project explorer' })
        .getByRole('button', { name: 'Revised title' }),
    ).toBeVisible();
    await openNoteMenu(app);
    await window.getByRole('combobox').fill('Revised title');
    await expect(window.getByRole('option', { name: /Revised title/ })).toBeVisible();
  } finally {
    await app.close();
  }
});
