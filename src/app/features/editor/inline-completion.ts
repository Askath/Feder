import { translate } from '../../language';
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
  complete: (
    request: InlineRequest,
    preview: (text: string) => void,
  ) => Promise<string | { error: string }>,
  warn: (message: string) => void,
) {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations = Decoration.none;
      text = '';
      private timer?: ReturnType<typeof setTimeout>;
      private revision = 0;
      private consumed = '';
      private retryAfter = 0;

      destroy() {
        this.invalidate();
      }
      invalidate() {
        this.revision++;
        this.consumed = '';
        clearTimeout(this.timer);
      }

      private show(view: EditorView, text: string) {
        this.text = text;
        this.decorations = text
          ? Decoration.set([
              Decoration.widget({ widget: new Suggestion(text), side: 1 }).range(
                view.state.selection.main.head,
              ),
            ])
          : Decoration.none;
      }

      update(update: ViewUpdate) {
        const { view, state } = update;
        if (
          update.docChanged ||
          update.selectionSet ||
          update.focusChanged ||
          completionStatus(state) === 'active' ||
          !state.facet(EditorView.editable)
        ) {
          const typed =
            update.docChanged && update.transactions.some((t) => t.isUserEvent('input.type'));
          // Consume matching keystrokes locally instead of regenerating a
          // suggestion for every character the author agrees with.
          if (typed && this.text && this.eligible(view)) {
            const pos = update.startState.selection.main.head;
            const end = state.selection.main.head;
            const count = end - pos;
            if (
              count > 0 &&
              count <= this.text.length &&
              update.changes.newLength - update.changes.length === count &&
              state.sliceDoc(pos, end) === this.text.slice(0, count)
            ) {
              this.consumed += this.text.slice(0, count);
              this.show(view, this.text.slice(count));
              return;
            }
          }
          this.invalidate();
          this.show(view, '');
          const config = settings();
          if (typed && config.enabled && config.engine !== 'off') {
            const version = this.revision;
            this.timer = setTimeout(
              () => void this.request(view, version),
              config.engine === 'apple' ? 300 : 500,
            );
          }
        }
        for (const tr of update.transactions) {
          for (const effect of tr.effects) {
            if (effect.is(display)) this.show(view, effect.value);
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
          completionStatus(state) !== 'active'
        );
      }

      private async request(view: EditorView, version: number) {
        if (version !== this.revision || !this.eligible(view) || Date.now() < this.retryAfter)
          return;
        const { state } = view;
        const pos = state.selection.main.head;
        const prefix = state.sliceDoc(Math.max(0, pos - 2400), pos);
        if (prefix.trim().length < 4 || prefix.endsWith('\n')) return;
        const config = settings();
        const projectId = project();
        const noteId = note();
        if (config.scope === 'project' && !projectId) return;
        const current = () =>
          version === this.revision &&
          this.eligible(view) &&
          settings() === config &&
          project() === projectId &&
          note() === noteId;
        const show = (text: string) => {
          if (!current()) return;
          const remaining = text.startsWith(this.consumed) ? text.slice(this.consumed.length) : '';
          if (this.text !== remaining) view.dispatch({ effects: display.of(remaining) });
        };
        try {
          const answer = await complete(
            {
              prefix,
              suffix: state.sliceDoc(pos, pos + 600),
              projectId,
              noteId,
              engine: config.engine,
              scope: config.scope,
            },
            show,
          );
          if (typeof answer !== 'string') throw new Error();
          show(answer);
        } catch {
          if (current()) {
            show('');
            this.retryAfter = Date.now() + 30000;
            warn(translate('Inline completion unavailable. Check AI settings.'));
          }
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
            if (
              !text ||
              !view.state.facet(EditorView.editable) ||
              completionStatus(view.state) === 'active'
            )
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
