// @ts-check
const { recordSecurityEvent } = require('./security-events');
const { notify } = require('./ipc-router');
const { openLibraryFolder, restoreLibraryFolder } = require('./library-folder');
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const { enqueueImport, pickMarkdown } = require('./markdown-import');
const {
  registerNoteHandlers,
  closeLibrary,
  resetLibrary,
  setMoveNoteEnabled,
  queueProjectMenu,
} = require('./notes-ipc');
const { createWindow } = require('./window');

process.on('uncaughtException', () => {
  recordSecurityEvent('operation-failed');
});

restoreLibraryFolder(app);
const { markdownArguments } = require('./cli');
const files = markdownArguments(process.argv, process.cwd());
if (!app.requestSingleInstanceLock({ files })) {
  app.exit(0);
}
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
    message: 'Reset the entire note library?',
    detail:
      'This permanently deletes all projects, folders, notes and unsaved edits. The Default project will be recreated with three starter notes and four templates. Editor preferences will be kept.',
    buttons: ['Cancel', 'Reset Library'],
    defaultId: 0,
    cancelId: 0,
  });
  if (answer !== 1) return;
  try {
    resetLibrary();
  } catch {
    recordSecurityEvent('operation-failed');
    dialog.showErrorBox('Library reset failed', 'Could not reset the note library.');
    return;
  }
  for (const window of BrowserWindow.getAllWindows()) window.reload();
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [/** @type {const} */ ({ role: 'appMenu' })] : []),
      {
        label: 'File',
        submenu: [
          {
            id: 'new-project',
            label: 'New Project…',
            click: (_item, window) => showProjectDialog('new', window),
          },
          {
            id: 'open-project',
            label: 'Open Project…',
            click: (_item, window) => showProjectDialog('open', window),
          },
          { type: 'separator' },
          {
            id: 'open-note',
            label: 'Open Note…',
            accelerator: 'CommandOrControl+O',
            click: (_item, window) => {
              window instanceof BrowserWindow && notify(window.webContents, 'open-note-requested');
            },
          },
          {
            id: 'import-markdown',
            label: 'Import Markdown…',
            click: () => {
              void pickMarkdown();
            },
          },
          {
            id: 'move-note',
            label: 'Move Note…',
            enabled: false,
            click: (_item, window) => {
              window instanceof BrowserWindow && notify(window.webContents, 'move-note-requested');
            },
          },
          { type: 'separator' },
          {
            id: 'open-library-folder',
            label: 'Open Database Folder',
            click: () => openLibraryFolder({ app, shell, dialog }),
          },
          { role: 'close' },
        ],
      },
      { role: 'editMenu' },
      {
        label: 'AI',
        submenu: [
          {
            id: 'ai-ask',
            label: 'Ask This Project…',
            accelerator: 'CommandOrControl+Shift+A',
            enabled: false,
            click: (_, window) =>
              window instanceof BrowserWindow && notify(window.webContents, 'ai-action', 'ask'),
          },
          {
            id: 'ai-write',
            label: 'Writing Tools…',
            accelerator: 'CommandOrControl+Shift+J',
            enabled: false,
            click: (_, window) =>
              window instanceof BrowserWindow && notify(window.webContents, 'ai-action', 'write'),
          },
        ],
      },
      {
        label: 'View',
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
            label: 'Disable Custom CSS',
            click: () => {
              for (const window of BrowserWindow.getAllWindows())
                notify(window.webContents, 'disable-user-css');
            },
          },
        ],
      },
      { role: 'windowMenu' },
      ...(!app.isPackaged
        ? [
            {
              label: 'Development',
              submenu: [
                {
                  id: 'reset-library',
                  label: 'Reset Library…',
                  click: confirmLibraryReset,
                },
              ],
            },
          ]
        : []),
    ]),
  );
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
app.on('window-all-closed', () => {
  setMoveNoteEnabled(false);
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
app.on('will-quit', closeLibrary);
