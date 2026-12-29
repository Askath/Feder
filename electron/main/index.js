// @ts-check
const { recordSecurityEvent } = require('./security-events');
const { translate: t } = require('./language');
const { notify } = require('./ipc-router');
const { openLibraryFolder, restoreLibraryFolder } = require('./library-folder');
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
restoreLibraryFolder(app);
const { startLogging, logApp } = require('./logs');
const { enqueueImport, pickMarkdown } = require('./markdown-import');
const {
  registerNoteHandlers,
  closeLibrary,
  resetLibrary,
  setNoteMenu,
  copyActiveIdentifiers,
  queueProjectMenu,
} = require('./notes-ipc');
const { createWindow } = require('./window');

process.on('uncaughtException', () => {
  logApp('uncaught-exception');
  recordSecurityEvent('operation-failed');
});

const { markdownArguments } = require('./cli');
const files = markdownArguments(process.argv, process.cwd());
if (!app.requestSingleInstanceLock({ files })) {
  app.exit(0);
}
const logs = app.commandLine.hasSwitch('user-data-dir')
  ? require('node:path').join(app.getPath('userData'), 'logs')
  : app.getPath('logs');
startLogging(logs, app.getVersion());
app.on('render-process-gone', (_event, _contents, { reason, exitCode }) => {
  logApp('render-process-gone', { reason, exitCode });
});
app.on('child-process-gone', (_event, { type, reason, exitCode }) => {
  logApp('child-process-gone', { type, reason, exitCode });
});
app.on('will-quit', () => logApp('shutdown'));
registerNoteHandlers();
files.forEach(enqueueImport);
app.on('second-instance', (_event, _argv, _directory, data) => {
  if (
    data &&
    typeof data === 'object' &&
    'files' in data &&
    Array.isArray(data.files) &&
    data.files.length
  ) {
    for (const file of data.files) {
      if (typeof file === 'string') enqueueImport(file);
    }
    return;
  }
  const window = BrowserWindow.getAllWindows()[0] ?? createWindow();
  if (window.isMinimized()) window.restore();
  window.focus();
});

app.on('open-file', (event, filename) => {
  event.preventDefault();
  enqueueImport(filename);
});

/** @param {import('../../shared/desktop-api').ProjectCommand} command @param {Electron.BaseWindow | undefined} focusedWindow */
function showProjectDialog(command, focusedWindow) {
  const window =
    focusedWindow instanceof BrowserWindow
      ? focusedWindow
      : (BrowserWindow.getAllWindows()[0] ?? createWindow());
  queueProjectMenu(window, command);
}

function confirmLibraryReset() {
  const answer = dialog.showMessageBoxSync({
    type: 'warning',
    message: t('Reset the entire note library?'),
    detail: t(
      'This permanently deletes all projects, folders, notes and unsaved edits. The Default project will be recreated with three starter notes and four templates. Editor preferences will be kept.',
    ),
    buttons: [t('Cancel'), t('Reset Library')],
    defaultId: 0,
    cancelId: 0,
  });
  if (answer !== 1) return;
  try {
    resetLibrary();
  } catch {
    recordSecurityEvent('operation-failed');
    dialog.showErrorBox(t('Library reset failed'), t('Could not reset the note library.'));
    return;
  }
  for (const window of BrowserWindow.getAllWindows()) window.reload();
}

function installMenu() {
  const previous = Menu.getApplicationMenu();
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [/** @type {const} */ ({ role: 'appMenu' })] : []),
      {
        label: t('File'),
        submenu: [
          {
            id: 'new-project',
            label: t('New Project…'),
            accelerator: 'CommandOrControl+Shift+N',
            click: (_item, window) => showProjectDialog('new', window),
          },
          {
            id: 'open-project',
            label: t('Open Project…'),
            click: (_item, window) => showProjectDialog('open', window),
          },
          { type: 'separator' },
          {
            id: 'open-note',
            label: t('Open Note…'),
            accelerator: 'CommandOrControl+O',
            click: (_item, window) => {
              window instanceof BrowserWindow && notify(window.webContents, 'open-note-requested');
            },
          },
          {
            id: 'import-markdown',
            label: t('Import Markdown…'),
            click: () => {
              void pickMarkdown();
            },
          },
          {
            id: 'copy-identifiers',
            label: t('Copy Note and Project IDs'),
            accelerator: 'CommandOrControl+Shift+C',
            enabled: false,
            click: copyActiveIdentifiers,
          },
          {
            id: 'move-note',
            label: t('Move Note…'),
            enabled: false,
            click: (_item, window) => {
              window instanceof BrowserWindow && notify(window.webContents, 'move-note-requested');
            },
          },
          { type: 'separator' },
          {
            id: 'open-library-folder',
            label: t('Open Database Folder'),
            click: () => openLibraryFolder({ app, shell, dialog }),
          },
          { role: 'close' },
        ],
      },
      { role: 'editMenu' },
      {
        label: t('AI'),
        submenu: [
          {
            id: 'ai-ask',
            label: t('Ask This Project…'),
            accelerator: 'CommandOrControl+Shift+A',
            enabled: false,
            click: (_, window) =>
              window instanceof BrowserWindow && notify(window.webContents, 'ai-action', 'ask'),
          },
          {
            id: 'ai-write',
            label: t('Writing Tools…'),
            accelerator: 'CommandOrControl+Shift+J',
            enabled: false,
            click: (_, window) =>
              window instanceof BrowserWindow && notify(window.webContents, 'ai-action', 'write'),
          },
        ],
      },
      {
        label: t('View'),
        submenu: [
          { role: 'reload' },
          { role: 'forceReload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
          {
            id: 'disable-user-css',
            label: t('Disable Custom CSS'),
            click: () => {
              for (const window of BrowserWindow.getAllWindows())
                notify(window.webContents, 'disable-user-css');
            },
          },
        ],
      },
      { role: 'windowMenu' },
      {
        role: 'help',
        label: t('Help'),
        submenu: [
          {
            id: 'open-logs-folder',
            label: t('Open Logs Folder'),
            click: async () => {
              try {
                await require('node:fs/promises').mkdir(logs, { recursive: true, mode: 0o700 });
                if (await shell.openPath(logs)) throw new Error();
              } catch {
                logApp('open-logs-failed');
                dialog.showErrorBox(t('Open Logs Folder'), t('Could not open logs folder.'));
              }
            },
          },
        ],
      },
      ...(!app.isPackaged && !process.env['FEDER_LIBRARY_URL']
        ? [
            {
              label: t('Development'),
              submenu: [
                {
                  id: 'reset-library',
                  label: t('Reset Library…'),
                  click: confirmLibraryReset,
                },
              ],
            },
          ]
        : []),
    ]),
  );
  for (const id of ['move-note', 'copy-identifiers', 'ai-ask', 'ai-write']) {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    const old = previous?.getMenuItemById(id);
    if (item && old) item.enabled = old.enabled;
  }
}
app.whenReady().then(() => {
  installMenu();
  require('./language').events.on('change', installMenu);
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
app.on('window-all-closed', () => {
  setNoteMenu(null);
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
app.on('will-quit', closeLibrary);
