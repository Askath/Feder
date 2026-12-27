function excerptLimits({ completion, local }) {
  return {
    total: completion ? 1600 : local ? 4000 : 48000,
    size: completion ? 800 : local ? 1200 : 12000,
    count: completion ? 3 : local ? 5 : 32,
    title: local ? 80 : 256,
  };
}

// A shortened final excerpt needs its own window around the matching term.
function clipExcerpt(markdown, terms, size) {
  if (markdown.length <= size) return markdown;
  const lower = markdown.toLowerCase();
  const hit = terms.toSorted((a, b) => b.length - a.length).find((term) => lower.includes(term));
  if (!hit) return markdown.slice(0, size);
  const leading = Math.min(Math.floor(size / 3), Math.max(0, size - hit.length));
  const start = Math.max(0, Math.min(lower.indexOf(hit) - leading, markdown.length - size));
  return markdown.slice(start, start + size);
}

// Shared by SQLite and the PostgreSQL endpoint. Only the search terms and
// selection bounds need to travel to the note service.
async function excerpts(library, projectId, terms, { completion, local, signal }) {
  signal?.throwIfAborted();
  const notes = await library.listNotes(projectId);
  if (!notes.length && !completion) throw new Error('Save a note in this project first.');
  const scores = new Map(notes.map(({ id }) => [id, 0]));
  for (const term of terms) {
    signal?.throwIfAborted();
    for (const { noteId } of await library.searchNoteBodies({ projectId, query: term })) {
      scores.set(noteId, (scores.get(noteId) ?? 0) + 1);
    }
    for (const { id, title } of notes) {
      if (title.toLowerCase().includes(term)) scores.set(id, scores.get(id) + 3);
    }
  }
  notes.sort((a, b) => scores.get(b.id) - scores.get(a.id));
  const excerpts = [];
  const limits = excerptLimits({ completion, local });
  let remaining = limits.total;
  const candidates = completion
    ? notes
        .filter(({ id }) => id !== completion.noteId && scores.get(id) > 0)
        .slice(0, limits.count)
    : notes.slice(0, limits.count);
  for (const { id, title } of candidates) {
    signal?.throwIfAborted();
    if (remaining <= 0) break;
    const { markdown } = await library.readNote(projectId, id);
    const size = Math.min(limits.size, remaining);
    const text = clipExcerpt(markdown, terms, size);
    excerpts.push({ title: title.slice(0, limits.title), text });
    remaining -= text.length;
  }
  signal?.throwIfAborted();
  return excerpts;
}

module.exports = { excerpts, excerptLimits, clipExcerpt };
