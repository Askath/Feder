import { parseFederLink } from '../notes/feder-link';
import { locale, translate } from '../../language';
import { NoteSession } from '../notes/note-session';
import { NOTE_LIBRARY } from '../../electron-api';
import { PreviewZoom } from './preview-zoom';
import { renderMarkdown, type Addition } from './render-markdown';
import { Component, effect, inject, input, output, signal } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';

@Component({
  selector: 'app-preview',
  host: {
    class: 'block min-h-0 min-w-0 flex-1 overflow-auto',
    role: 'region',
    '[attr.aria-label]': "t('Markdown preview')",
    '(click)': 'followLink($event)',
    '(wheel)': 'onWheel($event)',
    '(keydown)': 'onKeydown($event)',
  },
  templateUrl: './preview.html',
  styleUrl: './preview.css',
})
export class Preview {
  readonly noteRequested = output<{ projectId: string; noteId: string }>();

  protected followLink(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;
    const href = event.target.closest('a')?.getAttribute('href');
    const match = href && parseFederLink(href);
    if (!match) return;
    event.preventDefault();
    this.noteRequested.emit(match);
  }

  protected readonly t = translate;
  private readonly sanitizer = inject(DomSanitizer);
  readonly zoom = inject(PreviewZoom);

  protected onWheel(event: WheelEvent): void {
    if (!event.metaKey || !event.deltaY) return;
    event.preventDefault();
    this.zoom.step(event.deltaY < 0 ? 1 : -1);
  }

  protected onKeydown(event: KeyboardEvent): void {
    // Keep native keyboard behavior inside links, code blocks and other controls.
    const pane = event.currentTarget;
    if (
      !(pane instanceof HTMLElement) ||
      event.target !== pane ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.key !== 'Home' && event.key !== 'End')
    )
      return;

    // Scrolling via the native smooth-scroll action can race with the linked editor.
    event.preventDefault();
    pane.scrollTop = event.key === 'Home' ? 0 : Math.max(0, pane.scrollHeight - pane.clientHeight);
  }

  readonly render = renderMarkdown;
  readonly markdown = input('');
  readonly additions = input<readonly Addition[]>([]);
  readonly theme = input('dark');
  protected readonly failed = signal(false);
  readonly html = signal<SafeHtml | null>(null);

  constructor() {
    const session = inject(NoteSession);
    const library = inject(NOTE_LIBRARY);
    const images = new Map<string, Promise<string | null>>();
    effect((onCleanup) => {
      session.id();
      session.documentVersion();
      this.html.set(null);
      onCleanup(() => {
        for (const url of images.values()) {
          void url.then((value) => {
            if (value) URL.revokeObjectURL(value);
          });
        }
        images.clear();
      });
    });
    effect((onCleanup) => {
      session.documentVersion();
      this.failed.set(false);
      locale(); // Rebuild generated labels even when the source has not changed.
      const md = this.markdown();
      const theme = this.theme();
      let cancelled = false;

      onCleanup(() => {
        cancelled = true;
      });

      if (!md) {
        this.html.set(null);
        return;
      }

      const projectId = session.projectId();
      const noteId = session.id();
      const resolveImage = async (id: string) => {
        if (cancelled || !projectId || !noteId || !library) return null;
        let url = images.get(id);
        if (!url) {
          url = library
            .readImage(projectId, noteId, id)
            .then((image) =>
              image ? URL.createObjectURL(new Blob([image.bytes], { type: image.mime })) : null,
            )
            .catch(() => null);
          images.set(id, url);
        }
        return url;
      };
      void this.render(md, theme, resolveImage, this.additions())
        .then((rendered) => {
          if (!cancelled) this.html.set(this.sanitizer.bypassSecurityTrustHtml(rendered));
        })
        .catch(() => {
          if (!cancelled) {
            this.html.set(null);
            this.failed.set(true);
          }
        });
    });
  }
}
