// @ts-check
const { contextBridge, ipcRenderer } = require('electron');

/** @typedef {Required<import('../../shared/desktop-api').DesktopAPI>} DesktopAPI */

// Sandboxed preloads cannot require local modules. Keep these adapters inline
// and share the wire contract via type-only imports.
/** @type {import('../../shared/ipc').Invoke} */
const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

/** @type {import('../../shared/ipc').Commands} */
const command = (channel, ...args) => ipcRenderer.send(channel, ...args);

/** @type {import('../../shared/ipc').Subscribe} */
const subscribe = (channel, callback) => {
  /** @type {(event: Electron.IpcRendererEvent, ...args: Parameters<typeof callback>) => void} */
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
};

/**
 * @param {(streamId?: string) => ReturnType<DesktopAPI['runAI']>} run
 * @param {((text: string) => void) | undefined} preview
 */
async function invokeAI(run, preview) {
  if (!preview) return run();
  const streamId = crypto.randomUUID();
  const unsubscribe = subscribe('ai-preview', (id, text) => {
    if (id === streamId && typeof text === 'string') preview(text);
  });
  try {
    return await run(streamId);
  } finally {
    unsubscribe();
  }
}

/** @type {DesktopAPI} */
const api = {
  isMac: process.platform === 'darwin',
  onAIAction: (callback) =>
    subscribe('ai-action', (action) => {
      if (action === 'ask' || action === 'write') callback(action);
    }),
  completeAI: (request, preview) =>
    invokeAI(
      (streamId) => invoke('ai-complete', streamId ? { ...request, streamId } : request),
      preview,
    ),
  aiProvider: () => invoke('ai-provider'),
  saveAI: (settings) => invoke('ai-settings', settings),
  cancelAI: () => command('ai-cancel'),
  runAI: (request, preview) =>
    invokeAI(
      (streamId) => invoke('ai-run', streamId ? { ...request, streamId } : request),
      preview,
    ),
  getLibraryConnection: () => invoke('get-library-connection'),
  reloadLibrary: () => invoke('reload-library'),
  onResetRequested: (callback) => subscribe('reset-requested', () => callback()),
  previewReset: () => invoke('preview-reset'),
  resetLibrary: (phrase) => invoke('reset-library', phrase),
  switchLibrary: (choice) => invoke('switch-library', choice),
  exportUserCSS: (css) => invoke('export-user-css', css),
  onDisableUserStyles: (callback) => subscribe('disable-user-css', () => callback()),
  setLanguage: (language) => invoke('set-language', language),
  getEditorPreferences: () => invoke('get-editor-preferences'),
  saveEditorPreferences: (preferences) => invoke('save-editor-preferences', preferences),
  getProjects: () => invoke('get-projects'),
  createProject: (name) => invoke('create-project', name),
  openProject: (projectId) => invoke('open-project', projectId),
  takeProjectMenu: () => invoke('take-project-menu'),
  onProjectMenuAvailable: (callback) => subscribe('project-menu-available', () => callback()),
  onOpenNoteRequested: (callback) => subscribe('open-note-requested', () => callback()),
  getExplorer: (projectId) => invoke('get-explorer', projectId),
  placeImage: (projectId, noteId) => invoke('place-image', projectId, noteId),
  readImage: (projectId, noteId, id) => invoke('read-image', projectId, noteId, id),
  listTemplates: () => invoke('list-templates'),
  readTemplate: (id) => invoke('read-template', id),
  searchNoteBodies: (request) => invoke('search-note-bodies', request),
  createFolder: (projectId, name, parentId) => invoke('create-folder', projectId, name, parentId),
  moveNote: (projectId, noteId, folderId) => invoke('move-note', projectId, noteId, folderId),
  changeNoteArchive: (...args) => invoke('change-note-archive', ...args),
  setExplorerSort: (projectId, sort) => invoke('set-explorer-sort', projectId, sort),
  libraryVersion: () => invoke('library-version'),
  copyNote: (projectId, sourceNoteId, title, markdown) =>
    invoke('copy-note', projectId, sourceNoteId, title, markdown),
  changedNote: (projectId, id, revision) => invoke('changed-note', projectId, id, revision),
  noteHistory: (projectId, id) => invoke('note-history', projectId, id),
  readVersion: (projectId, id, revision) => invoke('read-version', projectId, id, revision),
  openNote: (projectId, id) => invoke('open-note', projectId, id),
  saveNote: (request) => invoke('save-note', request),
  openTemporary: () => invoke('open-temporary'),
  saveTemporary: (markdown) => invoke('save-temporary', markdown),
  peekImport: () => invoke('peek-import'),
  pickMarkdown: () => invoke('pick-markdown'),
  finishImport: (projectId) => invoke('finish-import', projectId),
  showNoteContextMenu: (projectId, noteId) => invoke('show-note-context-menu', projectId, noteId),
  setNoteMenu: (note) => invoke('set-note-menu', note),
  onIdentifiersCopied: (callback) => subscribe('identifiers-copied', () => callback()),
  onNoteArchiveRequested: (callback) =>
    subscribe('note-archive-requested', (projectId, noteId, action) => {
      if (
        typeof projectId === 'string' &&
        typeof noteId === 'string' &&
        (action === 'archive' || action === 'restore' || action === 'delete')
      )
        callback(projectId, noteId, action);
    }),
  onMoveNoteRequested: (callback) =>
    subscribe('move-note-requested', (noteId) => {
      if (noteId === undefined || typeof noteId === 'string') callback(noteId);
    }),
  onImportAvailable: (callback) => subscribe('import-available', () => callback()),
};

contextBridge.exposeInMainWorld('electronAPI', api);
