import { RvButton, RvSelect, RvTextField, RvCheckbox } from '@askath/raven';
import { LibrarySettings } from './library-settings';
import type { LibraryChoice } from '../../../../notes.types';
import { NoteSession } from '../../../notes/note-session';
import { translate, applyLanguage, interfaceLanguage } from '../../../../language';
import { AISettings } from '../../../ai/ai-settings';
import { cssExample, compileStyles, fetchGitHubCSS, UserStyles } from '../../user-styles';
import { ELECTRON_API } from '../../../../electron-api';
import { themes } from '../../../../themes/themes';
import { Component, inject, computed, ElementRef, output, signal, viewChild } from '@angular/core';
import type { EditorPreferences } from '../../../../notes.types';
import { Dialog } from '../dialog';
import {
  defaultEditorPreferences,
  fontName,
  EditorSettings,
} from '../../../editor/editor-preferences';

type SettingsPage = 'font' | 'theme' | 'css' | 'library' | 'keys' | 'ai';

@Component({
  selector: 'app-settings-dialog',
  imports: [RvButton, RvSelect, RvTextField, RvCheckbox, Dialog, LibrarySettings],
  templateUrl: './settings-dialog.html',
})
export class SettingsDialog {
  protected readonly choice = signal<LibraryChoice | undefined>(undefined);
  protected readonly switching = signal(false);
  protected readonly t = translate;
  protected readonly uiLanguage = signal(interfaceLanguage());
  protected chooseLanguage(value: string) {
    if (value === 'system' || value === 'de' || value === 'en') this.uiLanguage.set(value);
  }
  readonly saved = output<EditorPreferences>();
  readonly dismissed = output();

  private readonly dialog = viewChild.required(Dialog);
  private readonly fontPage = viewChild.required<ElementRef<HTMLButtonElement>>('fontPage');
  protected readonly themes = themes;
  protected readonly fonts = signal<string[]>([]);
  protected readonly fontError = signal(false);
  protected readonly page = signal<SettingsPage>('font');
  protected readonly styles = inject(UserStyles);
  private readonly api = inject(ELECTRON_API);
  protected readonly draft = signal('');
  protected readonly enabled = signal(false);
  protected readonly example = cssExample;
  protected readonly modifier = this.api?.isMac ? '⌘' : 'Ctrl';
  protected readonly formatModifier = this.api?.isMac ? '⌘' : 'Alt';
  protected readonly shortcuts = [
    ['O', 'Open note'],
    ['K', 'Commands'],
    ['T', 'Add template'],
    ['E', 'Toggle editor and preview'],
    ['Shift F', 'Open formatting popup'],
    ['Shift A', 'Ask this project'],
    ['Shift J', 'Writing tools'],
    ['N', 'New note'],
    ['S', 'Save'],
    [',', 'Settings'],
    ['P', 'Side-by-side view'],
  ];
  protected readonly importing = signal<AbortController | null>(null);

  protected async loadURL(value: string): Promise<void> {
    if (this.importing() || this.saving()) return;
    const controller = new AbortController();
    this.importing.set(controller);
    this.error.set('');
    try {
      const css = await fetchGitHubCSS(value, controller.signal);
      if (controller.signal.aborted) return;
      compileStyles(css);
      this.draft.set(css);
      this.enabled.set(true);
    } catch (error) {
      if (!controller.signal.aborted) {
        this.error.set(
          error instanceof Error && error.name === 'Error'
            ? error.message
            : 'Could not load the stylesheet. Check the URL and your connection.',
        );
      }
    } finally {
      if (!controller.signal.aborted) this.importing.set(null);
    }
  }

  protected async loadCSS(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    this.error.set('');
    try {
      if (file.size > 100000) throw new Error();
      this.draft.set(await file.text());
      this.enabled.set(true);
    } catch {
      this.error.set('Select a readable CSS file up to 100 KB.');
    }
    input.value = '';
  }
  protected async exportCSS(): Promise<void> {
    try {
      await this.api?.exportUserCSS?.(this.draft());
    } catch {
      this.error.set('Could not export. Choose a writable .css file.');
    }
  }
  protected disable(): void {
    this.styles.disable();
    this.enabled.set(false);
  }

  protected readonly fontFamily = signal('');
  protected readonly fontSize = signal(String(defaultEditorPreferences.fontSize));
  protected readonly vim = signal(false);
  protected readonly theme = signal('dark');
  private readonly settings = inject(EditorSettings);
  protected readonly session = inject(NoteSession);
  private readonly working = signal(false);
  protected async maintainLibrary(action: 'export' | 'restore' | 'remove'): Promise<void> {
    if (this.saving() || this.importing() || this.session.dirty() || !this.api?.maintainLibrary)
      return;
    this.working.set(true);
    this.error.set('');
    try {
      await this.api.maintainLibrary(action);
    } catch {
      this.error.set(
        'Library operation failed. Check folder permissions, available space and backup contents.',
      );
    } finally {
      this.working.set(false);
    }
  }

  protected readonly savingAI = signal(false);
  protected readonly saving = computed(
    () => this.settings.saving() || this.savingAI() || this.working() || this.switching(),
  );
  protected readonly provider = signal('off');
  protected readonly ai = inject(AISettings);
  protected readonly savedProvider = computed(() => this.ai.current().provider);
  protected readonly key = signal('');
  protected readonly aiEnabled = signal(false);
  protected readonly engine = signal('off');
  protected readonly language = signal('auto');
  protected readonly scope = signal('note');
  protected readonly loadingAI = signal(false);
  protected readonly isMac = this.api?.isMac ?? false;
  private loadedAI = false;

  protected readonly usesKey = computed(() => ['openai', 'openrouter'].includes(this.provider()));
  protected readonly hasKey = computed(
    () => this.provider() === (this.ai.current().keyProvider ?? this.savedProvider()),
  );

  protected chooseProvider(value: string) {
    this.provider.set(value);
    this.key.set('');
    if (this.engine() === 'api' && !this.usesKey())
      this.engine.set(value === 'apple' ? 'apple' : 'off');
  }

  protected toggleAI(enabled: boolean) {
    this.aiEnabled.set(enabled);
    if (!enabled) {
      const saved = this.ai.current();
      this.provider.set(saved.provider);
      this.engine.set(saved.engine);
      this.scope.set(saved.scope);
      this.language.set(saved.language ?? 'auto');
      this.key.set('');
      this.error.set('');
    }
  }

  protected selectPage(page: SettingsPage): void {
    // Leaving Library destroys the fields, including on CSS or AI validation errors.
    // Never submit credentials that are no longer visible to the user.
    if (page !== 'library') this.choice.set(undefined);
    this.page.set(page);
  }

  protected async showAI() {
    this.selectPage('ai');
    if (this.loadedAI || this.loadingAI()) return;
    this.loadingAI.set(true);
    const ready = await this.ai.ready;
    this.loadingAI.set(false);
    if (!ready) {
      this.error.set('Could not load AI settings.');
      return;
    }
    this.loadedAI = true;
    const saved = this.ai.current();
    this.provider.set(saved.provider);
    this.aiEnabled.set(saved.enabled);
    this.engine.set(saved.engine);
    this.scope.set(saved.scope);
    this.language.set(saved.language ?? 'auto');
  }
  protected readonly error = signal('');
  protected readonly validSize = computed(() => {
    const size = Number(this.fontSize());
    return Number.isInteger(size) && size >= 10 && size <= 32;
  });

  get open(): boolean {
    return this.dialog().open;
  }

  show(preferences: EditorPreferences): void {
    this.draft.set(this.styles.text());
    this.enabled.set(this.styles.enabled());
    this.uiLanguage.set(interfaceLanguage());
    this.selectPage('font');
    this.loadedAI = false;
    this.key.set('');
    this.provider.set(this.savedProvider());
    this.vim.set(preferences.vim ?? false);
    this.theme.set(preferences.theme ?? 'dark');
    this.fontFamily.set(fontName(preferences.fontFamily));
    void this.loadFonts();
    this.fontSize.set(String(preferences.fontSize));
    this.error.set('');
    this.dialog().show();
    this.fontPage().nativeElement.focus();
  }

  private async loadFonts(): Promise<void> {
    this.fontError.set(false);
    try {
      const browser = window as Window & {
        queryLocalFonts?: () => Promise<{ family: string }[]>;
      };
      const faces = await browser.queryLocalFonts?.();
      const names = new Set(faces?.map(({ family }) => family));
      this.fonts.set([...names].sort((a, b) => a.localeCompare(b)));
      this.fontError.set(!names.size);
    } catch {
      this.fontError.set(true);
    }
  }

  protected cancel(): void {
    this.selectPage('font');
    this.key.set('');
    this.importing()?.abort();
    this.importing.set(null);
    this.dialog().close();
    this.dismissed.emit();
  }

  protected async save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (this.saving() || this.importing() || !this.validSize()) return;
    const choice = this.page() === 'library' ? this.choice() : undefined;
    if (choice && this.session.dirty()) {
      this.error.set('Save changes before managing the library.');
      return;
    }
    this.switching.set(!!choice);
    const preferences: EditorPreferences = {
      fontFamily: this.fontFamily() ? `local:${this.fontFamily()}` : 'default',
      fontSize: Number(this.fontSize()),
      theme: this.theme(),
      ...(this.vim() ? { vim: true } : {}),
    };
    this.error.set('');
    try {
      if (this.enabled()) {
        try {
          compileStyles(this.draft());
        } catch (error) {
          this.selectPage('css');
          this.error.set(error instanceof Error ? error.message : 'Invalid CSS.');
          return;
        }
      }
      const saved = this.ai.current();
      if (
        this.loadedAI &&
        (this.provider() !== saved.provider ||
          this.key().trim() ||
          this.engine() !== saved.engine ||
          this.scope() !== saved.scope ||
          this.language() !== (saved.language ?? 'auto') ||
          this.aiEnabled() !== saved.enabled)
      ) {
        if (this.engine() === 'api' && !this.usesKey()) {
          this.selectPage('ai');
          this.error.set('Select an API provider for inline completion.');
          return;
        }
        if (this.usesKey() && !this.hasKey() && !this.key().trim()) {
          this.selectPage('ai');
          this.error.set('Enter an API key for this provider.');
          return;
        }
        this.savingAI.set(true);
        try {
          await this.ai.save(
            {
              ...saved,
              provider: this.provider(),
              enabled: this.aiEnabled(),
              engine: this.engine(),
              scope: this.scope(),
              language: this.language(),
            },
            this.key().trim(),
          );
          this.key.set('');
        } catch {
          this.selectPage('ai');
          this.error.set('Could not save AI settings. Check your system keyring.');
          return;
        } finally {
          this.savingAI.set(false);
        }
      }
      const current = this.settings.current();
      if (
        !choice ||
        fontName(current.fontFamily) !== this.fontFamily() ||
        current.fontSize !== preferences.fontSize ||
        (current.theme ?? 'dark') !== preferences.theme ||
        !!current.vim !== !!preferences.vim
      )
        await this.settings.save(preferences);
      await applyLanguage(this.uiLanguage());
      if (this.draft() !== this.styles.text() || this.enabled() !== this.styles.enabled())
        this.styles.save(this.draft(), this.enabled());
      if (choice) {
        try {
          if (!this.api?.switchLibrary) throw Error('Unavailable');
          await this.api.switchLibrary(choice);
        } catch {
          this.error.set(
            choice.remote
              ? 'Could not connect. Check the Feder server URL and access token.'
              : 'Could not open the local library.',
          );
        }
        return;
      }
      this.dialog().close();
      this.saved.emit(preferences);
    } catch {
      this.error.set('Could not save settings. Try again.');
    } finally {
      this.switching.set(false);
    }
  }
}
