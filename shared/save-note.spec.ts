import type { SaveNote } from '../src/app/notes.types';

const target = { projectId: 'default', noteId: 'note', expectedRevision: 1 };

export const requests: SaveNote[] = [
  { projectId: 'default', title: 'New', markdown: 'body' },
  { ...target, title: 'Renamed' },
  { ...target, markdown: 'Edited' },
  // @ts-expect-error A rename and a body update are separate revision-checked writes.
  { ...target, title: 'Renamed', markdown: 'Edited' },
  // @ts-expect-error Updating an existing note requires its revision.
  { projectId: 'default', noteId: 'note', markdown: 'Edited' },
];
