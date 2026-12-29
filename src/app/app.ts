import { libraryKey } from './library-key';
import { translate } from './language';
import { AISettings } from './features/ai/ai-settings';
import { AiDialog } from './features/ai/ai-dialog';
import { PaneHandle } from './features/layout/pane-handle';
import { DebouncedSave } from './features/notes/debounced-save';
import { Editor } from './features/editor/editor';
import { TagPill } from './features/tags/tag-pill';
import {
  AfterViewInit,
  Component,
  computed,
  effect,
  inject,
  DestroyRef,
  signal,
  resource,
  linkedSignal,
  viewChild,
} from '@angular/core';
import { Sidebar } from './features/layout/sidebar/sidebar';
import { Footer } from './features/layout/footer/footer';
import { Toolbar } from './features/layout/toolbar/toolbar';
import type { ViewMode } from './features/layout/view-switcher/view-switcher';
import { locale } from './language';
import { Dialog } from './features/layout/dialog/dialog';
import { ConflictDialog } from './features/layout/dialog/conflict-dialog/conflict-dialog';
import { SaveDialog } from './features/layout/dialog/save-dialog/save-dialog';
import { ResetDialog } from './features/layout/dialog/reset-dialog/reset-dialog';
import { UnsavedDialog } from './features/layout/dialog/unsaved-dialog/unsaved-dialog';
import { resolveTheme } from './themes/themes';
import { ImportDialog } from './features/layout/dialog/import-dialog/import-dialog';
import { EditorSettings } from './features/editor/editor-preferences';
import { NativeRequests } from './native-requests';
import { ELECTRON_API, NOTE_LIBRARY } from './electron-api';
import { SettingsDialog } from './features/layout/dialog/settings-dialog/settings-dialog';
import { OpenNoteDialog } from './features/layout/dialog/open-note-dialog/open-note-dialog';
import { ProjectDialog } from './features/layout/dialog/project-dialog/project-dialog';
import { ProjectExplorer } from './features/layout/project-explorer/project-explorer';
import { ProjectLibrary } from './features/projects/project-library';
import type { Note, NoteSummary, ProjectAction } from './notes.types';
import { formatTagQuery, parseTagQuery } from './features/tags/tag-query';
import {
  NoteSession,
  decideSwitch,
  type EditorAction,
  type SwitchEvent,
} from './features/notes/note-session';

type Operation = 'idle' | 'placing' | 'saving' | 'switching';

@Component({
  selector: 'app-root',
  host: { id: 'workspace', class: 'rv-workspace' },
  providers: [NativeRequests],
  imports: [
    Sidebar,
    PaneHandle,
    TagPill,
    Footer,
    Toolbar,
    Editor,
    Dialog,

    ConflictDialog,
    SaveDialog,
    ResetDialog,
    UnsavedDialog,
    ImportDialog,
    ProjectDialog,
    OpenNoteDialog,
    SettingsDialog,
    AiDialog,
    ProjectExplorer,
  ],
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App implements AfterViewInit {
  protected readonly t = translate;
  protected readonly historyDate = computed(
    () => new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'medium' }),
  );
  protected readonly editor = viewChild(Editor);
  protected readonly conflict = signal<{ createdId?: string } | null>(null);
  private readonly saveDialog = viewChild.required(SaveDialog);
  private readonly resetDialog = viewChild<ResetDialog>('resetPrompt');
  protected readonly resetRequested = signal(false);
  private readonly showResetWhenReady = effect(() => {
    const dialog = this.resetDialog();
    if (dialog && this.resetRequested()) {
      this.resetRequested.set(false);
      void dialog.show();
    }
  });
  protected resetComplete() {
    this.session.load(undefined);
    sessionStorage.setItem('feder.reset', '1');
    void this.api?.reloadLibrary?.();
  }
  private readonly unsavedDialog = viewChild.required(UnsavedDialog);
  private readonly importDialog = viewChild.required(ImportDialog);
  protected readonly ai = inject(AISettings);
  private readonly aiDialog = viewChild<AiDialog>('aiDialog');
  private readonly aiRequested = signal<
    | { action: 'write'; selection: ReturnType<Editor['captureSelection']> }
    | { action: 'ask'; projectId: string }
    | null
  >(null);
  private readonly showAIWhenReady = effect(() => {
    const dialog = this.aiDialog();
    const request = this.aiRequested();
    if (dialog && request) {
      this.aiRequested.set(null);
      if (request.action === 'write') dialog.showWriting(request.selection);
      else dialog.showQuestion(request.projectId);
    }
  });
  private readonly settingsDialog = viewChild<SettingsDialog>('preferencesDialog');
  private readonly settingsRequested = signal(false);
  private readonly openSettingsWhenReady = effect(() => {
    const dialog = this.settingsDialog();
    if (dialog && this.settingsRequested()) {
      this.settingsRequested.set(false);
      dialog.show(this.settings.current());
    }
  });
  private readonly openNoteDialog = viewChild<OpenNoteDialog>('quickOpen');
  private imageAfterSave = false;
  private templateRange?: { from: number; to: number };
  private readonly openRequested = signal<{ search: string } | 'templates' | null>(null);
  private readonly showWhenReady = effect(() => {
    const dialog = this.openNoteDialog();
    const request = this.openRequested();
    if (dialog && request) {
      this.openRequested.set(null);
      if (request === 'templates') void dialog.showTemplates();
      else dialog.show(request.search);
    }
  });
  protected readonly projectDialog = viewChild.required(ProjectDialog);
  protected readonly projectExplorer = viewChild.required(ProjectExplorer);
  private readonly api = inject(ELECTRON_API);
  protected readonly settings = inject(EditorSettings);
  private readonly appearanceEffect = effect(() => {
    const theme = resolveTheme(this.settings.current().theme);
    const root = document.documentElement;
    root.dataset['theme'] = theme.dark ? 'dark' : 'light';
    root.dataset['palette'] = theme.palette;
  });
  private readonly native = inject(NativeRequests);
  private readonly lifetime = inject(DestroyRef);
  protected readonly session = inject(NoteSession);
  private readonly deferredSave = new DebouncedSave(
    () => this.busy || this.editingTitle,
    () => {
      if (this.session.id() && this.session.dirty()) void this.save(undefined, false, true);
    },
  );

  protected edited(): void {
    this.session.edit();
    if (this.session.id()) this.deferredSave.schedule();
  }

  protected editingTitle = false;
  protected originalTitle = '';
  private readonly activity = signal<Operation>('idle');
  protected get operation(): Operation {
    return this.activity();
  }
  private set operation(value: Operation) {
    this.activity.set(value);
  }
  private readonly notes = inject(NOTE_LIBRARY);
  private pendingAction?: EditorAction;
  protected readonly library = inject(ProjectLibrary);
  protected readonly explorerOpen = signal(window.innerWidth >= 1000);
  protected readonly section = linkedSignal({
    source: this.library.projectId,
    computation: () => 'all',
  });
  protected readonly templates = resource({
    params: () => (this.section() === 'templates' ? this.library.explorer() : undefined),
    loader: async () => (await this.notes?.listTemplates()) ?? [],
  });
  protected readonly activeExplorer = computed(() => {
    const explorer = this.library.explorer();
    return { ...explorer, notes: explorer.notes.filter((note) => !note.archived) };
  });
  protected readonly visibleExplorer = computed(() => {
    const explorer = this.activeExplorer();
    if (this.section() === 'archive')
      return { ...explorer, notes: this.library.explorer().notes.filter((note) => note.archived) };
    if (this.section() === 'templates')
      return { ...explorer, notes: this.templates.hasValue() ? this.templates.value() : [] };
    if (this.section() === 'all' && this.sidebarOpen())
      return { ...explorer, notes: explorer.notes.filter((note) => !note.isTemplate) };
    return explorer;
  });
  protected readonly favoriteIds = signal(this.loadIds('favorites'));
  protected readonly pinned = signal(this.loadIds('pins'));
  protected readonly current = computed(() =>
    this.library.explorer().notes.find((n) => n.id === this.session.id()),
  );
  protected readonly favoriteCount = computed(
    () => this.activeExplorer().notes.filter((n) => this.favoriteIds().has(n.id)).length,
  );
  protected readonly scopeTitle = computed(() => {
    const tag = this.activeTag();
    if (this.section() === 'templates') return translate('Templates');
    if (tag) return '#' + tag;
    const key = this.section();
    if (key === 'archive') return translate('Archive');
    if (key === 'recent') return translate('Recent');
    if (key === 'favorites') return translate('Favorites');
    return (
      this.library.explorer().folders.find((f) => f.id === key)?.name ?? translate('All notes')
    );
  });
  private loadIds(key: string): Set<string> {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(libraryKey('notebooks.' + key)) ?? '[]');
      return new Set(
        Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [],
      );
    } catch {
      return new Set();
    }
  }
  protected toggleFavorite(key: 'favorites' | 'pins' = 'favorites'): void {
    const collection = key === 'favorites' ? this.favoriteIds : this.pinned;
    const id = this.session.id();
    if (!id) return;
    const ids = new Set(collection());
    if (!ids.delete(id)) ids.add(id);
    collection.set(ids);
    try {
      localStorage.setItem(libraryKey('notebooks.' + key), JSON.stringify([...ids]));
    } catch {
      this.warning.set('Could not save this preference.');
    }
  }
  protected selectSection(key: string): void {
    this.tagFilter.set('');
    this.section.set(key);
    this.explorerOpen.set(true);
    this.projectExplorer().selectedFolder.set(
      this.library.explorer().folders.some((f) => f.id === key) ? key : null,
    );
  }
  protected createFolder(): void {
    this.explorerOpen.set(true);
    this.projectExplorer().createFolder();
  }
  protected moveCurrent(): void {
    const note = this.current();
    if (note && !note.archived) this.projectExplorer().showMove(note);
  }

  protected readonly tagFilter = linkedSignal({
    source: this.library.projectId,
    computation: (): string | undefined => undefined,
  });
  protected readonly activeTag = computed(() => {
    const { tags, text } = parseTagQuery(this.tagFilter() ?? '');
    return tags.length === 1 && !text ? tags[0] : undefined;
  });
  protected readonly sidebarOpen = signal(window.innerWidth >= 1100);

  protected readonly error = signal('');
  protected readonly warning = signal('');
  protected readonly success = signal('');
  private successTimer?: number;

  private showSuccess(message: string): void {
    if (this.lifetime.destroyed) return;
    window.clearTimeout(this.successTimer);
    this.success.set(message);
    this.successTimer = window.setTimeout(() => {
      this.success.set('');
    }, 3500);
  }

  protected readonly notices = [
    { label: 'Error', source: this.error },
    { label: 'Library error', source: this.library.error },
    { label: 'Warning', source: this.warning },
  ];

  protected dismissNotice(source: typeof this.error): void {
    source.set('');
    this.editor()?.focus();
  }

  protected readonly viewMode = signal<ViewMode>('split');
  protected readonly isMac = this.api?.isMac ?? false;

  private readonly noteMenuState = effect(() => {
    const noteId = this.session.id();
    const projectId = this.session.projectId();
    const note =
      noteId && projectId ? { projectId, noteId, archived: !!this.current()?.archived } : null;
    if (this.api?.setNoteMenu) {
      void this.api.setNoteMenu(note).catch(() => {
        this.warning.set('Could not update the File menu.');
      });
    }
  });

  ngAfterViewInit(): void {
    const unsubscribeAI = this.api?.onAIAction?.((action) => {
      this.showAI(action);
    });
    if (unsubscribeAI) this.lifetime.onDestroy(unsubscribeAI);
    let narrow = window.innerWidth <= 980;
    let restoreSidebar = false;
    const adapt = () => {
      const compact = window.innerWidth <= 980;
      if (compact === narrow) return;
      narrow = compact;
      if (compact) {
        restoreSidebar = this.sidebarOpen();
        this.sidebarOpen.set(false);
      } else if (restoreSidebar) this.sidebarOpen.set(true);
    };
    this.lifetime.onDestroy(() => {
      this.deferredSave.cancel();
    });
    const protectDraft = (event: BeforeUnloadEvent) => {
      if (this.session.dirty()) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', protectDraft);
    this.lifetime.onDestroy(() => {
      window.removeEventListener('beforeunload', protectDraft);
    });
    window.addEventListener('resize', adapt);
    window.addEventListener('keydown', this.handleShortcut, true);
    this.lifetime.onDestroy(() => {
      window.removeEventListener('resize', adapt);
      window.removeEventListener('keydown', this.handleShortcut, true);
    });
    void this.settings.ready.then((loaded) => {
      if (!loaded) this.warning.set('Could not load editor settings.');
    });
    if (this.notes?.getProjects) void this.initializeLibrary();
  }

  protected showAI(action: 'ask' | 'write') {
    if (this.busy || !this.ai.current().enabled) return;
    const projectId = this.library.projectId();
    if (action === 'write')
      this.aiRequested.set({ action, selection: this.editor()?.captureSelection() });
    else if (projectId) this.aiRequested.set({ action, projectId });
  }

  private readonly handleShortcut = (event: KeyboardEvent): void => {
    const modifier = this.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (!modifier || event.altKey || event.isComposing) return;
    const key = event.key.toLowerCase();
    if (event.shiftKey) {
      if (key === 'n' && !this.busy) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) this.projectDialog().show('new');
        return;
      }
      if (this.ai.current().enabled && (key === 'a' || key === 'j') && !this.busy) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        this.showAI(key === 'j' ? 'write' : 'ask');
      }
      return;
    }
    if (key === 's') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) this.requestSave();
      return;
    }
    if (key === 't' && event.target instanceof Element && event.target.closest('.cm-content')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) this.showTemplates();
      return;
    }
    if (['k', 'n', ','].includes(key) && !event.repeat && !this.busy) {
      event.preventDefault();
      event.stopPropagation();
      if (key === 'k') this.showOpenNote('> ');
      else if (key === 'n') this.requestNewNote();
      else void this.showSettings();
      return;
    }
    if (key === 'o' && this.library.projectId()) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) this.showOpenNote();
      return;
    }
    this.editor()?.handleViewShortcut(event);
  };

  private get busy(): boolean {
    return (
      this.lifetime.destroyed ||
      this.operation !== 'idle' ||
      this.native.checking ||
      !!this.conflict() ||
      this.historyDialog().open ||
      this.saveDialog().open ||
      this.resetRequested() ||
      (this.resetDialog()?.open ?? false) ||
      this.unsavedDialog().open ||
      this.importDialog().open ||
      this.projectDialog().open ||
      this.openRequested() !== null ||
      (this.openNoteDialog()?.open ?? false) ||
      this.aiRequested() !== null ||
      (this.aiDialog()?.open ?? false) ||
      this.settingsRequested() ||
      (this.settingsDialog()?.open ?? false) ||
      this.projectExplorer().actionOpen
    );
  }

  protected readonly historyDialog = viewChild.required<Dialog>('historyDialog');
  protected readonly historyTarget = signal<NoteSummary | undefined>(undefined);
  protected readonly versions = resource({
    params: this.historyTarget,
    loader: async ({ params }) => this.notes?.noteHistory?.(params.projectId, params.id) ?? [],
  });
  protected readonly selectedVersion = linkedSignal(() =>
    this.versions.hasValue() ? this.versions.value()[0]?.revision : undefined,
  );
  protected readonly previewVersion = resource({
    params: () => {
      const note = this.historyTarget();
      const revision = this.selectedVersion();
      return note && revision ? { note, revision } : undefined;
    },
    loader: async ({ params: { note, revision } }) =>
      this.notes?.readVersion?.(note.projectId, note.id, revision),
  });

  protected showHistory(): void {
    if (this.busy || this.session.dirty()) return;
    this.historyTarget.set(this.session.current());
    this.historyDialog().show();
  }

  protected closeHistory(): void {
    this.historyTarget.set(undefined);
    this.historyDialog().close();
    void this.offerFileRequest();
  }

  protected async restoreVersion(): Promise<void> {
    const note = this.historyTarget();
    const editor = this.editor();
    const markdown = this.previewVersion.hasValue() ? this.previewVersion.value() : undefined;
    if (
      !editor ||
      !note ||
      note !== this.session.current() ||
      this.session.dirty() ||
      this.operation !== 'idle' ||
      !this.notes ||
      markdown === undefined
    )
      return;
    this.operation = 'saving';
    try {
      const restored = await this.notes.saveNote({
        projectId: note.projectId,
        noteId: note.id,
        expectedRevision: note.revision,
        markdown,
      });
      editor.load(restored.markdown);
      this.session.load(restored);
      this.error.set('');
      await this.library.notesChanged();
    } catch {
      this.error.set('Could not restore this version. Check for newer edits and try again.');
    } finally {
      this.operation = 'idle';
      this.closeHistory();
    }
  }

  protected async showSettings(): Promise<void> {
    await this.settings.ready;
    if (!this.busy && !this.settings.saving()) this.settingsRequested.set(true);
  }

  protected async toggleTheme(): Promise<void> {
    try {
      await this.settings.toggleTheme();
    } catch {
      this.error.set('Could not save theme. Try again.');
    }
  }

  private listenForNativeRequests(): void {
    this.lifetime.onDestroy(() => {
      window.clearTimeout(this.successTimer);
    });
    if (sessionStorage.getItem('feder.reset')) {
      sessionStorage.removeItem('feder.reset');
      this.showSuccess('Library reset. Previous data permanently deleted.');
    }
    const stopReset = this.api?.onResetRequested?.(() => {
      this.requestEditorAction({ kind: 'reset' });
    });
    if (stopReset) this.lifetime.onDestroy(stopReset);
    const stopCopy = this.api?.onIdentifiersCopied?.(() => {
      this.showSuccess('Note and project IDs copied.');
    });
    if (stopCopy) this.lifetime.onDestroy(stopCopy);
    const unsubscribe = this.api?.onNoteArchiveRequested?.(
      (projectId, noteId, action) => void this.changeNoteArchive(projectId, noteId, action),
    );
    if (unsubscribe) this.lifetime.onDestroy(unsubscribe);
    this.native.listen(
      () => {
        void this.offerFileRequest();
      },
      () => {
        this.showOpenNote();
      },
      (noteId) => {
        if (this.busy) return;
        const id = noteId ?? this.session.id();
        const note = this.library.explorer().notes.find((entry) => entry.id === id);
        if (note && !note.archived) this.projectExplorer().showMove(note);
      },
    );
  }

  private async changeNoteArchive(
    projectId: string,
    noteId: string,
    action: import('./notes.types').NoteArchiveAction,
  ): Promise<void> {
    if (this.busy || !this.notes) return;
    const note = this.library
      .explorer()
      .notes.find((note) => note.id === noteId && note.projectId === projectId);
    if (!note) return;
    const active = this.session.id() === noteId && this.session.projectId() === projectId;
    if (active && (this.session.dirty() || this.editingTitle)) {
      this.warning.set('Save your changes before archiving, restoring or deleting this note.');
      return;
    }
    const editor = this.editor();
    this.operation = 'switching';
    this.deferredSave.cancel();
    editor?.setEditable(false);
    try {
      if (await this.notes.changeNoteArchive(projectId, noteId, note.revision, action)) {
        this.showSuccess(
          { archive: 'Note archived.', restore: 'Note restored.', delete: 'Note deleted.' }[action],
        );
        if (active && !this.lifetime.destroyed) {
          editor?.load();
          this.session.load(undefined);
        }
        await this.library.refresh();
      }
    } catch {
      this.error.set('Could not change the note archive. Refresh and try again.');
      await this.library.refresh();
    } finally {
      this.operation = 'idle';
      if (!this.lifetime.destroyed) editor?.setEditable(true);
      if (this.session.dirty() && this.session.id()) this.deferredSave.schedule();
    }
    await this.offerFileRequest();
  }

  private async initializeLibrary(): Promise<void> {
    const isDestroyed = () => this.lifetime.destroyed;
    // Local file requests must not wait on a remote project or explorer request.
    this.listenForNativeRequests();
    const pendingFile = this.offerFileRequest();
    let lastNoteId: string | null = null;
    try {
      lastNoteId = await this.library.initialize();
    } catch {
      this.library.error.set(
        'Library unavailable. Check the server URL and access token in Settings > Library.',
      );
    }
    if (isDestroyed()) return;
    if (this.notes?.libraryVersion) {
      const { watchNote, reloadEditor } = await import('./features/notes/watch-note');
      if (isDestroyed()) return;
      this.lifetime.onDestroy(
        watchNote(
          this.notes,
          this.session,
          () => this.busy || this.editingTitle,
          reloadEditor(this.editor),
          () => {
            this.deferredSave.cancel();
            this.conflict.set({});
          },
          () => this.library.refresh(true),
          () => isDestroyed() || this.operation !== 'idle',
          () => {
            if (this.session.dirty() || this.editingTitle) {
              this.deferredSave.cancel();
              this.library.error.set(
                'Library reset elsewhere. Copy unsaved work before reopening Feder.',
              );
            } else if (!this.busy) void this.api?.reloadLibrary?.();
          },
        ),
      );
    }
    await Promise.all([this.library.refresh(), pendingFile]);
    if (isDestroyed()) return;
    if (!this.activeExplorer().notes.some(({ id }) => id === lastNoteId)) lastNoteId = null;
    if (
      lastNoteId &&
      !this.session.documentVersion() &&
      !this.session.dirty() &&
      !this.session.id() &&
      !this.editingTitle &&
      !this.busy
    ) {
      await this.applyEditorAction({ kind: 'open', noteId: lastNoteId });
    } else {
      await this.offerFileRequest();
    }
  }

  protected requestProjectAction(action: ProjectAction): void {
    if (action.kind === 'open-project' && action.projectId === this.library.projectId()) {
      this.explorerOpen.set(true);
      this.cancelProjectDialog();
      return;
    }
    this.requestEditorAction(action);
  }

  protected cancelProjectDialog(): void {
    this.editor()?.focus();
    void this.offerFileRequest();
  }

  protected onExplorerActionClosed(): void {
    if (!this.explorerOpen()) this.editor()?.focus();
    void this.offerFileRequest();
  }

  protected filterByTag(tag: string): void {
    this.selectSection('all');
    this.tagFilter.set(formatTagQuery(tag));
  }

  protected setTagFilter(query: string): void {
    if (this.section() !== 'templates' && this.section() !== 'archive') this.section.set('all');
    this.projectExplorer().selectedFolder.set(null);
    this.tagFilter.set(query);
  }

  protected async pickMarkdown(): Promise<void> {
    if (this.busy) return;
    try {
      await this.api?.pickMarkdown();
    } catch {
      this.error.set('Could not open the Markdown picker.');
    }
  }

  protected offerFileRequest(): Promise<void> {
    return this.native.check({
      busy: () => this.busy,
      project: (command) => {
        this.projectDialog().show(command);
      },
      open: () => {
        this.showOpenNote();
      },
      error: (message) => {
        this.error.set(message);
      },
      importFile: (filename) => {
        void this.importDialog().prepare(filename, () => this.library.importDestination());
      },
    });
  }

  protected confirmImport(projectId: string): void {
    this.requestEditorAction({ kind: 'import', projectId });
  }

  protected async cancelImport(): Promise<void> {
    this.operation = 'switching';
    const discarded = await this.native.discardImport();
    if (!discarded) this.error.set('Could not cancel the Markdown import.');
    this.operation = 'idle';
    this.editor()?.focus();
    if (discarded) await this.offerFileRequest();
  }

  protected handleTitleKey(event: KeyboardEvent, input: HTMLInputElement): void {
    if (event.isComposing || input.readOnly || this.operation !== 'idle') return;
    if (event.key === 'Escape') {
      input.value = this.session.id() ? this.session.title() : this.originalTitle;
      this.session.editTitle(input.value);
    } else if (event.key !== 'Enter') return;
    else if (this.session.id()) this.originalTitle = this.session.title();
    // Enter must not insert a newline after focus moves back to CodeMirror.
    event.preventDefault();
    input.blur();
    this.editor()?.focus();
  }

  protected renameNote(): void {
    if (!this.session.id()) return;
    const title = this.session.rename();
    if (!title) {
      this.session.editTitle(this.session.title());
      return;
    }
    // Closing a modal restores focus to the title. A second blur must not commit a cancelled edit.
    if (this.busy || this.pendingAction || this.originalTitle === this.session.titleInput()) return;
    this.error.set('');
    void this.save(title);
  }

  protected importTemporary(): void {
    if (this.busy || !this.session.temporary()) return;
    void this.save(this.session.temporary().replace(/\.(md|markdown)$/i, '') || 'Untitled');
  }

  private async saveToDisk(): Promise<void> {
    const editor = this.editor();
    if (!editor || !this.api) return;
    this.operation = 'saving';
    editor.setEditable(false);
    let saved = false;
    try {
      saved = await this.api.saveTemporary(editor.markdown);
      if (saved) this.session.load(undefined, this.session.temporary());
    } catch {
      this.error.set(
        'Could not save Markdown. Choose a writable .md or .markdown file up to 5 MiB.',
      );
    } finally {
      this.operation = 'idle';
      if (!this.lifetime.destroyed) {
        editor.setEditable(true);
        editor.focus();
        await this.resolveSwitch(saved ? 'saved' : 'cancel');
      }
    }
  }

  protected requestSave(): void {
    if (this.busy) return;
    this.error.set('');
    if (this.session.temporary()) {
      void this.saveToDisk();
      return;
    }
    if (!this.session.id()) {
      const title = this.session.draftTitle().trim();
      if (title) void this.save(title);
      else this.saveDialog().show();
      return;
    }
    void this.save();
  }

  protected requestNewNote(): void {
    this.requestEditorAction({ kind: 'new' });
  }

  protected runCommand(command: string): void {
    switch (command) {
      case 'new':
        this.requestNewNote();
        return;
      case 'save':
        this.requestSave();
        return;
      case 'move':
        this.moveCurrent();
        return;
      case 'pin':
        this.toggleFavorite('pins');
        break;
      case 'image':
        if (this.session.temporary()) {
          this.error.set('Import this note into the library before adding attachments.');
          return;
        }
        if (this.session.id()) void this.placeImage();
        else {
          this.imageAfterSave = true;
          this.requestSave();
        }
        return;
      case 'template':
        this.showTemplates();
        return;
      case 'favorite':
        this.toggleFavorite();
        break;
      case 'split':
      case 'preview':
      case 'editor':
        this.viewMode.set(command);
        break;
      case 'sidebar':
        this.sidebarOpen.update((open) => !open);
        break;
      case 'explorer':
        this.explorerOpen.update((open) => !open);
        break;
      case 'folder':
        this.createFolder();
        return;
      case 'open':
        this.projectDialog().show('open');
        return;
      case 'project':
        this.projectDialog().show('new');
        return;
      case 'theme':
        void this.toggleTheme();
        break;
      case 'settings':
        void this.showSettings();
        return;
    }
    void this.offerFileRequest();
  }

  private async placeImage(): Promise<void> {
    const projectId = this.session.projectId();
    const noteId = this.session.id();
    if (!projectId || !noteId || !this.notes || this.busy) return;
    this.operation = 'placing';
    this.error.set('');
    try {
      const image = await this.notes.placeImage(projectId, noteId);
      if (!image || this.lifetime.destroyed) return;
      const alt = image.name.replace(/[\r\n]/g, ' ').replace(/[\\[\]]/g, '\\$&');
      if (this.viewMode() === 'preview') this.viewMode.set('split');
      this.editor()?.insertMarkdown(`![${alt}](attachment/${image.id})`);
    } catch {
      this.error.set('Could not place image. Choose a PNG or JPEG up to 20 MB.');
    } finally {
      this.operation = 'idle';
      if (!this.lifetime.destroyed) {
        this.editor()?.focus();
        await this.offerFileRequest();
      }
    }
  }

  protected showTemplates(range?: { from: number; to: number }): void {
    if (this.busy) return;
    this.templateRange = range;
    this.openRequested.set('templates');
  }

  protected applyTemplate({
    id,
    body,
    templateType,
  }: {
    id: string;
    body: string;
    templateType?: string;
  }): void {
    if (this.viewMode() === 'preview') this.viewMode.set('split');
    const editor = this.editor();
    const range = this.templateRange;
    const text = editor?.markdown;
    if (text === '' || (range?.from === 0 && range.to === text?.length)) {
      const fields = [];
      if (templateType) fields.push('show_template_in_explorer: ' + JSON.stringify(templateType));
      if (id === 'template-implementation-plan' || id === 'template-code-exploration') {
        fields.push('tags: ["status:draft"]');
      }
      if (id === 'template-implementation-plan') {
        // Previously seeded templates can still contain the original state line.
        body = body.replace(/^## Status\n\nState: draft$/m, '## Status');
      }
      if (fields.length) body = ['---', ...fields, '---', '', body].join('\n');
    }
    editor?.insertMarkdown(body, range);
    void this.offerFileRequest();
  }

  protected showOpenNote(initial = ''): void {
    if (!this.library.projectId() || this.native.deferOpen() || this.busy) return;
    this.openRequested.set({ search: initial });
  }

  protected selectQuickOpenNote(noteId: string): void {
    if (noteId === this.session.id()) {
      void this.offerFileRequest();
      return;
    }
    this.requestOpenNote(noteId);
  }

  protected requestOpenNote(noteId: string): void {
    if (noteId === this.session.id()) return;
    const projectId =
      this.section() === 'templates'
        ? this.visibleExplorer().notes.find((note) => note.id === noteId)?.projectId
        : undefined;
    this.requestEditorAction({ kind: 'open', noteId, projectId });
  }

  protected requestEditorAction(action: EditorAction): void {
    if (this.busy) return;
    void this.resolveSwitch('request', action);
  }

  protected async resolveSwitch(event: SwitchEvent, action = this.pendingAction): Promise<void> {
    if (this.imageAfterSave) {
      this.imageAfterSave = false;
      if (event === 'saved') return this.placeImage();
    }
    const decision = decideSwitch(action, this.session.dirty(), event);
    this.pendingAction = undefined;
    switch (decision.kind) {
      case 'prompt':
        this.pendingAction = decision.action;
        this.unsavedDialog().show();
        break;
      case 'apply':
        await this.applyEditorAction(decision.action);
        break;
      case 'cancel-import':
        await this.cancelImport();
        break;
      case 'stay':
        if (event === 'cancel') this.editor()?.focus();
        await this.offerFileRequest();
    }
  }

  private async applyEditorAction(action: EditorAction): Promise<void> {
    if (action.kind === 'reset') {
      this.deferredSave.cancel();
      this.resetRequested.set(true);
      return;
    }
    const editor = this.editor();
    if (!editor || this.operation !== 'idle') return;
    this.deferredSave.cancel();
    this.operation = 'switching';
    editor.setEditable(false);
    try {
      let note: Note | null = null;
      const file = action.kind === 'temporary' ? await this.api?.openTemporary() : undefined;
      if (action.kind === 'temporary' && !file) throw new Error('Could not open Markdown');
      const changingProject = action.kind === 'open-project' || action.kind === 'create-project';
      if (changingProject) await this.library.switchProject(action);
      if (action.kind === 'import') {
        note = (await this.api?.finishImport(action.projectId)) ?? null;
        if (!note) throw new Error('Import did not return a note');
      } else if (action.kind === 'open') {
        const projectId = action.projectId ?? this.library.projectId();
        if (!this.notes || !projectId) throw new Error('Project not found');
        note = await this.notes.openNote(projectId, action.noteId);
        if (note.projectId !== this.library.projectId()) {
          await this.library.switchProject({ kind: 'open-project', projectId: note.projectId });
          this.section.set(action.fromLink ? 'all' : 'templates');
        }
      }
      if (this.lifetime.destroyed) return;
      if (action.kind === 'new') {
        if (this.viewMode() === 'preview') this.viewMode.set('split');
        if (this.section() === 'archive') this.selectSection('all');
      }
      editor.load(file?.markdown ?? note?.markdown);
      this.session.load(note ?? undefined, file?.name);
      this.error.set('');
      if (changingProject) this.explorerOpen.set(true);
      if (action.kind === 'import' && note) await this.library.notesChanged(note.projectId);
    } catch {
      const errors = {
        new: 'Could not create a new note.',
        open: 'Could not open the note.',
        temporary: 'Could not open the Markdown file.',
        import: 'Could not import the Markdown file.',
        'open-project': 'Could not open the project.',
        'create-project': 'Could not create the project.',
      };
      this.error.set(errors[action.kind]);
      if (!this.lifetime.destroyed) editor.setEditable(true);
    } finally {
      this.operation = 'idle';
      if (!this.lifetime.destroyed) this.editor()?.focus();
    }
    await this.offerFileRequest();
  }

  protected async resolveConflict(choice: 'copy' | 'reload' | 'cancel'): Promise<void> {
    const noteId = this.conflict()?.createdId ?? this.session.id();
    this.conflict.set(null);
    if (choice === 'copy') {
      await this.save((this.session.rename() ?? this.session.title()) + ' (copy)', true);
      return;
    }
    if (choice === 'reload' && noteId) {
      await this.applyEditorAction({ kind: 'open', noteId });
      await this.library.notesChanged();
    }
    await this.resolveSwitch('cancel');
  }

  protected async save(title?: string, copy = false, automatic = false): Promise<void> {
    const editor = this.editor();
    if (!editor || this.operation !== 'idle') return;
    if (this.editingTitle) this.originalTitle = this.session.titleInput();
    const renaming = this.session.id() && title !== undefined && !copy;
    if (!renaming) this.deferredSave.cancel();
    this.operation = 'saving';
    // While copying, attachment paths and ownership change together.
    if (copy) editor.setEditable(false);
    let saved = false;
    try {
      // Capture the document and edit version before yielding to the event loop.
      const creating = !this.session.id();
      const section = creating || copy ? this.section() : undefined;
      const before = editor.markdown;
      const canonical = await this.session.save(this.library.projectId(), before, title, copy);
      if (creating && this.session.dirty()) this.deferredSave.schedule();
      const { finishSave } = await import('./features/notes/save-note');
      const warning = await finishSave(
        this.session,
        editor,
        this.library,
        section,
        canonical,
        copy,
      );
      if (warning) this.warning.set(warning);
      saved = true;
      await this.library.notesChanged();
    } catch (error) {
      this.deferredSave.cancel();
      const message = error instanceof Error ? error.message : '';
      const createdId = /CREATION_CHANGED: ([a-f0-9-]{36})$/.exec(message)?.[1];
      if (createdId || message.includes('Note revision conflict')) {
        if (!this.lifetime.destroyed) this.conflict.set({ createdId });
        return;
      }
      this.error.set(
        'Could not save the note. Keep Feder open, check the connection and try again.',
      );
    } finally {
      this.operation = 'idle';
      if (copy && !this.lifetime.destroyed) editor.setEditable(true);
      if (!automatic && !renaming && !this.lifetime.destroyed) this.editor()?.focus();
    }
    if (this.lifetime.destroyed) return;
    if (automatic) await this.offerFileRequest();
    else await this.resolveSwitch(saved ? 'saved' : 'cancel');
  }
}
