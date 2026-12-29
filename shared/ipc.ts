import type { DesktopAPI } from './desktop-api';

type API = Required<DesktopAPI>;

// Each wire name points at the public method that owns its parameters and result.
interface Calls {
  'ai-complete': API['completeAI'];
  'ai-provider': API['aiProvider'];
  'ai-settings': API['saveAI'];
  'ai-run': API['runAI'];
  'get-library-connection': API['getLibraryConnection'];
  'reload-library': API['reloadLibrary'];
  'preview-reset': API['previewReset'];
  'reset-library': API['resetLibrary'];
  'switch-library': API['switchLibrary'];
  'export-user-css': API['exportUserCSS'];
  'set-language': API['setLanguage'];
  'get-editor-preferences': API['getEditorPreferences'];
  'save-editor-preferences': API['saveEditorPreferences'];
  'get-projects': API['getProjects'];
  'create-project': API['createProject'];
  'open-project': API['openProject'];
  'take-project-menu': API['takeProjectMenu'];
  'get-explorer': API['getExplorer'];
  'place-image': API['placeImage'];
  'read-image': API['readImage'];
  'list-templates': API['listTemplates'];
  'read-template': API['readTemplate'];
  'search-note-bodies': API['searchNoteBodies'];
  'create-folder': API['createFolder'];
  'move-note': API['moveNote'];
  'change-note-archive': API['changeNoteArchive'];
  'set-explorer-sort': API['setExplorerSort'];
  'library-version': API['libraryVersion'];
  'copy-note': API['copyNote'];
  'changed-note': API['changedNote'];
  'note-history': API['noteHistory'];
  'read-version': API['readVersion'];
  'open-note': API['openNote'];
  'save-note': API['saveNote'];
  'open-temporary': API['openTemporary'];
  'save-temporary': API['saveTemporary'];
  'peek-import': API['peekImport'];
  'pick-markdown': API['pickMarkdown'];
  'finish-import': API['finishImport'];
  'show-note-context-menu': API['showNoteContextMenu'];
  'set-note-menu': API['setNoteMenu'];
}

export type Channel = keyof Calls;
export type Args<K extends Channel> = K extends 'ai-run' | 'ai-complete'
  ? [request: Parameters<Calls[K]>[0] & { streamId?: string }]
  : Parameters<Calls[K]>;
export type Result<K extends Channel> = Awaited<ReturnType<Calls[K]>>;
export type Invoke = <K extends Channel>(channel: K, ...args: Args<K>) => Promise<Result<K>>;

export interface Notifications {
  'ai-preview': [streamId: string, text: string];
  'ai-action': [action: 'ask' | 'write'];
  'reset-requested': [];
  'disable-user-css': [];
  'project-menu-available': [];
  'open-note-requested': [];
  'move-note-requested': [noteId?: string];
  'identifiers-copied': [];
  'note-archive-requested': [
    projectId: string,
    noteId: string,
    action: import('./desktop-api').NoteArchiveAction,
  ];
  'import-available': [];
}

export type Notify = <K extends keyof Notifications>(channel: K, ...args: Notifications[K]) => void;

export type Subscribe = <K extends keyof Notifications>(
  channel: K,
  listener: (...args: Notifications[K]) => void,
) => () => void;

export interface RendererCommands {
  'ai-cancel': [];
}

export type Commands = <K extends keyof RendererCommands>(
  channel: K,
  ...args: RendererCommands[K]
) => void;

export type Handlers<Context> = {
  [K in Channel]: (context: Context, ...args: Args<K>) => Result<K> | Promise<Result<K>>;
};

export type CommandHandlers<Context> = {
  [K in keyof RendererCommands]: (context: Context, ...args: RendererCommands[K]) => void;
};

interface Validator<T> {
  safeParse: (input: unknown) => { success: true; data: T } | { success: false };
}

export type Requests = { [K in Channel]: Validator<Args<K>> };
export type Responses = { [K in Channel]: Validator<Result<K>> };
