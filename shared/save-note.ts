interface ExistingNote {
  noteId: string;
  expectedRevision: number;
}

export type SaveNote = { projectId: string } & (
  | { title: string; markdown: string; noteId?: never; expectedRevision?: never }
  | (ExistingNote & { markdown: string; title?: never })
  | (ExistingNote & { title: string; markdown?: never })
);
