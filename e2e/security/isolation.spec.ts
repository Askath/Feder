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
    expect(state.sandboxed).toBe(true);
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
  await editorPage.editor.fill('Editing still works');
  await expect(editorPage.editor).toContainText('Editing still works');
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
