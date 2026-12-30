// @ts-check
const { translate: t } = require('./language');
const { registerHandlers, notify } = require('./ipc-router');
const { createAI } = require('./ai');
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu } = require('electron');
const { open, writeFile, rename, rm } = require('node:fs/promises');
const path = require('node:path');
const { parseFrontMatter } = require('../storage/markdown.cjs');
const { validateImage, MAX_IMAGE_BYTES } = require('../storage/image-validation.cjs');
const { readSelectedFile, readMarkdownFile, isMarkdown } = require('../storage/bounded-file.cjs');
const { peekImport, takeImport, pickMarkdown } = require('./markdown-import');
const { DialogRuns } = require('./dialog-runs');
const { LibraryConnection, writeProfile } = require('./library-connection.cjs');
const { responses } = require('./ipc-schemas');
const { syncWindowBackground } = require('./window-background');

const dialogs = new DialogRuns();
/** @type {WeakMap<Electron.BrowserWindow, import('../../shared/desktop-api').ProjectCommand>} */
const pendingProjectMenus = new WeakMap();
const preferencesFile = path.join(app.getPath('userData'), 'editor-preferences.json');

function editorPreferences() {
  try {
    return responses['get-editor-preferences'].parse(
      JSON.parse(require('node:fs').readFileSync(preferencesFile, 'utf8')),
    );
  } catch {
    return /** @type {const} */ ({ fontFamily: 'default', fontSize: 14, theme: 'dark' });
  }
}

const connection = new LibraryConnection(
  path.join(app.getPath('userData'), 'library-connection.json'),
  require('electron').safeStorage,
  process.env,
);
function getLibrary() {
  return connection.current();
}

/** @typedef {Parameters<import('../../shared/desktop-api').DesktopAPI['setNoteMenu']>[0]} NoteMenu */
/** @type {NoteMenu} */
let activeNote = null;

/** @param {NoteMenu} note */
function setNoteMenu(note) {
  activeNote = note;
  const menu = Menu.getApplicationMenu();
  const move = menu?.getMenuItemById('move-note');
  const copy = menu?.getMenuItemById('copy-identifiers');
  if (move) move.enabled = !!note && !note.archived;
  if (copy) copy.enabled = !!note;
}

function copyActiveIdentifiers() {
  const window = BrowserWindow.getFocusedWindow();
  if (window && activeNote)
    void copyIdentifiers(window, getLibrary(), activeNote.projectId, activeNote.noteId);
}

/** @param {Electron.BrowserWindow} window @param {ReturnType<typeof getLibrary>} library @param {string} projectId @param {string} noteId */
async function copyIdentifiers(window, library, projectId, noteId) {
  try {
    if (window.isDestroyed() || getLibrary() !== library) return;
    const saved = await library.readNote(projectId, noteId);
    const header = saved && parseFrontMatter(saved.markdown);
    const project = header?.get('project_id');
    const id = header?.get('note_id');
    if (
      typeof project !== 'string' ||
      typeof id !== 'string' ||
      !/^p[a-f0-9]{12}$/.test(project) ||
      !/^n[a-f0-9]{12}$/.test(id)
    )
      throw Error('Missing public IDs');
    if (!window.isDestroyed() && getLibrary() === library) {
      clipboard.writeText('project_id: ' + project + '\nnote_id: ' + id);
      notify(window.webContents, 'identifiers-copied');
    }
  } catch {
    if (!window.isDestroyed())
      dialog.showErrorBox(t('Copy Note and Project IDs'), t('Could not copy note IDs.'));
  }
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

const resetRequests = new WeakSet();
/** @param {Electron.BrowserWindow} window */
function requestReset(window) {
  resetRequests.add(window);
  notify(window.webContents, 'reset-requested');
}

function registerNoteHandlers() {
  let resetting = false;
  /** @type {Electron.BrowserWindow | undefined} */
  let resetWindow;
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
      'reload-library': ({ window }) => {
        window.webContents.reload();
      },
      'preview-reset': async ({ window }) => {
        if (!resetRequests.delete(window)) return 'denied';
        if (resetting || connection.busy) return 'pending';
        resetWindow = window;
        return getLibrary().previewReset();
      },
      'reset-library': async ({ window }, phrase) => {
        if (resetting || connection.busy || resetWindow !== window) return false;
        resetWindow = undefined;
        resetting = true;
        try {
          return await getLibrary().resetLibrary(phrase);
        } finally {
          resetting = false;
        }
      },
      'switch-library': async ({ window }, choice) => {
        if (resetting) throw Error('Reset in progress');
        resetWindow = undefined;
        await connection.select(choice);
        window.webContents.reload();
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
      'set-note-menu': (_, note) => setNoteMenu(note),
      'show-note-context-menu': async ({ window }, projectId, noteId) => {
        const library = getLibrary();
        const note = (await library.getExplorer(projectId)).notes.find(
          (entry) => entry.id === noteId,
        );
        if (!note || window.isDestroyed() || getLibrary() !== library) return;
        /** @param {import('../../shared/desktop-api').NoteArchiveAction} action */
        const request = (action) => {
          if (!window.isDestroyed() && getLibrary() === library)
            notify(window.webContents, 'note-archive-requested', projectId, noteId, action);
        };
        /** @type {Electron.MenuItemConstructorOptions[]} */
        const entries = [
          {
            id: 'context-copy-identifiers',
            label: t('Copy Note and Project IDs'),
            click: () => copyIdentifiers(window, library, projectId, noteId),
          },
        ];
        if (note.archived)
          entries.push(
            {
              id: 'context-restore-note',
              label: t('Restore Note'),
              click: () => request('restore'),
            },
            {
              id: 'context-delete-note',
              label: t('Delete Note Permanently…'),
              click: () => request('delete'),
            },
          );
        else
          entries.push(
            {
              id: 'context-move-note',
              label: t('Move Note…'),
              click: () => {
                if (!window.isDestroyed())
                  notify(window.webContents, 'move-note-requested', noteId);
              },
            },
            {
              id: 'context-archive-note',
              label: t('Archive Note'),
              click: () => request('archive'),
            },
          );
        Menu.buildFromTemplate(entries).popup({ window });
      },
      'change-note-archive': async ({ window }, projectId, noteId, revision, action) => {
        const library = getLibrary();
        if (action === 'delete') {
          const note = await library.readNote(projectId, noteId);
          if (!note) throw Error('Note not found');
          const result = await dialog.showMessageBox(window, {
            type: 'warning',
            title: t('Delete Note Permanently'),
            message: t('Permanently delete this note?'),
            detail: note.title + '\n' + t('This cannot be undone.'),
            buttons: [t('Delete'), t('Cancel')],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
          });
          if (result.response !== 0 || window.isDestroyed() || getLibrary() !== library)
            return false;
        }
        return library.changeNoteArchive(projectId, noteId, revision, action);
      },

      'create-project': (_, name) => getLibrary().createProject(name),
      'open-project': (_, projectId) => getLibrary().openProject(projectId),
      'set-language': (_, language) => require('./language').setLanguage(language),
      'get-editor-preferences': ({ window }) => {
        const preferences = editorPreferences();
        syncWindowBackground(window, preferences.theme);
        return preferences;
      },
      'save-editor-preferences': ({ window }, preferences) => {
        writeProfile(preferencesFile, preferences);
        syncWindowBackground(window, preferences.theme);
      },
      'get-projects': async () => ({
        ...(await getLibrary().getProjects()),
        remote: true,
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
  resumeLibrary: () => connection.resume(app.getVersion()),
  requestReset,
  registerNoteHandlers,
  setNoteMenu,
  copyActiveIdentifiers,
  queueProjectMenu,
};
