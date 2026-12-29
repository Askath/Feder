import { translate } from '../../language';
import { computed, inject, linkedSignal, Service, signal } from '@angular/core';
import { NOTE_LIBRARY } from '../../electron-api';
import type { NoteSummary, ProjectAction } from '../../notes.types';

export type EditorAction =
  | { kind: 'reset' }
  | { kind: 'new' }
  | { kind: 'temporary' }
  | { kind: 'open'; noteId: string; projectId?: string; fromLink?: boolean }
  | { kind: 'import'; projectId: string }
  | ProjectAction;

export type SwitchEvent = 'request' | 'discard' | 'cancel' | 'saved';
type SwitchDecision =
  { kind: 'prompt' | 'apply'; action: EditorAction } | { kind: 'stay' | 'cancel-import' };

export function decideSwitch(
  action: EditorAction | undefined,
  dirty: boolean,
  event: SwitchEvent,
): SwitchDecision {
  if (!action) return { kind: 'stay' };
  if (event === 'request' && dirty) return { kind: 'prompt', action };
  if (event === 'cancel' || (event === 'saved' && dirty))
    return {
      kind: action.kind === 'import' || action.kind === 'temporary' ? 'cancel-import' : 'stay',
    };
  return { kind: 'apply', action };
}

@Service()
export class NoteSession {
  private readonly api = inject(NOTE_LIBRARY);
  private readonly active = signal<NoteSummary | undefined>(undefined);
  private editVersion = 0;
  private readonly modified = signal(false);
  readonly temporary = signal('');
  readonly draftTitle = signal('');
  private readonly pendingTitle = linkedSignal({
    source: this.active,
    computation: (): string | undefined => undefined,
  });
  readonly documentVersion = signal(0);
  readonly titleInput = computed(
    () => this.pendingTitle() ?? this.active()?.title ?? (this.temporary() || this.draftTitle()),
  );
  readonly rename = computed(() => {
    const value = this.pendingTitle()?.trim();
    return value && value !== this.active()?.title ? value : undefined;
  });
  readonly dirty = computed(() => this.modified() || !!this.draftTitle().trim() || !!this.rename());
  readonly current = this.active.asReadonly();
  readonly projectId = computed(() => this.active()?.projectId);
  readonly id = computed(() => this.active()?.id);
  readonly tags = computed(() => this.active()?.tags ?? []);
  readonly title = computed(
    () =>
      this.active()?.title ??
      (this.temporary() || this.draftTitle().trim() || translate('Untitled')),
  );

  editTitle(value: string): void {
    if (this.active()) this.pendingTitle.set(value);
    else if (!this.temporary()) this.draftTitle.set(value);
  }

  edit(): void {
    this.editVersion++;
    this.modified.set(true);
  }

  load(note: NoteSummary | undefined, filename = ''): void {
    this.documentVersion.update((value) => value + 1);
    this.temporary.set(filename);
    this.active.set(note);
    this.draftTitle.set('');
    this.editVersion = 0;
    this.modified.set(false);
  }

  async save(
    projectId: string | undefined,
    markdown: string,
    title?: string,
    copy = false,
  ): Promise<string | undefined> {
    if (!this.api || !projectId) throw new Error('Project not found');
    const version = this.editVersion;
    const pending = this.rename();
    if (!copy && title === undefined && pending) {
      // Renames and body updates use separate revision-checked requests.
      const saveBody = this.modified();
      await this.save(projectId, markdown, pending);
      if (!saveBody) return;
    }
    const note = this.active();
    const rename = note && title !== undefined && !copy;
    const result =
      copy && note
        ? await this.api.copyNote(note.projectId, note.id, title ?? note.title, markdown)
        : await this.api.saveNote(
            note
              ? {
                  projectId: note.projectId,
                  noteId: note.id,
                  expectedRevision: note.revision,
                  ...(rename ? { title } : { markdown }),
                }
              : { projectId, markdown, title: title ?? '' },
          );
    this.temporary.set('');
    this.active.set(result);
    this.draftTitle.set('');
    if (!rename) this.modified.set(this.editVersion !== version);
    if (!rename && !this.dirty() && result.markdown !== markdown) return result.markdown;
    return undefined;
  }
}
