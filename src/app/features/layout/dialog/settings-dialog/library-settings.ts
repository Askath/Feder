import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RvTextField } from '@askath/raven';
import { ELECTRON_API } from '../../../../electron-api';
import { translate } from '../../../../language';
import type { LibraryChoice, LibraryConnectionInfo } from '../../../../notes.types';
import { NoteSession } from '../../../notes/note-session';

@Component({
  selector: 'app-library-settings',
  imports: [RvTextField],
  templateUrl: './library-settings.html',
})
export class LibrarySettings {
  readonly disabled = input(false);
  readonly changed = output<LibraryChoice | undefined>();
  protected readonly t = translate;
  protected readonly session = inject(NoteSession);
  protected readonly info = signal<LibraryConnectionInfo | undefined>(undefined);
  protected readonly failed = signal(false);
  protected readonly url = signal('');
  protected readonly token = signal('');
  protected readonly reusable = computed(
    () => !!this.info()?.hasToken && this.url().trim() === this.info()?.url,
  );
  private readonly api = inject(ELECTRON_API);

  constructor() {
    void this.load();
  }
  private async load() {
    try {
      const info = await this.api?.getLibraryConnection?.();
      if (!info) throw Error('Unavailable');
      this.info.set(info);
      this.url.set(info.url);
    } catch {
      this.failed.set(true);
    }
  }
  protected update(url: string, token: string) {
    const info = this.info();
    if (!info) return;
    this.url.set(url);
    this.token.set(token);
    this.changed.emit(
      url.trim() === info.url && !token.trim()
        ? undefined
        : { remote: true, url: url.trim(), token: token.trim() },
    );
  }
}
