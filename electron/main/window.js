const { translate: t } = require('./language');
const { recordSecurityEvent } = require('./security-events');
const { app, BrowserWindow, screen, shell } = require('electron');
const path = require('node:path');

const { minimum, readBounds, saveBounds } = require('./window-bounds');
const { windowBackground } = require('./window-background');

const productionPreferences = Object.freeze({
  preload: path.join(__dirname, '../preload/index.js'),
  contextIsolation: true,
  sandbox: true,
  webSecurity: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webviewTag: false,
  allowRunningInsecureContent: false,
});

function createWindow() {
  const directory = app.getPath('userData');
  const primary = screen.getPrimaryDisplay();
  const displays = [
    primary,
    ...screen.getAllDisplays().filter((display) => display.id !== primary.id),
  ];
  const bounds = readBounds(
    directory,
    displays.map((display) => display.workArea),
  );
  const win = new BrowserWindow({
    name: 'Feder',
    ...windowBackground(),
    ...(bounds ?? { width: 1360, height: 860 }),
    ...minimum,
    // Preserve native display modes and migrate existing profiles on their first launch.
    windowStatePersistence: { bounds: !bounds, displayMode: true },
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : {}),
    webPreferences: { ...productionPreferences },
  });
  win.webContents.on('will-prevent-unload', (event) => {
    const answer = require('electron').dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: t('Discard unsaved edits?'),
      detail: t('Keep editing to save your changes before leaving.'),
      buttons: [t('Keep editing'), t('Discard')],
      defaultId: 0,
      cancelId: 0,
    });
    if (answer === 1) event.preventDefault();
  });
  win.on('close', () => saveBounds(directory, win.getNormalBounds()));
  const openExternal = (target) => {
    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return;
    }
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      void shell.openExternal(parsed.href).catch(() => {
        recordSecurityEvent('operation-failed');
      });
    }
  };
  win.webContents.on('will-navigate', (event, target) => {
    event.preventDefault();
    openExternal(target);
  });
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    openExternal(target);
    return { action: 'deny' };
  });
  void win.loadFile(path.join(__dirname, '../../dist/browser/index.html'));
  return win;
}

module.exports = { createWindow };
