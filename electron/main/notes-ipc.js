const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const { open } = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { openLibrary, isMarkdown, readMarkdown } = require('../storage/notes.cjs');
const { validateImage, MAX_IMAGE_BYTES } = require('../storage/image-validation.cjs');
const { readBoundedFile } = require('../storage/bounded-file.cjs');
const { peekImport, takeImport } = require('./markdown-import');

const activeDialogs = new WeakMap();
const pendingProjectMenus = new WeakMap();
let library;
let libraryDirectory;

function getLibrary() {
  const directory = app.getPath('userData');
  if (directory !== libraryDirectory) {
    library?.close();
    library = undefined;
    libraryDirectory = undefined;
    library = openLibrary(directory, { backgroundSearch: true });
    libraryDirectory = directory;
  }
  return library;
}

function closeLibrary() {
  library?.close();
}

function resetLibrary() {
  getLibrary().resetLibrary();
}

function senderWindow(event) {
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Window not found');
  }
  return window;
}

function handle(channel, operation) {
  ipcMain.handle(channel, (event, ...args) => {
    senderWindow(event);
    if (channel === 'ai-complete' || channel === 'ai-run') {
      const [request] = args;
      const preview = (text) => {
        if (request.streamId && !event.sender.isDestroyed())
          event.senderFrame?.send('ai-preview', request.streamId, text);
      };
      if (channel === 'ai-complete') return operation(request, preview);
      const sender = event.sender;
      activeDialogs.get(sender)?.abort();
      const controller = new AbortController();
      activeDialogs.set(sender, controller);
      const cancel = () => controller.abort();
      sender.once('destroyed', cancel);
      return operation(request, preview, controller.signal).finally(() => {
        sender.removeListener('destroyed', cancel);
        if (activeDialogs.get(sender) === controller) activeDialogs.delete(sender);
      });
    }
    return operation(...args);
  });
}

function setMoveNoteEnabled(enabled) {
  if (typeof enabled !== 'boolean') throw new Error('Invalid menu state');
  const item = Menu.getApplicationMenu()?.getMenuItemById('move-note');
  if (item) item.enabled = enabled;
}

function queueProjectMenu(window, command) {
  pendingProjectMenus.set(window, command);
  window.webContents.send('project-menu-available');
}

function registerNoteHandlers() {
  require('./ai').registerAI(handle, getLibrary);
  ipcMain.on('ai-cancel', (event) => {
    if (event.senderFrame === event.sender.mainFrame) activeDialogs.get(event.sender)?.abort();
  });
  ipcMain.handle('take-project-menu', (event) => {
    const window = senderWindow(event);
    const command = pendingProjectMenus.get(window);
    pendingProjectMenus.delete(window);
    return command ?? null;
  });
  handle('set-move-note-enabled', setMoveNoteEnabled);
  ipcMain.handle('show-note-context-menu', (event, noteId) => {
    const window = senderWindow(event);
    if (typeof noteId !== 'string' || !noteId) throw new Error('Invalid note ID');
    const menu = Menu.buildFromTemplate([
      {
        id: 'context-move-note',
        label: 'Move Note…',
        click: () => {
          if (!window.isDestroyed()) window.webContents.send('move-note-requested', noteId);
        },
      },
    ]);
    menu.popup({ window });
  });

  handle('create-project', (name) => getLibrary().createProject(name));
  handle('open-project', (projectId) => getLibrary().openProject(projectId));
  handle('get-editor-preferences', () => getLibrary().getEditorPreferences());
  handle('save-editor-preferences', (preferences) =>
    getLibrary().saveEditorPreferences(preferences),
  );
  handle('get-projects', () => getLibrary().getProjects());
  handle('get-explorer', (projectId) => getLibrary().getExplorer(projectId));
  handle('list-templates', () => getLibrary().listTemplates());
  handle('read-template', (id) => getLibrary().readTemplate(id));
  handle('search-note-bodies', (request) => getLibrary().searchNoteBodies(request));
  handle('create-folder', (projectId, name, parentId) =>
    getLibrary().createFolder(projectId, name, parentId),
  );
  handle('move-note', (projectId, noteId, folderId) =>
    getLibrary().moveNote(projectId, noteId, folderId),
  );
  handle('set-explorer-sort', (projectId, sort) => getLibrary().setExplorerSort(projectId, sort));
  handle('library-version', () => getLibrary().libraryVersion());
  handle('copy-note', (...args) => getLibrary().copyNote(...args));
  handle('changed-note', (projectId, id, revision) =>
    getLibrary().changedNote(projectId, id, revision),
  );
  handle('open-note', (projectId, id) => getLibrary().openNote(projectId, id));
  ipcMain.handle('place-image', async (event, projectId, noteId) => {
    const window = senderWindow(event);
    const library = getLibrary();
    library.readNote(projectId, noteId);
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: 'Place Image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
    });
    if (canceled) return null;
    const file = filePaths[0];
    const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
    let bytes;
    try {
      bytes = await readBoundedFile(handle, MAX_IMAGE_BYTES);
    } finally {
      await handle.close();
    }
    const mime = validateImage(bytes);
    const id = await library.addImage(projectId, noteId, bytes, mime);
    return { id, name: path.parse(file).name };
  });
  handle('read-image', (projectId, noteId, id) => getLibrary().readImage(projectId, noteId, id));
  handle('save-note', (request) => getLibrary().saveNote(request));
  handle('peek-import', peekImport);
  handle('finish-import', (projectId) => {
    const filename = takeImport();
    if (projectId === undefined) return null;
    if (!filename || !isMarkdown(filename)) throw new Error('Select a Markdown file');
    return getLibrary().importNote(projectId, path.parse(filename).name, readMarkdown(filename));
  });
}

module.exports = {
  registerNoteHandlers,
  closeLibrary,
  resetLibrary,
  setMoveNoteEnabled,
  queueProjectMenu,
};
