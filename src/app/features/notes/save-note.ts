import { applySavedMarkdown } from '../editor/saved-markdown';
import type { Editor } from '../editor/editor';
import type { ProjectLibrary } from '../projects/project-library';
import type { NoteSession } from './note-session';

export async function finishSave(
  session: NoteSession,
  editor: Editor,
  library: ProjectLibrary,
  section: string | undefined,
  canonical: string | undefined,
  copy: boolean,
) {
  const projectId = library.projectId();
  const folder = library.explorer().folders.find((f) => f.id === section);
  if (!session.dirty()) {
    // A copy is a different note, with independent attachment IDs. Do not retain
    // undo history that could restore the old note's identity/URLs.
    if (copy) editor.load(canonical ?? editor.markdown);
    else if (canonical !== undefined) editor.applySavedMarkdown(canonical, applySavedMarkdown);
  }
  const noteId = session.id();
  if (folder && projectId && noteId) {
    try {
      await library.moveNote(projectId, noteId, folder.id);
    } catch {
      return 'Note saved in the project root. Could not move it to the selected folder.';
    }
  }
  return undefined;
}
