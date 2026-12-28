import type { ElectronApplication, Page, TestInfo } from '@playwright/test';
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
    // This test leaves a dirty draft in an isolated profile.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 1;
    });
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

test('restores the native Linux canvas from the saved palette on launch', async ({ dataDir }) => {
  test.skip(process.platform !== 'linux', 'Linux native window backing');
  let app = await launchElectron(dataDir);
  const nativeColor = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase(),
    );
  try {
    let window = await app.firstWindow();
    await expect(new EditorPage(window).editor).toBeVisible();
    await expect.poll(nativeColor).toBe('#2c2a2e');
    const { dialog } = await openSettings(window);
    await dialog.getByRole('button', { name: 'Theme', exact: true }).click();
    await dialog.getByRole('radio', { name: /Raven Light/ }).check();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(nativeColor).toBe('#f5f0e8');
    await app.close();

    app = await launchElectron(dataDir);
    window = await app.firstWindow();
    await expect(window.locator('html')).toHaveAttribute('data-palette', 'raven');
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect.poll(nativeColor).toBe('#f5f0e8');
  } finally {
    await app.close();
  }
});

async function showWorkspace(app: ElectronApplication, window: Page) {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1440, 950);
  });
  const explorer = window.getByRole('button', { name: 'Toggle project explorer', exact: true });
  if ((await explorer.getAttribute('aria-expanded')) === 'false') await explorer.click();
  return explorer;
}

test('switches application themes and retains the draft', async ({
  app,
  window,
  editorPage,
}, testInfo) => {
  await showWorkspace(app, window);
  await editorPage.editor.fill('# Reading\n\nSome **Markdown** and `code`.');
  const root = window.locator('html');
  const layout = () =>
    window.evaluate(async () => {
      await document.fonts.ready;
      const rect = (selector: string) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        if (!box?.width || !box.height) throw new Error('Missing workspace pane: ' + selector);
        return [box.x, box.y, box.width, box.height];
      };
      return {
        folders: rect('#sidebar'),
        notes: rect('.notes > .explorer-panel'),
        toolbar: rect('app-toolbar [role="toolbar"]'),
        title: rect('.note-header'),
        sheet: rect('app-editor'),
        source: rect('app-editor .source'),
        preview: rect('app-editor .reading'),
      };
    });
  let baseline: Awaited<ReturnType<typeof layout>> | undefined;
  const colors = new Set<string>();
  for (const [label, palette, mode] of [
    ['Raven Light', 'raven', 'light'],
    ['Raven Dark', 'raven', 'dark'],
    ['Notebooks Light', 'notebooks', 'light'],
    ['Notebooks Dark', 'notebooks', 'dark'],
  ]) {
    const { dialog } = await openSettings(window);
    await dialog.getByRole('button', { name: 'Theme', exact: true }).click();
    await dialog.getByRole('radio', { name: new RegExp(label) }).check();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(root).toHaveAttribute('data-theme', mode);
    await expect(root).toHaveAttribute('data-palette', palette);
    await expect(window.locator('app-root')).toHaveClass(/\brv-workspace\b/);
    await expect(window.locator('body')).toHaveCSS('font-family', /DM Sans/);
    if (process.platform === 'linux') {
      const canvas = await root.evaluate((element) =>
        getComputedStyle(element).getPropertyValue('--canvas').trim().toLowerCase(),
      );
      await expect
        .poll(() =>
          app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase(),
          ),
        )
        .toBe(canvas);
    }

    if (palette === 'raven') {
      await expect(root).toHaveCSS('--canvas', mode === 'dark' ? /^#17181a$/i : /^#f5f0e8$/i);
    }
    const color = await window
      .locator('app-editor')
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(colors.has(color), label + ' has a distinct editor surface').toBe(false);
    colors.add(color);
    await expect(window.locator('.preview strong')).toHaveText('Markdown');
    baseline ??= await layout();
    await expect
      .poll(layout, { message: label + ' preserves workspace geometry' })
      .toEqual(baseline);
    await expect(editorPage.editor).toContainText('Reading');
    await expectNoAccessibilityViolations(window);
    await window.screenshot({ path: testInfo.outputPath(label + '.png') });
  }
});

for (const palette of ['Raven', 'Notebooks']) {
  test(
    palette + ' glass follows the toolbar mode and reduced transparency preference',
    async ({ app, window, editorPage }, info) => {
      test.slow();
      await checkGlass(palette, app, window, editorPage, info);
    },
  );
}

async function checkGlass(
  palette: string,
  app: ElectronApplication,
  window: Page,
  editorPage: EditorPage,
  info: TestInfo,
) {
  const explorer = await showWorkspace(app, window);
  const cdp = await window.context().newCDPSession(window);
  const setTransparency = (value: 'reduce' | 'no-preference') =>
    cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value }],
    });

  const title = window.getByRole('textbox', { name: 'Note title' });
  await title.fill('Ravens at first light');
  await title.press('Enter');
  await editorPage.editor.fill(
    [
      '---',
      'tags: [Birds, Coast]',
      '---',
      '',
      '## Above the cove',
      '',
      'Two ravens lifted from the cliff just as the sun reached the water. For a minute they flew into the morning haze.',
      '',
      '## In the field',
      '',
      '- A low call from the ridge',
      '- Wedge-shaped tails in silhouette',
      '- A flash of violet on the wings',
      '',
      '> The wind did most of the work.',
      '',
      '## Next visit',
      '',
      'Bring the long lens before the tide turns.',
    ].join('\n'),
  );
  const picker = await openSettings(window);
  await picker.dialog.getByRole('button', { name: 'Theme', exact: true }).click();
  await picker.dialog.getByRole('radio', { name: new RegExp(palette + ' Light') }).check();
  await picker.dialog.getByRole('button', { name: 'Save', exact: true }).click();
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
    await expect(root).toHaveAttribute('data-palette', palette.toLowerCase());
    await expect(root).toHaveAttribute('data-theme', mode.toLowerCase());
    await expect(editorPage.editor).toContainText('Two ravens lifted');
    await expect(title).toHaveValue('Ravens at first light');

    for (const panel of panels) {
      await expect(panel).toBeVisible();
      const blur = panel === panels[2] ? /blur\(24px\)/ : /blur\(12px\)/;
      await expect(panel).toHaveCSS('backdrop-filter', blur);
    }
    const preview = window.getByRole('region', { name: 'Markdown preview' });
    await expect(preview.getByRole('heading', { name: 'Above the cove' })).toHaveCSS(
      'font-family',
      /Cormorant Garamond/,
    );
    await expect(editorPage.editor).toHaveCSS('filter', 'none');
    const divider = window.getByRole('separator', { name: 'Resize preview' });
    const sheet = window.locator('app-editor');
    await expect(window.locator('app-root')).toHaveCSS('padding', '0px');
    for (const panel of [panels[2], sheet]) {
      await expect(panel).toHaveCSS('border-top-right-radius', '0px');
      await expect(panel).toHaveCSS('border-right-width', '0px');
    }
    await expect(sheet).toHaveCSS('background-color', /^rgb\(/);
    const solid = await sheet.evaluate((element) => getComputedStyle(element).backgroundColor);
    if (palette === 'Raven') {
      expect(solid).toBe(mode === 'Light' ? 'rgb(255, 252, 248)' : 'rgb(33, 34, 37)');
    }
    await expect(sheet).toHaveCSS('backdrop-filter', 'none');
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
    await expect(folders).toHaveCSS('border-top-left-radius', '0px');
    await expect(folders).toHaveCSS('border-left-width', '0px');
    await expect(folders).toHaveCSS('border-top-right-radius', '0px');
    await expect(notes).toHaveCSS('border-top-left-radius', '0px');
    const resize = window.getByRole('separator', { name: 'Resize folders' });
    const folderWidth = async () => {
      const bounds = await folders.boundingBox();
      if (!bounds) throw new Error('Folders must be visible while resizing');
      return bounds.width;
    };
    const originalWidth = await folderWidth();
    await resize.press('ArrowLeft');
    await expect.poll(folderWidth).toBeLessThan(originalWidth);
    await expect.poll(seam).toBeLessThan(1);
    await resize.press('ArrowRight');
    await explorer.click();
    await expect(folders).toHaveCSS('border-top-right-radius', /[1-9]\d*px/);
    await explorer.click();
    await editorPage.sidebarToggle.click();
    await expect(notes).toHaveCSS('border-top-left-radius', '0px');
    await expect(notes).toHaveCSS('border-left-width', '0px');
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
    await window.screenshot({
      path: info.outputPath(palette.toLowerCase() + '-' + mode + '.png'),
    });

    const { dialog, settings } = await openSettings(window);
    await expect(dialog).toHaveCSS('backdrop-filter', /blur\(24px\)/);
    await expect(dialog.getByLabel('Interface language')).toHaveClass(/\brv-input\b/);
    await expect(dialog.getByRole('group', { name: 'Settings pages' })).toHaveCSS(
      'backdrop-filter',
      'none',
    );
    await expectNoAccessibilityViolations(window);
    await dialog.getByRole('button', { name: 'Theme', exact: true }).click();
    await expect(
      dialog.getByRole('radio', { name: new RegExp(palette + ' ' + mode) }),
    ).toBeChecked();
    await expectNoAccessibilityViolations(window);
    await window.screenshot({
      path: info.outputPath(palette.toLowerCase() + '-' + mode + '-settings.png'),
    });

    await setTransparency('reduce');
    for (const panel of [...panels, dialog]) {
      await expect(panel).toHaveCSS('backdrop-filter', 'none');
      await expect(panel).toHaveCSS('background-color', solid);
    }
    await window.keyboard.press('Escape');
    await expect(settings).toBeFocused();
    await expectNoAccessibilityViolations(window);
  }
  await cdp.detach();
}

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

test('Raven library controls follow the current accent and leave storage unchanged on cancel', async ({
  window,
  editorPage,
}) => {
  const { dialog } = await openSettings(window);
  const tab = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
  await tab('Theme');
  await dialog.getByRole('radio', { name: /Raven Light/ }).check();
  await tab('Save');
  await expect(dialog).toBeHidden();
  for (const accent of ['rgb(103, 81, 127)', 'rgb(187, 169, 211)']) {
    await editorPage.settings.click();
    await tab('Library');
    const local = dialog.getByRole('radio', { name: /Local/ });
    await expect(local).toBeChecked();
    await expect(local).toHaveCSS('accent-color', accent);
    await dialog.getByRole('radio', { name: /Cloud/ }).check();
    await expect(dialog.getByLabel('Server URL')).toHaveClass(/\brv-input\b/);
    await expect(dialog.getByLabel('Access token')).toHaveClass(/\brv-input\b/);
    await expectNoAccessibilityViolations(window);
    await tab('Cancel');
    await expect(dialog).toBeHidden();
    await window.getByRole('button', { name: 'Dark mode', exact: true }).click();
  }
});
