import { RvButton, RvTextField } from '@askath/raven';
import { translate } from '../../../../language';
import {
  CdkVirtualScrollViewport,
  CdkFixedSizeVirtualScroll,
  CdkVirtualForOf,
} from '@angular/cdk/scrolling';
import { NOTE_LIBRARY } from '../../../../electron-api';
import { parseTagQuery } from '../../../tags/tag-query';
import { folderPaths, groupFolders } from '../../../projects/explorer-tree';
import {
  effect,
  Component,
  computed,
  inject,
  DestroyRef,
  linkedSignal,
  viewChildren,
  ElementRef,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { Explorer, BodyMatch, TemplateSummary, NoteLibrary } from '../../../../notes.types';
import { Dialog } from '../dialog';
import { rankNotes } from '../../../notes/note-search';

@Component({
  selector: 'app-open-note-dialog',
  imports: [
    RvButton,
    RvTextField,
    Dialog,
    CdkVirtualScrollViewport,
    CdkFixedSizeVirtualScroll,
    CdkVirtualForOf,
  ],
  templateUrl: './open-note-dialog.html',
})
export class OpenNoteDialog {
  protected readonly t = translate;
  readonly commandSelected = output<string>();
  readonly hasNote = input(false);
  readonly templateSelected = output<{ id: string; body: string; templateType?: string }>();
  protected readonly templates = signal<TemplateSummary[] | null>(null);
  protected readonly commanding = computed(
    () => !this.templates() && this.query().trimStart().startsWith('>'),
  );
  private readonly commands = [
    ['new', 'Create note', 'Ctrl / ⌘ N'],
    ['save', 'Save note', 'Ctrl / ⌘ S'],
    ['move', 'Move note to folder', ''],
    ['pin', 'Toggle pinned note', ''],
    ['image', 'Place Image', ''],
    ['template', 'Add template', 'Ctrl / ⌘ T'],
    ['favorite', 'Toggle favorite', ''],
    ['split', 'Side-by-side view', ''],
    ['preview', 'Preview only', ''],
    ['editor', 'Editor only', ''],
    ['sidebar', 'Toggle sidebar', ''],
    ['explorer', 'Toggle note list', ''],
    ['folder', 'New folder', ''],
    ['open', 'Open project', ''],
    ['project', 'New project', ''],
    ['theme', 'Switch theme', ''],
    ['settings', 'Open settings', 'Ctrl / ⌘ ,'],
  ].map(([id, title, shortcut]) => ({ id, title, shortcut, notebookId: '' }));

  readonly projectId = input<string>();
  readonly explorer = input.required<Explorer>();
  private readonly library = inject(NOTE_LIBRARY);
  private readonly viewport = viewChild(CdkVirtualScrollViewport);
  private readonly options = viewChildren<ElementRef<HTMLElement>>('option');
  protected readonly activeId = computed(() => {
    const id = 'open-note-option-' + this.activeIndex().toString();
    return this.options().some((option) => option.nativeElement.id === id) ? id : null;
  });
  protected readonly rowHeight = 56;
  protected readonly trackNote = (_: number, note: { id: string }) => note.id;
  readonly selected = output<string>();
  readonly canceled = output();
  private readonly dialog = viewChild.required(Dialog);
  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');
  protected readonly query = signal('');
  private readonly requestedIndex = signal(0);
  protected readonly activeIndex = computed(() =>
    Math.min(this.requestedIndex(), this.results().length - 1),
  );
  private timer?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private readingTemplate = false;
  private readonly hits = linkedSignal<BodyMatch[]>(() => {
    this.projectId();
    return [];
  });
  protected readonly pending = signal(false);
  protected readonly failed = signal(false);

  constructor() {
    effect(() => {
      const viewport = this.viewport();
      const top = this.activeIndex() * this.rowHeight;
      if (!viewport?.getViewportSize()) return;
      const offset = viewport.measureScrollOffset();
      if (top < offset) viewport.scrollToOffset(top);
      else if (top + this.rowHeight > offset + viewport.getViewportSize())
        viewport.scrollToOffset(top + this.rowHeight - viewport.getViewportSize());
    });
    effect(() => {
      this.explorer();
      untracked(() => {
        if (!this.open) return;
        if (this.templates()) {
          if (!this.readingTemplate) void this.refreshTemplates();
        } else {
          this.searchBodies(this.query(), false);
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.stopSearch();
    });
  }

  private stopSearch(): void {
    clearTimeout(this.timer);
    this.generation++;
    this.readingTemplate = false;
    this.pending.set(false);
  }

  protected readonly notes = computed(() =>
    this.explorer().notes.filter((note) => note.projectId === this.projectId()),
  );

  protected readonly paths = computed(() => folderPaths(groupFolders(this.explorer().folders)));

  protected readonly results = computed<
    { id: string; title: string; notebookId?: string; shortcut?: string; project?: string }[]
  >(() => {
    const templates = this.templates();
    if (templates) {
      const query = this.query().trim().toLowerCase();
      return templates.filter(({ title, project }) =>
        (title + ' ' + project).toLowerCase().includes(query),
      );
    }
    if (!this.commanding()) return rankNotes(this.notes(), this.hits(), this.query());
    const words = this.query().trimStart().slice(1).trim().toLowerCase().split(/\s+/);
    return this.commands
      .map((c) => ({ ...c, title: translate(c.title) }))
      .filter(
        (c) =>
          (this.hasNote() || !['move', 'favorite', 'pin'].includes(c.id)) &&
          words.every((w) => c.title.toLowerCase().includes(w)),
      );
  });

  get open(): boolean {
    return this.dialog().open;
  }

  async showTemplates(): Promise<void> {
    this.stopSearch();
    this.templates.set([]);
    this.show();
    await this.refreshTemplates();
  }

  private async refreshTemplates(): Promise<void> {
    this.stopSearch();
    await this.loadTemplateData(
      (library) => library.listTemplates(),
      (templates) => {
        this.templates.set(templates);
      },
    );
  }

  private async loadTemplateData<T>(
    load: (library: NoteLibrary) => Promise<T>,
    apply: (data: T) => void,
  ): Promise<void> {
    const generation = this.generation;
    this.failed.set(false);
    this.pending.set(true);
    try {
      if (!this.library) throw new Error('Library unavailable');
      const data = await load(this.library);
      if (generation === this.generation) apply(data);
    } catch {
      if (generation === this.generation) this.failed.set(true);
    } finally {
      if (generation === this.generation) this.pending.set(false);
    }
  }

  show(initial = ''): void {
    this.updateQuery(initial);
    this.dialog().show();
    this.viewport()?.checkViewportSize();
    this.search().nativeElement.focus();
  }

  protected updateQuery(query: string): void {
    if (this.viewport()?.measureScrollOffset()) this.viewport()?.scrollToIndex(0);
    this.query.set(query);
    this.requestedIndex.set(0);
    if (this.templates()) return;
    this.searchBodies(query);
  }

  private searchBodies(query: string, clear = true): void {
    this.stopSearch();
    this.failed.set(false);
    if (clear) this.hits.set([]);
    const projectId = this.projectId();
    if (this.commanding()) return;
    const text = parseTagQuery(query).text;
    if (!projectId || !text || !this.library) return;
    const generation = this.generation;
    this.pending.set(true);
    const current = () => generation === this.generation && projectId === this.projectId();
    this.timer = setTimeout(() => {
      this.library
        ?.searchNoteBodies({ projectId, query: text })
        .then(
          (hits) => {
            if (current()) this.hits.set(hits);
          },
          () => {
            if (current()) {
              this.hits.set([]);
              this.failed.set(true);
            }
          },
        )
        .finally(() => {
          if (generation === this.generation) this.pending.set(false);
        });
    }, 75);
  }

  protected async choose(id: string): Promise<void> {
    if (this.templates()) {
      if (this.pending()) return;
      const templateType = this.templates()?.find((note) => note.id === id)?.templateType;
      this.readingTemplate = true;
      const generation = this.generation;
      await this.loadTemplateData(
        (library) => library.readTemplate(id),
        (body) => {
          this.dialog().close();
          this.templates.set(null);
          this.templateSelected.emit({ id, body, templateType });
        },
      );
      if (generation === this.generation) this.readingTemplate = false;
      return;
    }
    this.stopSearch();
    this.dialog().close();
    if (this.commanding()) this.commandSelected.emit(id);
    else this.selected.emit(id);
  }

  protected cancel(): void {
    this.stopSearch();
    this.dialog().close();
    this.templates.set(null);
    this.canceled.emit();
  }

  protected handleKey(event: KeyboardEvent): void {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    const results = this.results();
    if (!results.length && !this.pending()) return;
    const index = this.activeIndex();

    if (event.key === 'Enter' && results[index]) {
      event.preventDefault();
      void this.choose(results[index].id);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const current = results.length ? index : this.requestedIndex();
      const next = Math.max(0, current + direction);
      this.requestedIndex.set(results.length ? Math.min(results.length - 1, next) : next);
    }
  }
}
