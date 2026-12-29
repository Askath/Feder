import { expectNoAccessibilityViolations } from '../../utils/accessibility';
import { _electron as electron } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { EditorPage } from '../../pages/editor-page';
import { expect, launchElectron, test } from '../../fixtures';

test('restores window size after restarting', async ({ dataDir }) => {
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    const launch = () =>
      launchElectron(
        dataDir,
        [],
        process.platform === 'darwin' ? './scripts/electron.sh' : undefined,
      );
    app = await launch();
    const window = await app.firstWindow();
    await expect(new EditorPage(window).editor).toBeVisible();
    expect(await app.evaluate(({ app }) => app.getName())).toBe('Feder');
    await expect(window).toHaveTitle('Feder');
    if (process.platform === 'darwin') {
      const name = execFileSync('osascript', [
        '-l',
        'JavaScript',
        '-e',
        `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${String(app.process().pid)}).localizedName.js`,
      ]);
      expect(name.toString().trim()).toBe('Feder');
      expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items[0].label)).toBe(
        'Feder',
      );
      expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(false);
    }
    expect(await realpath(await app.evaluate(({ app }) => app.getPath('userData')))).toBe(
      await realpath(dataDir),
    );
    const { initialSize, workAreaSize } = await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return {
        initialSize: win.getSize(),
        workAreaSize: screen.getDisplayMatching(win.getBounds()).workAreaSize,
      };
    });
    // Native windows are clamped to the available display on small CI monitors.
    // macOS may round the available height by a single device-independent pixel.
    expect(Math.abs(initialSize[0] - Math.min(1360, workAreaSize.width))).toBeLessThanOrEqual(1);
    expect(Math.abs(initialSize[1] - Math.min(860, workAreaSize.height))).toBeLessThanOrEqual(1);
    expect(
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize()),
    ).toEqual([800, 600]);
    const width = Math.min(900, workAreaSize.width);
    const height = Math.min(650, workAreaSize.height);
    await app.evaluate(
      ({ BrowserWindow }, { width, height }) => {
        BrowserWindow.getAllWindows()[0].setSize(width, height);
      },
      { width, height },
    );
    const resized = app;
    await expect
      .poll(() =>
        resized.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()),
      )
      .toEqual([width, height]);
    // Wait for the renderer to receive the resize before closing the window.
    await expect.poll(() => window.evaluate(() => innerWidth)).toBe(width);
    await app.close();
    app = undefined;
    const snapshot = await readFile(join(dataDir, 'window-bounds.json'), 'utf8');
    expect(JSON.parse(snapshot)).toMatchObject({ width, height });
    const reopened = await launch();
    app = reopened;
    await expect(new EditorPage(await reopened.firstWindow()).editor).toBeVisible();
    await expect
      .poll(() =>
        reopened.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()),
      )
      .toEqual([width, height]);
  } finally {
    await app?.close();
  }
});

test('Help opens the folder containing the application log', async ({ app, dataDir }) => {
  await app.firstWindow();
  const folder = await app.evaluate(({ Menu, shell }) => {
    const help = Menu.getApplicationMenu()?.items.find((item) => item.role === 'help');
    const item = help?.submenu?.getMenuItemById('open-logs-folder');
    if (!item) throw new Error('Missing logs menu item');
    return new Promise<string>((resolve) => {
      shell.openPath = (path) => {
        resolve(path);
        return Promise.resolve('');
      };
      (item.click as () => void)();
    });
  });
  expect(await realpath(folder)).toBe(await realpath(join(dataDir, 'logs')));
  expect(await readFile(join(folder, 'application.log'), 'utf8')).toContain('startup');
});

const showReset = (app: import('@playwright/test').ElectronApplication) =>
  app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('reset-library');
    if (!item) throw Error('Missing reset menu');
    (item.click as (...args: unknown[]) => void)(item, BrowserWindow.getAllWindows()[0]);
  });

test('Help requires explicit confirmation before permanent library reset', async ({
  app,
  window,
  editorPage,
  server,
}) => {
  await expect(editorPage.project).toHaveText('Default project');
  await showReset(app);
  const dialog = window.getByRole('dialog', { name: 'Permanently delete all library data?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(dialog).toHaveAccessibleDescription(
    'This cannot be undone. Feder will not create a backup.',
  );
  await expect(dialog.locator('svg')).toBeVisible();
  const button = dialog.getByRole('button', { name: 'Permanently delete library data' });
  const input = dialog.getByRole('textbox');
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: test.info().outputPath('reset-dark.png') });
  await input.fill('DELETE');
  await expect(button).toBeDisabled();
  await input.press('Escape');
  await expect(dialog).toBeHidden();
  await window.getByRole('button', { name: 'Dark mode', exact: true }).click();
  await expect(window.locator('html')).toHaveAttribute('data-theme', 'light');
  await showReset(app);
  await expect(dialog.locator('svg')).toBeVisible();
  await input.fill('DELETE LIBRARY');
  await input.press('Enter');
  await expect(button).toBeEnabled();
  await expectNoAccessibilityViolations(window);
  await window.screenshot({ path: test.info().outputPath('reset.png') });
  await button.click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => (await server.client.getProjects()).lastProjectId)
    .not.toBe('default');
  await expect(editorPage.project).toHaveText('Default project');
});

for (const mode of ['scoped', 'offline']) {
  test('Help blocks reset when ' + mode, async ({ server, dataDir }) => {
    if (mode === 'scoped') server.token = server.scopedToken;
    else server.url = 'http://127.0.0.1:1';
    const app = await launchElectron(dataDir);
    try {
      const page = await app.firstWindow();
      if (mode === 'scoped')
        await expect(new EditorPage(page).project).toHaveText('Default project');
      else await expect(page.getByText(/Library unavailable. Check/)).toBeVisible();
      await showReset(app);
      const dialog = page.getByRole('dialog', { name: 'Permanently delete all library data?' });
      await expect(dialog).toContainText(
        mode === 'scoped' ? 'Only the library owner' : 'Reset unavailable',
      );
      await expect(dialog.getByRole('textbox')).toHaveCount(0);
    } finally {
      await app.close();
    }
  });
}

test('Help refuses stale confirmation and reconnects after a reset elsewhere', async ({
  server,
  dataDir,
}) => {
  const app = await launchElectron(dataDir);
  try {
    const page = await app.firstWindow();
    await expect(new EditorPage(page).project).toHaveText('Default project');
    await showReset(app);
    const dialog = page.getByRole('dialog', { name: 'Permanently delete all library data?' });
    await dialog.getByRole('textbox').fill('DELETE LIBRARY');
    await server.client.createProject('Added elsewhere');
    await dialog.getByRole('button', { name: 'Permanently delete library data' }).click();
    await expect(dialog).toContainText('Reset canceled');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    const call = async (method: string, args: string[] = []) =>
      (
        await (
          await fetch(server.url + '/library', {
            method: 'POST',
            headers: { authorization: 'Bearer ' + server.token },
            body: JSON.stringify({ method, args }),
          })
        ).json()
      ).result;
    const { id } = await call('previewReset');
    const reload = page.waitForEvent('load');
    expect(await call('resetLibrary', [id, 'DELETE LIBRARY'])).toBe(true);
    await reload;
    await expect(new EditorPage(page).project).toHaveText('Default project');
  } finally {
    await app.close();
  }
  const restarted = await launchElectron(dataDir);
  try {
    const page = await restarted.firstWindow();
    await expect(new EditorPage(page).project).toHaveText('Default project');
    await expect(page.getByText('Welcome to Feder', { exact: true }).first()).toBeVisible();
  } finally {
    await restarted.close();
  }
});

test('Help announces permanent deletion in German', async ({ dataDir }) => {
  const initial = await launchElectron(dataDir);
  try {
    const first = await initial.firstWindow();
    await expect(new EditorPage(first).project).toHaveText('Default project');
    await first.evaluate(() => localStorage.setItem('feder.interfaceLanguage', 'de'));
  } finally {
    await initial.close();
  }
  const app = await launchElectron(dataDir);
  try {
    const page = await app.firstWindow();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await showReset(app);
    const dialog = page.getByRole('dialog', {
      name: 'Alle Daten der Bibliothek endgültig löschen?',
    });
    await expect(dialog).toHaveAccessibleDescription(
      'Dies kann nicht rückgängig gemacht werden. Feder erstellt keine Sicherungskopie.',
    );
    await expect(
      dialog.getByRole('button', { name: 'Bibliotheksdaten endgültig löschen' }),
    ).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  } finally {
    await app.close();
  }
});
