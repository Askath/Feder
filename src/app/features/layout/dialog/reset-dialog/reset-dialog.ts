import {
  Component,
  ElementRef,
  inject,
  output,
  signal,
  viewChild,
  ChangeDetectorRef,
} from '@angular/core';
import { RvButton, RvTextField } from '@askath/raven';
import { ELECTRON_API } from '../../../../electron-api';
import { translate } from '../../../../language';
import { Dialog } from '../dialog';

@Component({
  selector: 'app-reset-dialog',
  imports: [Dialog, RvButton, RvTextField],
  templateUrl: './reset-dialog.html',
})
export class ResetDialog {
  private readonly cancelButton = viewChild.required<unknown, ElementRef<HTMLButtonElement>>(
    'cancelButton',
    { read: ElementRef },
  );
  private readonly api = inject(ELECTRON_API);
  private readonly dialog = viewChild.required(Dialog);
  private readonly change = inject(ChangeDetectorRef);
  readonly completed = output();
  protected readonly t = translate;
  protected readonly preview = signal<{ projects: number; notes: number; origin: string } | null>(
    null,
  );
  protected readonly error = signal('');
  protected readonly phrase = signal('');
  protected readonly working = signal(false);
  get open() {
    return this.dialog().open || this.working();
  }
  async show() {
    if (this.open) return;
    this.working.set(true);
    this.clear();
    const result = await this.api?.previewReset?.().catch(() => 'unavailable' as const);
    if (result && typeof result === 'object') this.preview.set(result);
    else
      this.error.set(
        result === 'denied'
          ? 'Only the library owner can reset this library.'
          : result === 'pending'
            ? 'Resolve pending saves before resetting the library.'
            : 'Reset unavailable. Check your connection and server version.',
      );
    this.working.set(false);
    this.change.detectChanges();
    this.dialog().show();
    this.cancelButton().nativeElement.focus();
  }
  protected clear() {
    this.preview.set(null);
    this.error.set('');
    this.phrase.set('');
  }
  protected cancel() {
    this.dialog().close();
    this.clear();
  }
  protected async confirm() {
    if (this.working() || !this.preview() || this.phrase() !== 'DELETE LIBRARY') return;
    this.working.set(true);
    try {
      if (await this.api?.resetLibrary?.(this.phrase())) {
        this.completed.emit();
        return;
      }
      this.error.set('Reset canceled. Check pending saves and review the current library again.');
    } catch {
      this.error.set(
        'Reset outcome unknown. Reconnect and verify the library before trying again.',
      );
    } finally {
      this.preview.set(null);
      this.working.set(false);
    }
  }
}
