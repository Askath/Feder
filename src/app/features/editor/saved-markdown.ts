import { prependedIdentity } from './identity-history';
import { historyField, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { diff } from '@codemirror/merge';
import {
  type ChangeDesc,
  Compartment,
  EditorState,
  type StateCommand,
  StateEffect,
  Transaction,
} from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

const historyReset = new Compartment();
const emptyHistory = EditorState.create({ extensions: historyField }).field(historyField);

function overlaps(first: ChangeDesc, second: ChangeDesc): boolean {
  const ranges: { from: number; to: number }[] = [];
  first.iterChangedRanges((from, to) => ranges.push({ from, to }));
  let index = 0;
  let overlap = false;
  second.iterChangedRanges((start, end) => {
    if (overlap) return;
    while (index < ranges.length && ranges[index].to < start) index++;
    for (let i = index; i < ranges.length && ranges[i].from <= end; i++) {
      const { from, to } = ranges[i];
      // An insertion strictly inside another edit overlaps it. Two insertions
      // at one location, or a historical deletion at a modified location, also
      // have no unambiguous interpretation under an undo/redo.
      if (
        (from < end && start < to) ||
        (from === to && start <= from && from <= end) ||
        (start === end && from <= start && start <= to)
      ) {
        overlap = true;
        return;
      }
    }
  });
  return overlap;
}

function unsafeHistory(
  state: EditorState,
  remote: ChangeDesc,
  command: StateCommand,
  depth: number,
  deadline: number,
): boolean {
  // Undo/redo in a scratch state using the standard commands. Older history
  // events are expressed in the document after newer events have been undone.
  // Never dispatch these transactions to the actual editor.
  try {
    for (let i = 0; i < depth; i++) {
      if (i >= 100 || performance.now() > deadline) return true;
      const target = {
        state,
        transaction: undefined as Transaction | undefined,
        dispatch(transaction: Transaction) {
          target.transaction = transaction;
        },
      };
      if (!command(target) || !target.transaction) return true;
      const historical = target.transaction.changes.desc;
      if (overlaps(remote, historical)) return true;
      remote = remote.mapDesc(historical);
      state = target.transaction.state;
    }
  } catch {
    // A custom history effect may not support scratch execution.
    return true;
  }
  return false;
}

export function applySavedMarkdown(view: EditorView, markdownText: string, remote = true): void {
  const before = view.state.doc.toString();
  const after = view.state.toText(markdownText).toString();
  if (before === after) return;
  // Map selection and the existing undo history across each independent change.
  // Bound the detailed diff so a large remote rewrite cannot monopolize the UI.
  const changes = view.state.changes(
    diff(before, after, { scanLimit: 1000, timeout: 50 }).map(({ fromA, toA, fromB, toB }) => ({
      from: fromA,
      to: toA,
      insert: after.slice(fromB, toB),
    })),
  );
  const deadline = performance.now() + 25;
  const unsafe =
    unsafeHistory(view.state, changes.desc, undo, undoDepth(view.state), deadline) ||
    unsafeHistory(view.state, changes.desc, redo, redoDepth(view.state), deadline);
  // A mapped undo over overlapping text can restore fragments into an external
  // replacement. Drop history conservatively, without resetting selection,
  // editor extensions, or the scroll viewport, when that risk is present.
  const reset = historyField.init(() => emptyHistory);
  view.dispatch({
    changes,
    userEvent: remote ? 'saved.remote' : 'saved',
    annotations: Transaction.addToHistory.of(false),
    effects: unsafe
      ? historyReset.get(view.state)
        ? historyReset.reconfigure(reset)
        : StateEffect.appendConfig.of(historyReset.of(reset))
      : undefined,
  });
}

export function applyLocalSave(view: EditorView, markdownText: string): void {
  const before = view.state.doc.toString();
  const after = view.state.toText(markdownText).toString();
  // A local save can prepend the managed identity without changing the body.
  // This insertion belongs before even a whole-document edit at offset zero.
  // Keep the conservative overlap checks for remote and in-place changes.
  if (!after.endsWith(before)) {
    applySavedMarkdown(view, markdownText, false);
    return;
  }
  if (after === before) return;
  const prefix = after.slice(0, after.length - before.length);
  view.dispatch({
    changes: { from: 0, insert: prefix },
    userEvent: 'saved',
    annotations: [Transaction.addToHistory.of(false), prependedIdentity.of(prefix)],
  });
}
