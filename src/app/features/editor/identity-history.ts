import { Annotation, StateField, Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

export const prependedIdentity = Annotation.define<string>();

export const savedIdentity = StateField.define<string>({
  create: () => '',
  update: (prefix, transaction) => transaction.annotation(prependedIdentity) ?? prefix,
});

// CodeMirror bypasses transaction filters on undo. A mapped whole-document
// undo can restore the old header immediately after the one inserted on save.
// Remap redo over the correction before the view observes either transaction.
export function dispatchWithIdentity(transactions: readonly Transaction[], view: EditorView) {
  const last = transactions.at(-1);
  if (last?.isUserEvent('undo') || last?.isUserEvent('redo')) {
    const prefix = last.startState.field(savedIdentity);
    const length = prefix.length;
    if (
      length &&
      last.startState.doc.sliceString(0, length) === prefix &&
      last.startState.doc.sliceString(length, 2 * length) !== prefix &&
      last.newDoc.sliceString(0, 2 * length) === prefix + prefix
    ) {
      const correction = last.state.update({
        changes: { from: length, to: 2 * length },
        annotations: Transaction.addToHistory.of(false),
      });
      view.update([...transactions, correction]);
      return;
    }
  }
  view.update(transactions);
}
