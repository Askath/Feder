import { applySavedMarkdown } from '../editor/saved-markdown';
import type { Editor } from '../editor/editor';
import type { NoteLibrary, Note } from '../../notes.types';
import type { NoteSession } from './note-session';

export function reloadEditor(editor: () => Editor | undefined): (note: Note) => void {
  return (note) => editor()?.applySavedMarkdown(note.markdown, applySavedMarkdown);
}

export function watchNote(
  api: NoteLibrary,
  session: NoteSession,
  busy: () => boolean,
  reload: (note: Note) => void,
  conflict: () => void,
  refresh: () => Promise<boolean>,
  catalogBusy: () => boolean = busy,
  reset?: () => void,
): () => void {
  let stopped = false;
  const isStopped = () => stopped;
  let previous = session.current();
  let reported = 0;
  let pending = false;
  let version: string | undefined;
  async function check() {
    const current = session.current();
    if (isStopped() || pending || catalogBusy()) return;
    if (previous !== current) {
      previous = current;
      reported = 0;
    }
    pending = true;
    try {
      const next = await api.libraryVersion();
      if (!isStopped() && next === 'library-reset') {
        reset?.();
        return;
      }
      if (isStopped() || catalogBusy()) return;
      if (version !== next) {
        try {
          const refreshed = await refresh();
          if (isStopped() || catalogBusy()) return;
          if (refreshed) version = next;
        } catch {
          // Retry collection changes independently of active note updates.
        }
      }
      if (!current || isStopped() || busy() || current !== session.current()) return;
      const changed = await api.changedNote(
        current.projectId,
        current.id,
        (session.dirty() && reported) || current.revision,
      );
      // The user may have switched notes, saved or typed while IPC was pending.
      if (!changed || isStopped() || busy() || current !== session.current()) return;
      if (session.dirty()) {
        reported = changed.revision;
        conflict();
      } else {
        reload(changed);
        session.load(changed);
      }
    } catch {
      // Retry transient library errors on the next tick. Saves still check revision.
    } finally {
      pending = false;
    }
  }
  const timer = window.setInterval(() => void check(), 1200);
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}
