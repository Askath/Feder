import { diff } from '@codemirror/merge';
import { Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

export function applySavedMarkdown(view: EditorView, markdownText: string): void {
  const before = view.state.doc.toString();
  const after = view.state.toText(markdownText).toString();
  if (before === after) return;
  // Map selection and the existing undo history across each independent change.
  // Bound the detailed diff so a large remote rewrite cannot monopolize the UI.
  const changes = diff(before, after, { scanLimit: 1000, timeout: 50 }).map(
    ({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, insert: after.slice(fromB, toB) }),
  );
  view.dispatch({
    changes,
    userEvent: 'saved',
    annotations: Transaction.addToHistory.of(false),
  });
}
