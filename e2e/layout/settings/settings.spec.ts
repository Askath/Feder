import { type Page } from '@playwright/test';
import { expect, launchElectron, test } from '../../fixtures';
import { EditorPage } from '../../pages/editor-page';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

async function openSettings(window: Page) {
  const sidebar = window.getByRole('button', { name: 'Toggle sidebar' });
  if ((await sidebar.getAttribute('aria-expanded')) === 'false') await sidebar.click();
  const settings = new EditorPage(window).settings;
  await settings.click();
  const dialog = window.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog.getByRole('button', { name: 'Font', exact: true })).toBeFocused();
  return { dialog, settings };
}

test('applies editor typography, keeps undo history, and restores preferences on launch', async ({
  dataDir,
}, testInfo) => {
  let app = await launchElectron(dataDir);
  try {
    let window = await app.firstWindow();
    const editor = new EditorPage(window).editor;
    const preview = window.getByRole('region', { name: 'Markdown preview' });
    await editor.fill('Draft note');
    await expect(preview).toContainText('Draft note');
    const originalPreviewFont = await preview.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.fontFamily, style.fontSize];
    });
    const { dialog, settings } = await openSettings(window);
    await expectNoAccessibilityViolations(window);
    await window.screenshot({ path: testInfo.outputPath('editor-settings.png') });
    await dialog.getByRole('button', { name: 'Theme', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Theme', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Font', exact: true }).click();
    const family = dialog.getByLabel('Font family');
    const installed = family
      .locator('option')
      .filter({ hasText: /^[A-Za-z ]+$/ })
      .filter({ hasNotText: /^(Default|Menlo|Consolas|Courier New)$/ })
      .first();
    const name = await installed.innerText();
    const expectedFont = new RegExp(name);
    await family.selectOption({ label: name });
    await dialog.getByLabel('Font size').fill('24');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(settings).toBeFocused();
    await expect(editor).toHaveCSS('font-size', '24px');
    await expect(editor).toHaveCSS('font-family', expectedFont);
    await expect(editor).toContainText('Draft note');
    await expect(preview).toHaveCSS('font-family', originalPreviewFont[0]);
    await expect(preview).toHaveCSS('font-size', originalPreviewFont[1]);
    await editor.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect(editor).toBeEmpty();
    await app.close();

    app = await launchElectron(dataDir);
    window = await app.firstWindow();
    await expect(new EditorPage(window).editor).toHaveCSS('font-size', '24px');
    await expect(new EditorPage(window).editor).toHaveCSS('font-family', expectedFont);
    const reopened = await openSettings(window);
    await expect(reopened.dialog.getByLabel('Font family')).toHaveValue(name);
    await expect(reopened.dialog.getByLabel('Font size')).toHaveValue('24');
    await reopened.dialog.getByLabel('Font size').fill('18');
    await reopened.dialog.getByLabel('Font size').press('Escape');
    await expect(reopened.settings).toBeFocused();
    await expect(new EditorPage(window).editor).toHaveCSS('font-size', '24px');
  } finally {
    await app.close();
  }
});

test('switches application themes and retains the draft', async ({
  window,
  editorPage,
}, testInfo) => {
  await editorPage.editor.fill('# Reading\n\nSome **Markdown** and `code`.');
  for (const [label, id] of [
    ['Raven Light', 'light'],
    ['Raven Dark', 'dark'],
    ['Notebooks Light', 'light'],
    ['Notebooks Dark', 'dark'],
  ]) {
    const { dialog } = await openSettings(window);
    await dialog.getByRole('button', { name: 'Theme', exact: true }).click();
    await dialog.getByRole('radio', { name: new RegExp(label) }).check();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(window.locator('html')).toHaveAttribute('data-theme', id);
    const raven = label.startsWith('Raven');
    await expect(window.locator('html')).toHaveAttribute(
      'data-palette',
      raven ? 'raven' : 'notebooks',
    );
    if (raven) {
      await expect(window.locator('html')).toHaveCSS(
        '--canvas',
        id === 'dark' ? /^#17181a$/i : /^#f5f0e8$/i,
      );
    } else {
      await expect(window.locator('#sidebar')).toHaveCSS('backdrop-filter', 'none');
    }
    await expect(editorPage.editor).toContainText('Reading');
    await expectNoAccessibilityViolations(window);
    await window.screenshot({ path: testInfo.outputPath(label + '.png') });
  }
});

test('Raven glass follows the toolbar mode and reduced transparency preference', async ({
  app,
  window,
  editorPage,
}, info) => {
  test.slow();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1360, 860);
  });
  const cdp = await window.context().newCDPSession(window);
  const setTransparency = (value: 'reduce' | 'no-preference') =>
    cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value }],
    });

  await editorPage.editor.fill('# Field notes\n\nKeep this draft when switching modes.');
  const picker = await openSettings(window);
  await picker.dialog.getByRole('button', { name: 'Theme', exact: true }).click();
  await picker.dialog.getByRole('radio', { name: /Raven Light/ }).check();
  await picker.dialog.getByRole('button', { name: 'Save', exact: true }).click();
  const explorer = window.getByRole('button', { name: 'Toggle project explorer', exact: true });
  if ((await explorer.getAttribute('aria-expanded')) === 'false') await explorer.click();
  const root = window.locator('html');
  const toggle = window.getByRole('button', { name: 'Dark mode', exact: true });
  const panels = [
    window.locator('#sidebar'),
    window.locator('.notes > .explorer-panel'),
    window.locator('app-toolbar [role="toolbar"]'),
  ];

  for (const mode of ['Light', 'Dark']) {
    await setTransparency('no-preference');
    if (mode === 'Dark') await toggle.click();
    await expect(root).toHaveAttribute('data-palette', 'raven');
    await expect(root).toHaveAttribute('data-theme', mode.toLowerCase());
    await expect(editorPage.editor).toContainText('Keep this draft');
    for (const panel of panels) {
      await expect(panel).toBeVisible();
      await expect(panel).toHaveCSS('backdrop-filter', /blur\([1-9]/);
    }
    const preview = window.getByRole('region', { name: 'Markdown preview' });
    await expect(preview.getByRole('heading', { name: 'Field notes' })).toHaveCSS(
      'font-family',
      /Cormorant Garamond/,
    );
    await expect(editorPage.editor).toHaveCSS('filter', 'none');
    const divider = window.getByRole('separator', { name: 'Resize preview' });
    const sheet = window.locator('app-editor');
    await expect(sheet).toHaveCSS('border-top-left-radius', /[1-9]\d*px/);
    await expect(sheet.locator('.source')).toHaveCSS('border-top-right-radius', '0px');
    await expect(preview).toHaveCSS('border-top-left-radius', '0px');
    const header = window.locator('.notes .explorer-panel > header');
    await expect(header).toHaveCSS('border-bottom-width', '0px');
    await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const [folders, notes] = panels;
    const seam = async () => {
      const left = await folders.boundingBox();
      const right = await notes.boundingBox();
      if (!left || !right) throw new Error('Both library panes must be visible');
      return Math.abs(right.x - left.x - left.width);
    };
    await expect.poll(seam).toBeLessThan(1);
    await expect(folders).toHaveCSS('border-top-right-radius', '0px');
    await expect(notes).toHaveCSS('border-top-left-radius', '0px');
    const resize = window.getByRole('separator', { name: 'Resize folders' });
    const originalWidth = (await folders.boundingBox())!.width;
    await resize.press('ArrowLeft');
    await expect.poll(async () => (await folders.boundingBox())!.width).toBeLessThan(originalWidth);
    await expect.poll(seam).toBeLessThan(1);
    await resize.press('ArrowRight');
    await explorer.click();
    await expect(folders).toHaveCSS('border-top-right-radius', /[1-9]\d*px/);
    await explorer.click();
    await editorPage.sidebarToggle.click();
    await expect(notes).toHaveCSS('border-top-left-radius', /[1-9]\d*px/);
    await editorPage.sidebarToggle.click();
    await expect.poll(seam).toBeLessThan(1);
    await expect(window.locator('.note-header')).toHaveCSS('padding-top', '10px');
    const initialSplit = await divider.getAttribute('aria-valuenow');
    if (!initialSplit) throw new Error('Missing preview split value');
    await divider.press('ArrowRight');
    await expect(divider).not.toHaveAttribute('aria-valuenow', initialSplit);
    await divider.press('ArrowLeft');
    await expect(divider).toHaveAttribute('aria-valuenow', initialSplit);
    await editorPage.editor.focus();
    await window.screenshot({ path: info.outputPath('raven-' + mode + '.png') });

    const { dialog, settings } = await openSettings(window);
    await expect(dialog).toHaveCSS('backdrop-filter', /blur\([1-9]/);
    await expectNoAccessibilityViolations(window);
    await dialog.getByRole('button', { name: 'Theme', exact: true }).click();
    await expect(dialog.getByRole('radio', { name: new RegExp('Raven ' + mode) })).toBeChecked();
    await expectNoAccessibilityViolations(window);
    await window.screenshot({ path: info.outputPath('raven-' + mode + '-settings.png') });

    await setTransparency('reduce');
    for (const panel of [...panels, dialog]) {
      await expect(panel).toHaveCSS('backdrop-filter', 'none');
    }
    await window.keyboard.press('Escape');
    await expect(settings).toBeFocused();
    await expectNoAccessibilityViolations(window);
  }
  await cdp.detach();
});

test('toolbar toggles theme and settings reflects the saved selection', async ({
  window,
  editorPage,
}, testInfo) => {
  await editorPage.editor.fill('Unsaved toolbar draft');
  const toggle = window.getByRole('button', { name: 'Dark mode', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(window.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(editorPage.editor).toContainText('Unsaved toolbar draft');
  const { dialog } = await openSettings(window);
  await dialog.getByRole('button', { name: 'Theme', exact: true }).click();
  await expect(dialog.getByRole('radio', { name: /Notebooks Light/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: testInfo.outputPath('toolbar-theme.png') });
});

test('distinguishes hovered, selected and focused Settings pages in both themes', async ({
  window,
}) => {
  test.slow(); // Check all four pages with keyboard and pointer in each theme.
  for (const theme of ['dark', 'light']) {
    await expect(window.locator('html')).toHaveAttribute('data-theme', theme);
    const { dialog } = await openSettings(window);
    const pages = dialog.getByRole('group', { name: 'Settings pages' });
    const [font, appearance, css, shortcuts] = ['Font', 'Theme', 'Custom CSS', 'Shortcuts'].map(
      (name) => pages.getByRole('button', { name, exact: true }),
    );
    for (const [selected, other, key] of [
      [font, appearance, 'Tab'],
      [appearance, css, 'Tab'],
      [css, shortcuts, 'Tab'],
      [shortcuts, css, 'Shift+Tab'],
    ] as const) {
      await expect(selected).toHaveAttribute('aria-pressed', 'true');
      await expect(other).toHaveAttribute('aria-pressed', 'false');
      await selected.hover();
      const idleText = await other.evaluate((el) => getComputedStyle(el).color);
      await expect(selected).not.toHaveCSS('color', idleText);
      await expect(selected).toHaveCSS('text-decoration-line', 'none');
      const selectedColor = await selected.evaluate((el) => getComputedStyle(el).backgroundColor);
      const idle = await other.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(selectedColor).not.toBe(idle);
      await other.hover();
      await expect(other).toHaveCSS('cursor', 'pointer');
      await expect(other).not.toHaveCSS('background-color', idle);
      await expect(other).not.toHaveCSS('background-color', selectedColor);
      await selected.press(key);
      await expect(other).toBeFocused();
      await expect(other).toHaveCSS('outline-width', '2px');
      await other.press('Enter');
      await expect(other).toHaveAttribute('aria-pressed', 'true');
      await expect(selected).toHaveAttribute('aria-pressed', 'false');
    }
    await expectNoAccessibilityViolations(window);
    await window.keyboard.press('Escape');
    if (theme === 'dark') await window.getByRole('button', { name: 'Dark mode' }).click();
  }
});

test('imports a GitHub theme into the draft and saves an offline copy', async ({
  window,
}, info) => {
  const raw = 'https://raw.githubusercontent.com/owner/repo/main/theme.css';
  const css = '.sidebar { letter-spacing: 2px; }';
  let requests = 0;
  await window.route(raw, async (route) => {
    requests++;
    await route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'text/plain',
      body: requests === 1 ? '@import "remote.css";' : css,
    });
  });
  const { dialog } = await openSettings(window);
  await dialog.getByRole('button', { name: 'Custom CSS' }).click();
  const draft = dialog.getByLabel('Workspace stylesheet');
  await draft.fill('.preview { color: red; }');
  const link = dialog.getByLabel('GitHub Raw URL');
  await link.fill(raw);
  await link.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('plain CSS');
  await expect(draft).toHaveValue('.preview { color: red; }');
  await dialog.getByRole('button', { name: 'Load URL' }).click();
  await expect(draft).toHaveValue(css);
  await expect(window.locator('.sidebar')).not.toHaveCSS('letter-spacing', '2px');
  await expectNoAccessibilityViolations(window);
  await dialog.screenshot({ path: info.outputPath('github-css.png') });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.locator('.sidebar')).toHaveCSS('letter-spacing', '2px');
  await window.reload();
  await expect(window.locator('.sidebar')).toHaveCSS('letter-spacing', '2px');
  expect(requests).toBe(2);
});
