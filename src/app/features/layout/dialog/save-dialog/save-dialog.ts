import { RvButton, RvTextField } from '@askath/raven';
import { translate } from '../../../../language';
import { Component, ElementRef, output, viewChild } from '@angular/core';
import { Dialog } from '../dialog';

@Component({
  selector: 'app-save-dialog',
  imports: [RvButton, RvTextField, Dialog],
  templateUrl: './save-dialog.html',
})
export class SaveDialog {
  protected readonly t = translate;
  private readonly dialog = viewChild.required(Dialog);
  private readonly titleInput = viewChild.required<ElementRef<HTMLInputElement>>('title');
  readonly submitted = output<string>();
  readonly canceled = output();

  get open(): boolean {
    return this.dialog().open;
  }

  show(): void {
    const input = this.titleInput().nativeElement;
    input.value = '';
    this.dialog().show();
    input.focus();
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
