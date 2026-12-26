import type { Editor } from '../editor/editor';
import type { ProjectLibrary } from '../projects/project-library';
import type { NoteSession } from './note-session';

export async function finishSave(
  session: NoteSession,
  editor: Editor,
  library: ProjectLibrary,
  section: string | undefined,
  before: string,
  canonical: string | undefined,
) {
  const projectId = library.projectId();
  const folder = library.explorer().folders.find((f) => f.id === section);
  if (canonical !== undefined && !session.dirty()) {
    // Only the header changed. Keep the cursor in the body, including when
    // Place Image is waiting for the first save to finish.
    let suffix = 0;
    while (
      suffix < before.length &&
      suffix < canonical.length &&
      before.at(-suffix - 1) === canonical.at(-suffix - 1)
    )
      suffix++;
    editor.applyIdentity(before.length - suffix, canonical.slice(0, canonical.length - suffix));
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
