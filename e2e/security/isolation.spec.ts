import { readFile } from 'node:fs/promises';
import { expect, test } from '../fixtures';

test('isolates the editor and blocks inline scripts, remote connections and navigation', async ({
  app,
  window,
  editorPage,
}) => {
  await expect(editorPage.editor).toBeVisible();
  const packaged = Boolean(process.env['FEDER_EXECUTABLE']);
  const state = await app.evaluate(({ app, BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const renderer = app.getAppMetrics().find((item) => item.pid === contents.getOSProcessId());
    return {
      packaged: app.isPackaged,
      sandboxed: renderer?.sandboxed,
      pid: contents.getOSProcessId(),
      mainPid: process.pid,
      preferences: (
        contents as typeof contents & { getLastWebPreferences(): unknown }
      ).getLastWebPreferences(),
      version: process.versions.electron,
      noSandbox: app.commandLine.hasSwitch('no-sandbox'),
    };
  });
  expect(state.packaged).toBe(packaged);
  expect(state.preferences).toMatchObject({
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webviewTag: false,
    allowRunningInsecureContent: false,
  });
  if (packaged) {
    console.info(process.platform, state.version);
    expect(state.noSandbox).toBe(false);
    if (process.platform === 'linux') {
      // Electron only reports ProcessMetric.sandboxed on macOS and Windows.
      // Compare with the browser to exclude inherited container restrictions.
      const status = (pid: number) => readFile('/proc/' + String(pid) + '/status', 'utf8');
      const [renderer, browser] = await Promise.all([status(state.pid), status(state.mainPid)]);
      expect(renderer).toMatch(/^NoNewPrivs:\s+1$/m);
      expect(renderer).toMatch(/^Seccomp:\s+2$/m);
      const filters = (data: string) => Number(/^Seccomp_filters:\s+(\d+)$/m.exec(data)?.[1]);
      expect(filters(renderer)).toBeGreaterThan(filters(browser));
    } else {
      expect(state.sandboxed).toBe(true);
    }
  }
  const initial = window.url();
  const policy = await window.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (event) =>
      violations.push(event.effectiveDirective),
    );
    const script = document.createElement('script');
    script.textContent = "document.title = 'Unexpected script'";
    document.body.append(script);
    await fetch('https://invalid.invalid/').catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 100));
    return {
      violations,
      globals: ['require', 'process', 'Buffer', 'ipcRenderer'].filter(
        (key) => key in globalThis.window,
      ),
      bridge: typeof globalThis.window.electronAPI?.getProjects,
      raw: 'invoke' in (globalThis.window.electronAPI ?? {}),
      title: document.title,
    };
  });
  expect(policy.globals).toEqual([]);
  expect(policy.bridge).toBe('function');
  expect(policy.raw).toBe(false);
  expect(policy.title).not.toBe('Unexpected script');
  expect(policy.violations).toEqual(expect.arrayContaining(['script-src-elem', 'connect-src']));
  // A dirty draft would raise a native discard prompt before the navigation check.
  await editorPage.editor.fill('Editing still works');
  await expect(editorPage.editor).toContainText('Editing still works');
  await editorPage.newNote.click();
  await editorPage.unsavedDialog.getByRole('button', { name: 'Discard' }).click();
  await expect(editorPage.editor).toBeEmpty();
  const prevented = await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    return new Promise<boolean>((resolve) => {
      contents.once('will-navigate', (event) => {
        resolve(event.defaultPrevented);
      });
      void contents.executeJavaScript("location.assign('file:///forbidden.html')");
    });
  });
  expect(prevented).toBe(true);
  expect(window.url()).toBe(initial);
});
