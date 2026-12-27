import { RvButton } from '@askath/raven';
import { translate } from '../../../../language';
import { Component, output, viewChild } from '@angular/core';
import { Dialog } from '../dialog';

@Component({
  selector: 'app-unsaved-dialog',
  imports: [Dialog, RvButton],
  templateUrl: './unsaved-dialog.html',
})
export class UnsavedDialog {
  protected readonly t = translate;
  private readonly dialog = viewChild.required(Dialog);
  readonly saved = output();
  readonly discarded = output();
  readonly canceled = output();

  get open(): boolean {
    return this.dialog().open;
  }

  show(): void {
    this.dialog().show();
  }

  protected choose(action: 'save' | 'discard' | 'cancel'): void {
    this.dialog().close();
    if (action === 'save') this.saved.emit();
    else if (action === 'discard') this.discarded.emit();
    else this.canceled.emit();
  }
}
