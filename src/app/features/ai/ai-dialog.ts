import { RvButton } from '@askath/raven';
import { translate } from '../../language';
import { AISettings } from './ai-settings';
import {
  afterNextRender,
  Injector,
  Component,
  computed,
  ElementRef,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { ELECTRON_API } from '../../electron-api';
import { Dialog } from '../layout/dialog/dialog';

import type { ProjectExchange } from '../../notes.types';

interface SelectionEdit {
  text: string;
  apply: (replacement: string) => boolean;
}

@Component({
  selector: 'app-ai-dialog',
  imports: [RvButton, Dialog],
  templateUrl: './ai-dialog.html',
})
export class AiDialog {
  protected readonly t = translate;
  protected readonly ai = inject(AISettings);
  private readonly api = inject(ELECTRON_API);
  private readonly dialog = viewChild.required(Dialog);
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  private readonly injector = inject(Injector);
  private readonly transcript = viewChild<ElementRef<HTMLElement>>('transcript');
  protected readonly history = signal<ProjectExchange[]>([]);
  readonly dismissed = output();
  protected readonly writing = signal(false);
  protected readonly waiting = signal(false);
  protected readonly result = signal('');
  private readonly draft = signal<ProjectExchange | null>(null);
  protected readonly turns = computed(() => {
    const draft = this.draft();
    return draft ? [...this.history(), draft] : this.history();
  });
  protected readonly error = signal('');
  protected readonly presets = [
    { label: 'Proofread', prompt: 'Proofread', path: 'M3 9l4 4 8-9M3 16h12' },
    { label: 'Shorten', prompt: 'Make concise', path: 'M2 5h14M2 9h9M2 13h6' },
    {
      label: 'Bullets',
      prompt: 'Turn into bullets',
      path: 'M2 4h1m4 0h9M2 9h1m4 0h9M2 14h1m4 0h9',
    },
    {
      label: 'Checklist',
      prompt: 'Format as a Markdown task list with unchecked boxes',
      path: 'M2 4l1 1 2-3M8 4h8M2 13l1 1 2-3M8 13h8',
    },
    {
      label: 'Numbered',
      prompt: 'Format as a numbered Markdown list',
      path: 'M2 3l2-1v5M2 7h4M2 12q2-3 3 0l-3 4h4M9 5h7M9 14h7',
    },
    {
      label: 'Table',
      prompt: 'Organize into a Markdown table with column headers',
      path: 'M2 3h14v12H2zM2 7h14M2 11h14M8 7v8',
    },
    {
      label: 'Headings',
      prompt: 'Organize into sections with descriptive Markdown headings',
      path: 'M3 3v12M13 3v12M3 9h10',
    },
    {
      label: 'Summarize',
      prompt: 'Summarize the key points in a short paragraph',
      path: 'M2 3h14M2 7h14M2 11h14M2 15h7',
    },
    {
      label: 'Rewrite',
      prompt: 'Rewrite for clarity and flow, preserving the original tone',
      path: 'M3 12l9-9 3 3-9 9-4 1zM10 5l3 3',
    },
  ];
  private projectId = '';
  private selection?: SelectionEdit;
  private generation = 0;

  get open() {
    return this.dialog().open;
  }

  showQuestion(projectId: string) {
    this.projectId = projectId;
    this.show(false);
  }

  showWriting(selection?: SelectionEdit) {
    this.selection = selection;
    this.show(true);
    if (!selection) this.error.set('Select a single passage in the editor first.');
  }

  private show(writing: boolean) {
    this.writing.set(writing);
    this.error.set('');
    this.result.set('');
    this.dialog().show();
    const input = this.field().nativeElement;
    input.value = '';
    input.focus();
  }

  protected close() {
    if (this.waiting()) this.api?.cancelAI?.();
    this.generation++;
    this.waiting.set(false);
    this.selection = undefined;
    this.history.set([]);
    this.draft.set(null);
    this.result.set('');
    this.field().nativeElement.value = '';
    this.dialog().close();
    this.dismissed.emit();
  }

  protected async submit(instruction: string) {
    const prompt = instruction.trim();
    if (!prompt || this.waiting() || (this.writing() && !this.selection)) return;
    this.field().nativeElement.value = prompt;
    const generation = ++this.generation;
    this.waiting.set(true);
    this.error.set('');
    this.result.set('');
    const preview = (text: string) => {
      if (generation !== this.generation || !this.waiting()) return;
      if (this.writing()) {
        this.result.set(text);
        return;
      }
      const transcript = this.transcript()?.nativeElement;
      const follow =
        !this.draft() ||
        !transcript ||
        transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 32;
      this.draft.set({ question: prompt, answer: text });
      if (follow) this.followAnswer(generation);
    };
    try {
      const response = await this.api?.runAI(
        this.selection
          ? { mode: 'write', prompt, text: this.selection.text }
          : { mode: 'ask', prompt, projectId: this.projectId, history: this.history().slice(-6) },
        preview,
      );
      if (generation !== this.generation) return;
      if (typeof response !== 'string') {
        this.error.set(response?.error ?? 'AI requires the Feder desktop app.');
      } else if (this.writing()) {
        this.result.set(response);
      } else {
        const streaming = !!this.draft();
        this.history.update((turns) => [...turns, { question: prompt, answer: response }]);
        const field = this.field().nativeElement;
        field.value = '';
        field.focus();
        if (!streaming) this.followAnswer(generation);
      }
    } catch {
      if (generation === this.generation) this.error.set('Could not reach the AI provider.');
    } finally {
      if (generation === this.generation) {
        this.draft.set(null);
        if (this.error()) this.result.set('');
        this.waiting.set(false);
      }
    }
  }

  private followAnswer(generation: number) {
    afterNextRender(
      () => {
        const element = this.transcript()?.nativeElement;
        if (generation === this.generation && element) element.scrollTop = element.scrollHeight;
      },
      { injector: this.injector },
    );
  }

  protected apply() {
    if (this.waiting() || !this.result()) return;
    if (this.selection?.apply(this.result())) this.close();
    else this.error.set('The document changed. Select the text again.');
  }
}
