import { completionStatus } from '@codemirror/autocomplete';
import { Prec, StateEffect } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  WidgetType,
  type ViewUpdate,
} from '@codemirror/view';
import type { AIConfig, InlineRequest } from '../../notes.types';

class Suggestion extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  override toDOM() {
    const node = document.createElement('span');
    node.className = 'cm-ai-suggestion';
    node.style.color = 'var(--muted)';
    node.style.fontStyle = 'italic';
    node.textContent = this.text;
    return node;
  }
}

const display = StateEffect.define<string>();

export function inlineCompletion(
  settings: () => AIConfig,
  project: () => string | undefined,
  note: () => string | undefined,
  complete: (request: InlineRequest) => Promise<string | { error: string }>,
  warn: (message: string) => void,
) {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations = Decoration.none;
      text = '';
      private timer?: ReturnType<typeof setTimeout>;
      private revision = 0;
      private running = false;
      private retryAfter = 0;

      destroy() {
        this.invalidate();
      }
      invalidate() {
        this.revision++;
        clearTimeout(this.timer);
      }

      update(update: ViewUpdate) {
        const { view, state } = update;
        if (
          update.docChanged ||
          update.selectionSet ||
          update.focusChanged ||
          !state.facet(EditorView.editable)
        ) {
          this.invalidate();
          this.text = '';
          this.decorations = Decoration.none;
          if (
            update.docChanged &&
            update.transactions.some((t) => t.isUserEvent('input.type')) &&
            settings().enabled &&
            settings().engine !== 'off'
          ) {
            const version = this.revision;
            this.timer = setTimeout(() => void this.request(view, version), 750);
          }
        }
        for (const tr of update.transactions) {
          for (const effect of tr.effects) {
            if (!effect.is(display)) continue;
            this.text = effect.value;
            this.decorations = this.text
              ? Decoration.set([
                  Decoration.widget({ widget: new Suggestion(this.text), side: 1 }).range(
                    state.selection.main.head,
                  ),
                ])
              : Decoration.none;
          }
        }
      }

      private eligible(view: EditorView) {
        const { state } = view;
        const config = settings();
        return (
          config.enabled &&
          config.engine !== 'off' &&
          view.hasFocus &&
          !view.composing &&
          state.facet(EditorView.editable) &&
          state.selection.ranges.length === 1 &&
          state.selection.main.empty &&
          !completionStatus(state)
        );
      }

      private async request(view: EditorView, version: number) {
        if (version !== this.revision || !this.eligible(view) || Date.now() < this.retryAfter)
          return;
        if (this.running) {
          this.timer = setTimeout(() => void this.request(view, version), 300);
          return;
        }
        const { state } = view;
        const pos = state.selection.main.head;
        const prefix = state.sliceDoc(Math.max(0, pos - 2400), pos);
        if (prefix.trim().length < 4 || prefix.endsWith('\n')) return;
        const config = settings();
        const projectId = project();
        const noteId = note();
        if (config.scope === 'project' && !projectId) return;
        this.running = true;
        try {
          const answer = await complete({
            prefix,
            suffix: state.sliceDoc(pos, pos + 600),
            projectId,
            noteId,
            engine: config.engine,
            scope: config.scope,
          });
          if (
            version !== this.revision ||
            !this.eligible(view) ||
            settings() !== config ||
            project() !== projectId ||
            note() !== noteId
          )
            return;
          if (typeof answer !== 'string') throw new Error();
          if (answer) view.dispatch({ effects: display.of(answer) });
        } catch {
          if (version === this.revision) {
            this.retryAfter = Date.now() + 30000;
            warn('Inline completion unavailable. Check AI settings.');
          }
        } finally {
          this.running = false;
        }
      }
    },
    { decorations: (p) => p.decorations },
  );

  return [
    plugin,
    Prec.highest(
      keymap.of([
        {
          key: 'Tab',
          run: (view) => {
            const text = view.plugin(plugin)?.text;
            if (!text || !view.state.facet(EditorView.editable) || completionStatus(view.state))
              return false;
            view.dispatch({
              ...view.state.replaceSelection(text),
              userEvent: 'input.complete',
              scrollIntoView: true,
            });
            return true;
          },
        },
        {
          key: 'Escape',
          run: (view) => {
            const active = view.plugin(plugin);
            active?.invalidate();
            if (!active?.text) return false;
            view.dispatch({ effects: display.of('') });
            return true;
          },
        },
      ]),
    ),
  ];
}
