import { Component, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { ELECTRON_API } from '../../electron-api';
import { Dialog } from '../layout/dialog/dialog';

interface SelectionEdit {
  text: string;
  apply: (replacement: string) => boolean;
}

@Component({
  selector: 'app-ai-dialog',
  imports: [Dialog],
  templateUrl: './ai-dialog.html',
})
export class AiDialog {
  private readonly api = inject(ELECTRON_API);
  private readonly dialog = viewChild.required(Dialog);
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  readonly dismissed = output();
  protected readonly writing = signal(false);
  protected readonly waiting = signal(false);
  protected readonly result = signal('');
  protected readonly error = signal('');
  protected readonly presets = [
    { label: 'Proofread', prompt: 'Proofread', path: 'M3 9l4 4 8-9M3 16h12' },
    { label: 'Shorten', prompt: 'Make concise', path: 'M2 5h14M2 9h9M2 13h6' },
    {
      label: 'Bullets',
      prompt: 'Turn into bullets',
      path: 'M2 4h1m4 0h9M2 9h1m4 0h9M2 14h1m4 0h9',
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
    this.generation++;
    this.waiting.set(false);
    this.selection = undefined;
    this.dialog().close();
    this.dismissed.emit();
  }

  protected async submit(instruction: string) {
    const prompt = instruction.trim();
    if (!prompt || this.waiting() || (this.writing() && !this.selection)) return;
    this.field().nativeElement.value = prompt;
    const generation = this.generation;
    this.waiting.set(true);
    this.error.set('');
    this.result.set('');
    try {
      const response = await this.api?.runAI(
        this.selection
          ? { mode: 'write', prompt, text: this.selection.text }
          : { mode: 'ask', prompt, projectId: this.projectId },
      );
      if (generation !== this.generation) return;
      if (typeof response === 'string') this.result.set(response);
      else this.error.set(response?.error ?? 'AI requires the Feder desktop app.');
    } catch {
      if (generation === this.generation) this.error.set('Could not reach the AI provider.');
    } finally {
      if (generation === this.generation) this.waiting.set(false);
    }
  }

  protected apply() {
    if (this.selection?.apply(this.result())) this.close();
    else this.error.set('The document changed. Select the text again.');
  }
}
