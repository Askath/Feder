const { contextBridge, ipcRenderer } = require('electron');

async function invokeAI(channel, request, preview) {
  if (!preview) return ipcRenderer.invoke(channel, request);
  const streamId = crypto.randomUUID();
  const listener = (_, id, text) => {
    if (id === streamId) preview(text);
  };
  ipcRenderer.on('ai-preview', listener);
  try {
    return await ipcRenderer.invoke(channel, { ...request, streamId });
  } finally {
    ipcRenderer.removeListener('ai-preview', listener);
  }
}

contextBridge.exposeInMainWorld('electronAPI', {
  isMac: process.platform === 'darwin',
  onAIAction: (callback) => {
    const listener = (_, action) => callback(action);
    ipcRenderer.on('ai-action', listener);
    return () => ipcRenderer.removeListener('ai-action', listener);
  },
  completeAI: (request, preview) => invokeAI('ai-complete', request, preview),
  aiProvider: () => ipcRenderer.invoke('ai-provider'),
  saveAI: (settings) => ipcRenderer.invoke('ai-settings', settings),
  cancelAI: () => ipcRenderer.send('ai-cancel'),
  runAI: (request, preview) => invokeAI('ai-run', request, preview),
  exportUserCSS: (css) => ipcRenderer.invoke('export-user-css', css),
  onDisableUserStyles: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('disable-user-css', listener);
    return () => ipcRenderer.removeListener('disable-user-css', listener);
  },
  getEditorPreferences: () => ipcRenderer.invoke('get-editor-preferences'),
  saveEditorPreferences: (preferences) =>
    ipcRenderer.invoke('save-editor-preferences', preferences),
  getProjects: () => ipcRenderer.invoke('get-projects'),
  createProject: (name) => ipcRenderer.invoke('create-project', name),
  openProject: (projectId) => ipcRenderer.invoke('open-project', projectId),
  takeProjectMenu: () => ipcRenderer.invoke('take-project-menu'),
  onProjectMenuAvailable: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('project-menu-available', listener);
    return () => {
      ipcRenderer.removeListener('project-menu-available', listener);
    };
  },
  onOpenNoteRequested: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('open-note-requested', listener);
    return () => {
      ipcRenderer.removeListener('open-note-requested', listener);
    };
  },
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
  onMoveNoteRequested: (callback) => {
    const listener = (_event, noteId) => callback(noteId);
    ipcRenderer.on('move-note-requested', listener);
    return () => {
      ipcRenderer.removeListener('move-note-requested', listener);
    };
  },
  onImportAvailable: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('import-available', listener);
    return () => {
      ipcRenderer.removeListener('import-available', listener);
    };
  },
});
