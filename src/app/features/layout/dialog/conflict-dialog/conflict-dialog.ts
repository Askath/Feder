import { RvButton } from '@askath/raven';
import { translate } from '../../../../language';
import { effect, input, Component, output, viewChild } from '@angular/core';
import { Dialog } from '../dialog';

type Choice = 'copy' | 'reload' | 'cancel';

@Component({
  selector: 'app-conflict-dialog',
  imports: [RvButton, Dialog],
  templateUrl: './conflict-dialog.html',
})
export class ConflictDialog {
  protected readonly t = translate;
  private readonly dialog = viewChild.required(Dialog);
  readonly resolved = output<Choice>();

  readonly request = input.required<object>();
  // A second save can arrive before Angular removes the canceled dialog.
  private readonly showRequest = effect(() => {
    this.request();
    this.dialog().show();
  });

  protected choose(choice: Choice): void {
    this.dialog().close();
    this.resolved.emit(choice);
  }
}
