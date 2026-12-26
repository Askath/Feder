import type { NoteLibrary, Note } from '../../notes.types';
import type { NoteSession } from './note-session';

export function watchNote(
  api: NoteLibrary,
  session: NoteSession,
  busy: () => boolean,
  reload: (note: Note) => void,
  conflict: () => void,
  refresh: () => Promise<void>,
): () => void {
  let stopped = false;
  let previous = session.current();
  let reported = 0;
  let pending = false;
  async function check() {
    const current = session.current();
    if (!current || pending || busy()) return;
    if (previous !== current) {
      previous = current;
      reported = 0;
    }
    pending = true;
    try {
      const changed = await api.changedNote(
        current.projectId,
        current.id,
        reported || current.revision,
      );
      // The user may have switched notes, saved or typed while IPC was pending.
      if (!changed || stopped || busy() || current !== session.current()) return;
      if (session.dirty()) {
        reported = changed.revision;
        conflict();
      } else {
        reload(changed);
        session.load(changed);
      }
      await refresh();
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
