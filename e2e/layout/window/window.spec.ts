import { _electron as electron } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { EditorPage } from '../../pages/editor-page';
import { expect, test } from '../../fixtures';

test('restores window size after restarting', async ({ dataDir }) => {
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    const launch = () =>
      electron.launch({
        executablePath: process.platform === 'darwin' ? './scripts/electron.sh' : undefined,
        args: ['.', `--user-data-dir=${dataDir}`],
      });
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
