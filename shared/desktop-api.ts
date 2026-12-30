import type { SaveNote } from './save-note';

export type { SaveNote };

export interface EditorPreferences {
  fontFamily: 'default' | 'menlo' | 'consolas' | 'courier-new' | `local:${string}`;
  fontSize: number;
  theme?: string;
  vim?: boolean;
}

export interface Project {
  id: string;
  name: string;
}

export type ProjectCommand = 'new' | 'open';

export type ProjectAction =
  { kind: 'create-project'; name: string } | { kind: 'open-project'; projectId: string };

export type NoteArchiveAction = 'archive' | 'restore' | 'delete';

export type ExplorerSort = 'recent' | 'name';

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
}

export interface Explorer {
  notes: NoteSummary[];
  folders: Folder[];
  sort: ExplorerSort;
}

export interface NoteSummary {
  id: string;
  projectId: string;
  notebookId: string;
  title: string;
  revision: number;
  excerpt?: string;
  templateType?: string;
  isTemplate?: boolean;
  archived?: boolean;
  project?: string;
  updatedAt: number;
  tags: readonly string[];
}

export interface Note extends NoteSummary {
  markdown: string;
}

export interface BodyMatch {
  noteId: string;
}

export interface TemplateSummary extends NoteSummary {
  project: string;
}

export interface NoteLibrary {
  getProjects: () => Promise<{
    projects: Project[];
    remote?: boolean;
    lastProjectId: string;
    lastNoteId: string | null;
  }>;
  createProject: (name: string) => Promise<Project>;
  openProject: (projectId: string) => Promise<Explorer>;
  getExplorer: (projectId: string) => Promise<Explorer>;
  placeImage: (projectId: string, noteId: string) => Promise<{ id: string; name: string } | null>;
  readImage: (
    projectId: string,
    noteId: string,
    id: string,
  ) => Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string } | null>;
  listTemplates: () => Promise<TemplateSummary[]>;
  readTemplate: (id: string) => Promise<string>;
  searchNoteBodies: (request: { projectId: string; query: string }) => Promise<BodyMatch[]>;
  createFolder: (projectId: string, name: string, parentId: string | null) => Promise<Folder>;
  moveNote: (projectId: string, noteId: string, folderId: string | null) => Promise<void>;
  changeNoteArchive: (
    projectId: string,
    noteId: string,
    revision: number,
    action: NoteArchiveAction,
  ) => Promise<boolean>;
  setExplorerSort: (projectId: string, sort: ExplorerSort) => Promise<void>;
  libraryVersion: () => Promise<string>;
  copyNote: (
    projectId: string,
    sourceNoteId: string,
    title: string,
    markdown: string,
  ) => Promise<Note>;
  changedNote: (projectId: string, id: string, revision: number) => Promise<Note | null>;
  noteHistory?: (
    projectId: string,
    id: string,
  ) => Promise<{ revision: number; updatedAt: number }[]>;
  readVersion?: (projectId: string, id: string, revision: number) => Promise<string>;
  openNote: (projectId: string, id: string) => Promise<Note>;
  saveNote: (request: SaveNote) => Promise<Note>;
}

export interface AIConfig {
  language?: string;
  languages?: [string, string][];
  keyProvider?: string;
  provider: string;
  enabled: boolean;
  engine: string;
  scope: string;
  apple: boolean;
}

export interface InlineRequest {
  projectId?: string;
  noteId?: string;
  prefix: string;
  suffix: string;
  engine: string;
  scope: string;
}

export interface ProjectExchange {
  question: string;
  answer: string;
}

type DatabaseMode = 'local' | 'supabase';
export type LibraryChoice =
  { remote: true; url: string; token: string } | { mode: DatabaseMode; url: string; ca?: string };
export interface LibraryConnectionInfo {
  mode?: DatabaseMode;
  configured?: DatabaseMode[];
  libraryId?: string;
  remote: boolean;
  url: string;
  hasToken: boolean;
  secure: boolean;
}

export interface DesktopAPI extends NoteLibrary {
  readonly isMac: boolean;
  onAIAction?: (callback: (action: 'ask' | 'write') => void) => () => void;
  aiProvider?: () => Promise<AIConfig>;
  completeAI: (
    request: InlineRequest,
    preview?: (text: string) => void,
  ) => Promise<string | { error: string }>;
  saveAI: (settings: AIConfig & { key: string }) => Promise<void>;
  cancelAI?: () => void;
  runAI: (
    request:
      | { mode: 'ask'; projectId: string; prompt: string; history: ProjectExchange[] }
      | { mode: 'write'; text: string; prompt: string },
    preview?: (text: string) => void,
  ) => Promise<string | { error: string }>;
  getLibraryConnection?: () => Promise<LibraryConnectionInfo>;
  reloadLibrary?: () => Promise<void>;
  onResetRequested?: (callback: () => void) => () => void;
  previewReset?: () => Promise<
    { projects: number; notes: number; origin: string } | 'pending' | 'denied' | 'unavailable'
  >;
  resetLibrary?: (phrase: string) => Promise<boolean>;
  switchLibrary?: (choice: LibraryChoice) => Promise<void>;
  exportUserCSS?: (css: string) => Promise<void>;
  onDisableUserStyles?: (callback: () => void) => () => void;
  setLanguage?: (language: 'en' | 'de') => Promise<void>;
  getEditorPreferences: () => Promise<EditorPreferences>;
  saveEditorPreferences: (preferences: EditorPreferences) => Promise<void>;
  takeProjectMenu: () => Promise<ProjectCommand | null>;
  onProjectMenuAvailable: (callback: () => void) => () => void;
  onOpenNoteRequested: (callback: () => void) => () => void;
  openTemporary: () => Promise<{ name: string; markdown: string }>;
  saveTemporary: (markdown: string) => Promise<boolean>;
  peekImport: () => Promise<string | null>;
  pickMarkdown: () => Promise<void>;
  finishImport: (projectId?: string) => Promise<Note | null>;
  onImportAvailable: (callback: () => void) => () => void;
  showNoteContextMenu: (projectId: string, noteId: string) => Promise<void>;
  setNoteMenu: (
    note: { projectId: string; noteId: string; archived: boolean } | null,
  ) => Promise<void>;
  onIdentifiersCopied?: (callback: () => void) => () => void;
  onNoteArchiveRequested?: (
    callback: (projectId: string, noteId: string, action: NoteArchiveAction) => void,
  ) => () => void;
  onMoveNoteRequested: (callback: (noteId?: string) => void) => () => void;
}
