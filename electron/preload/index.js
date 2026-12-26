const { contextBridge, ipcRenderer } = require('electron');

/** @typedef {Required<import('../../src/app/notes.types').DesktopAPI>} DesktopAPI */

/**
 * @param {string} channel
 * @param {(event: Electron.IpcRendererEvent, ...args: unknown[]) => void} listener
 */
function subscribe(channel, listener) {
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

/**
 * @param {'ai-run' | 'ai-complete'} channel
 * @param {Parameters<DesktopAPI['completeAI'] | DesktopAPI['runAI']>[0]} request
 * @param {((text: string) => void) | undefined} preview
 */
async function invokeAI(channel, request, preview) {
  if (!preview) return ipcRenderer.invoke(channel, request);
  const streamId = crypto.randomUUID();
  const unsubscribe = subscribe('ai-preview', (_, id, text) => {
    if (id === streamId && typeof text === 'string') preview(text);
  });
  try {
    return await ipcRenderer.invoke(channel, { ...request, streamId });
  } finally {
    unsubscribe();
  }
}

/** @type {DesktopAPI} */
const api = {
  isMac: process.platform === 'darwin',
  onAIAction: (callback) =>
    subscribe('ai-action', (_, action) => {
      if (action === 'ask' || action === 'write') callback(action);
    }),
  completeAI: (request, preview) => invokeAI('ai-complete', request, preview),
  aiProvider: () => ipcRenderer.invoke('ai-provider'),
  saveAI: (settings) => ipcRenderer.invoke('ai-settings', settings),
  cancelAI: () => ipcRenderer.send('ai-cancel'),
  runAI: (request, preview) => invokeAI('ai-run', request, preview),
  exportUserCSS: (css) => ipcRenderer.invoke('export-user-css', css),
  onDisableUserStyles: (callback) => subscribe('disable-user-css', () => callback()),
  getEditorPreferences: () => ipcRenderer.invoke('get-editor-preferences'),
  saveEditorPreferences: (preferences) =>
    ipcRenderer.invoke('save-editor-preferences', preferences),
  getProjects: () => ipcRenderer.invoke('get-projects'),
  createProject: (name) => ipcRenderer.invoke('create-project', name),
  openProject: (projectId) => ipcRenderer.invoke('open-project', projectId),
  takeProjectMenu: () => ipcRenderer.invoke('take-project-menu'),
  onProjectMenuAvailable: (callback) => subscribe('project-menu-available', () => callback()),
  onOpenNoteRequested: (callback) => subscribe('open-note-requested', () => callback()),
  getExplorer: (projectId) => ipcRenderer.invoke('get-explorer', projectId),
  placeImage: (projectId, noteId) => ipcRenderer.invoke('place-image', projectId, noteId),
  readImage: (projectId, noteId, id) => ipcRenderer.invoke('read-image', projectId, noteId, id),
  listTemplates: () => ipcRenderer.invoke('list-templates'),
  readTemplate: (id) => ipcRenderer.invoke('read-template', id),
  searchNoteBodies: (request) => ipcRenderer.invoke('search-note-bodies', request),
  createFolder: (projectId, name, parentId) =>
    ipcRenderer.invoke('create-folder', projectId, name, parentId),
  moveNote: (projectId, noteId, folderId) =>
    ipcRenderer.invoke('move-note', projectId, noteId, folderId),
  setExplorerSort: (projectId, sort) => ipcRenderer.invoke('set-explorer-sort', projectId, sort),
  libraryVersion: () => ipcRenderer.invoke('library-version'),
  copyNote: (projectId, sourceNoteId, title, markdown) =>
    ipcRenderer.invoke('copy-note', projectId, sourceNoteId, title, markdown),
  changedNote: (projectId, id, revision) =>
    ipcRenderer.invoke('changed-note', projectId, id, revision),
  openNote: (projectId, id) => ipcRenderer.invoke('open-note', projectId, id),
  saveNote: (request) => ipcRenderer.invoke('save-note', request),
  peekImport: () => ipcRenderer.invoke('peek-import'),
  pickMarkdown: () => ipcRenderer.invoke('pick-markdown'),
  finishImport: (projectId) => ipcRenderer.invoke('finish-import', projectId),
  showNoteContextMenu: (noteId) => ipcRenderer.invoke('show-note-context-menu', noteId),
  setMoveNoteEnabled: (enabled) => ipcRenderer.invoke('set-move-note-enabled', enabled),
  onMoveNoteRequested: (callback) =>
    subscribe('move-note-requested', (_event, noteId) => {
      if (noteId === undefined || typeof noteId === 'string') callback(noteId);
    }),
  onImportAvailable: (callback) => subscribe('import-available', () => callback()),
};

contextBridge.exposeInMainWorld('electronAPI', api);
