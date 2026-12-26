import { Component, ElementRef, output, signal, viewChild } from '@angular/core';
import { Dialog } from '../dialog';

@Component({
  selector: 'app-save-dialog',
  imports: [Dialog],
  templateUrl: './save-dialog.html',
})
export class SaveDialog {
  private readonly dialog = viewChild.required(Dialog);
  protected readonly renaming = signal(false);
  private readonly titleInput = viewChild.required<ElementRef<HTMLInputElement>>('title');
  readonly submitted = output<string>();
  readonly canceled = output();

  get open(): boolean {
    return this.dialog().open;
  }

  show(title?: string): void {
    this.renaming.set(title !== undefined);
    const input = this.titleInput().nativeElement;
    input.value = title ?? '';
    this.dialog().show();
    input.focus();
    input.select();
  }

  protected submit(event: Event, title: string): void {
    event.preventDefault();
    if (!title.trim()) return;
    this.dialog().close();
    this.submitted.emit(title.trim());
  }

  protected cancel(): void {
    this.dialog().close();
    this.canceled.emit();
  }
}
