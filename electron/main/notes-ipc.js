// @ts-check
const { translate: t } = require('./language');
const { registerHandlers, notify } = require('./ipc-router');
const { createAI } = require('./ai');
const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const { open, writeFile, rename, rm } = require('node:fs/promises');
const path = require('node:path');
const { openLibrary } = require('../storage/notes.cjs');
const { validateImage, MAX_IMAGE_BYTES } = require('../storage/image-validation.cjs');
const { readSelectedFile, readMarkdownFile, isMarkdown } = require('../storage/bounded-file.cjs');
const { peekImport, takeImport, pickMarkdown } = require('./markdown-import');
const { DialogRuns } = require('./dialog-runs');
const { LibraryConnection } = require('./library-connection.cjs');
const { LibrarySession } = require('./library-session');
const { syncWindowBackground } = require('./window-background');

const dialogs = new DialogRuns();
/** @type {WeakMap<Electron.BrowserWindow, import('../../shared/desktop-api').ProjectCommand>} */
const pendingProjectMenus = new WeakMap();
const session = new LibrarySession((directory) =>
  openLibrary(directory, { backgroundSearch: true }),
);

const connection = new LibraryConnection(
  path.join(app.getPath('userData'), 'library-connection.json'),
  require('electron').safeStorage,
  process.env,
);
function getLibrary() {
  return connection.current() ?? localLibrary();
}

function localLibrary() {
  return session.get(app.getPath('userData'));
}

function closeLibrary() {
  session.close();
}

function resetLibrary() {
  if (connection.remote) throw Error('Local libraries only');
  localLibrary().resetLibrary();
}

/** @param {boolean} enabled */
function setMoveNoteEnabled(enabled) {
  if (typeof enabled !== 'boolean') throw new Error('Invalid menu state');
  const item = Menu.getApplicationMenu()?.getMenuItemById('move-note');
  if (item) item.enabled = enabled;
}

/** @param {Electron.BrowserWindow} window @param {import('../../shared/desktop-api').ProjectCommand} command */
function queueProjectMenu(window, command) {
  pendingProjectMenus.set(window, command);
  notify(window.webContents, 'project-menu-available');
}

/** @param {Electron.IpcMainInvokeEvent} event @param {string | undefined} streamId */
function previewFor(event, streamId) {
  const frame = event.senderFrame;
  /** @param {string} text */
  return (text) => {
    if (streamId && frame && !frame.detached && !event.sender.isDestroyed())
      notify(frame, 'ai-preview', streamId, text);
  };
}

function registerNoteHandlers() {
  connection.announce();
  const ai = createAI(getLibrary);
  registerHandlers(
    ipcMain,
    (sender) => BrowserWindow.fromWebContents(sender),
    {
      'ai-provider': () => ai.provider(),
      'ai-settings': (_, settings) => ai.save(settings),
      'ai-complete': ({ event }, request) =>
        ai.completeInline(request, previewFor(event, request.streamId)),
      'ai-run': ({ event }, request) =>
        dialogs.run(event.sender, (signal) =>
          ai.run(request, previewFor(event, request.streamId), signal),
        ),
      'pick-markdown': () => pickMarkdown(),
      'get-library-connection': () => connection.status(),
      'switch-library': async ({ window }, choice) => {
        if (!choice.remote) localLibrary().getProjects();
        await connection.select(choice);
        window.webContents.reload();
      },
      'maintain-library': async ({ window }, action) => {
        if (connection.remote) throw Error('Local libraries only');
        const library = localLibrary();
        if (action === 'remove') {
          const { response } = await dialog.showMessageBox(window, {
            type: 'warning',
            message: t('Remove default notes and templates?'),
            detail: t(
              'Only unchanged starter notes and templates in the project root will be removed. Feder will reload.',
            ),
            buttons: [t('Cancel'), t('Remove')],
            defaultId: 0,
            cancelId: 0,
          });
          if (response !== 1) return false;
          library.removeDefaults();
          window.webContents.reload();
          return true;
        }
        const exporting = action === 'export';
        const { canceled, filePaths } = await dialog.showOpenDialog(window, {
          title: exporting ? t('Choose backup destination') : t('Select a Feder backup folder'),
          properties: ['openDirectory', 'createDirectory'],
        });
        if (canceled || !filePaths[0]) return false;
        if (exporting) {
          const folder = await library.exportLibrary(filePaths[0]);
          await dialog.showMessageBox(window, {
            message: t('Library exported'),
            detail: path.basename(folder),
          });
          return false;
        }
        const { response } = await dialog.showMessageBox(window, {
          type: 'warning',
          message: t('Replace all projects from this backup?'),
          detail: t(
            'Only restore trusted Feder backups. A safety copy of your current library will be saved in the database folder. Feder will reload.',
          ),
          buttons: [t('Cancel'), t('Restore')],
          defaultId: 0,
          cancelId: 0,
        });
        if (response !== 1) return false;
        const restored = await library.restoreLibrary(filePaths[0], async () => {
          const answer = await dialog.showMessageBox(window, {
            type: 'warning',
            message: t('Restore with an incomplete safety copy?'),
            detail: t(
              'Some current attachments are missing. The safety copy contains the database, available attachments and missing-attachments.json. It cannot fully undo this restore.',
            ),
            buttons: [t('Cancel'), t('Restore anyway')],
            defaultId: 0,
            cancelId: 0,
          });
          return answer.response === 1;
        });
        if (restored) window.webContents.reload();
        return restored;
      },
      'export-user-css': async ({ window: parent }, css) => {
        const { canceled, filePath } = await dialog.showSaveDialog(parent, {
          title: t('Save custom CSS'),
          defaultPath: 'user.css',
          filters: [{ name: 'CSS stylesheet', extensions: ['css'] }],
        });
        if (canceled || !filePath) return;
        if (!filePath.toLowerCase().endsWith('.css')) throw new Error('Choose a CSS file');
        await writeFile(filePath, css, 'utf8');
      },
      'take-project-menu': ({ window }) => {
        const command = pendingProjectMenus.get(window);
        pendingProjectMenus.delete(window);
        return command ?? null;
      },
      'set-move-note-enabled': (_, enabled) => setMoveNoteEnabled(enabled),
      'show-note-context-menu': ({ window }, noteId) => {
        if (typeof noteId !== 'string' || !noteId) throw new Error('Invalid note ID');
        const menu = Menu.buildFromTemplate([
          {
            id: 'context-move-note',
            label: t('Move Note…'),
            click: () => {
              if (!window.isDestroyed()) notify(window.webContents, 'move-note-requested', noteId);
            },
          },
        ]);
        menu.popup({ window });
      },

      'create-project': (_, name) => getLibrary().createProject(name),
      'open-project': (_, projectId) => getLibrary().openProject(projectId),
      'set-language': (_, language) => require('./language').setLanguage(language),
      'get-editor-preferences': ({ window }) => {
        const preferences = localLibrary().getEditorPreferences();
        syncWindowBackground(window, preferences.theme);
        return preferences;
      },
      'save-editor-preferences': ({ window }, preferences) => {
        localLibrary().saveEditorPreferences(preferences);
        syncWindowBackground(window, preferences.theme);
      },
      'get-projects': async () => ({
        ...(await getLibrary().getProjects()),
        remote: connection.remote,
      }),
      'get-explorer': (_, projectId) => getLibrary().getExplorer(projectId),
      'list-templates': () => getLibrary().listTemplates(),
      'read-template': (_, id) => getLibrary().readTemplate(id),
      'search-note-bodies': (_, request) => getLibrary().searchNoteBodies(request),
      'create-folder': (_, projectId, name, parentId) =>
        getLibrary().createFolder(projectId, name, parentId),
      'move-note': (_, projectId, noteId, folderId) =>
        getLibrary().moveNote(projectId, noteId, folderId),
      'set-explorer-sort': (_, projectId, sort) => getLibrary().setExplorerSort(projectId, sort),
      'library-version': () => getLibrary().libraryVersion(),
      'copy-note': (_, ...args) => getLibrary().copyNote(...args),
      'changed-note': (_, projectId, id, revision) =>
        getLibrary().changedNote(projectId, id, revision),
      'note-history': (_, projectId, id) => getLibrary().noteHistory(projectId, id),
      'read-version': (_, projectId, id, revision) =>
        getLibrary().readVersion(projectId, id, revision),
      'open-note': (_, projectId, id) => getLibrary().openNote(projectId, id),
      'place-image': async ({ window }, projectId, noteId) => {
        const library = getLibrary();
        if (!(await library.readNote(projectId, noteId))) throw Error('Note not found');
        const { canceled, filePaths } = await dialog.showOpenDialog(window, {
          title: t('Place Image'),
          properties: ['openFile'],
          filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
        });
        if (canceled) return null;
        const file = filePaths[0];
        const bytes = await readSelectedFile(file, MAX_IMAGE_BYTES);
        const mime = validateImage(bytes);
        const id = await library.addImage(projectId, noteId, bytes, mime);
        return { id, name: path.parse(file).name };
      },
      'read-image': (_, projectId, noteId, id) => getLibrary().readImage(projectId, noteId, id),
      'save-note': (_, request) => getLibrary().saveNote(request),
      'open-temporary': async () => {
        const filename = takeImport();
        if (!filename || !isMarkdown(filename)) throw new Error('Select a Markdown file');
        return { name: path.basename(filename), markdown: await readMarkdownFile(filename) };
      },
      'save-temporary': async ({ window }, markdown) => {
        if (Buffer.byteLength(markdown) > 5 * 1024 * 1024)
          throw new Error('Markdown file too large');
        const result = await dialog.showSaveDialog(window, {
          title: t('Save Markdown to disk'),
          defaultPath: 'Untitled.md',
          filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
        });
        if (result.canceled || !result.filePath) return false;
        if (!isMarkdown(result.filePath)) throw new Error('Choose a Markdown file');
        const temporary = path.join(path.dirname(result.filePath), '.feder-' + crypto.randomUUID());
        const file = await open(temporary, 'wx', 0o600);
        try {
          try {
            await file.writeFile(markdown);
          } finally {
            await file.close();
          }
          await rename(temporary, result.filePath);
        } finally {
          await rm(temporary, { force: true });
        }
        return true;
      },
      'peek-import': () => peekImport(),
      'finish-import': async (_, projectId) => {
        const filename = takeImport();
        if (projectId === undefined) return null;
        if (!filename) throw new Error('Select a Markdown file');
        return getLibrary().importNote(
          projectId,
          path.parse(filename).name,
          await readMarkdownFile(filename),
        );
      },
    },
    { 'ai-cancel': ({ event }) => dialogs.cancel(event.sender) },
  );
}

module.exports = {
  registerNoteHandlers,
  closeLibrary,
  resetLibrary,
  setMoveNoteEnabled,
  queueProjectMenu,
};
