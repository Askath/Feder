const { createHash, randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { readFileSync, writeFileSync, renameSync, rmSync } = require('node:fs');

// The backend only supplies a grant-aware default. Each desktop remembers
// its own navigation, without recording credentials or note contents here.
function cloudProfile(origin, directory) {
  const name = createHash('sha256').update(origin).digest('hex');
  const file = directory && join(directory, 'navigation-' + name + '.json');
  let active;
  let navigation = 0;
  let notes = new Map();
  if (file) {
    try {
      const state = JSON.parse(readFileSync(file, 'utf8'));
      const entries = new Map(state.notes);
      for (const [project, note] of entries)
        if (typeof project !== 'string' || typeof note !== 'string') throw Error('Invalid entry');
      notes = entries;
      active = state.active;
    } catch {
      /* Missing or damaged UI state must not block opening a library. */
    }
  }
  function remember(project, note) {
    if (!project) return;
    if (active === project && (!note || notes.get(project) === note)) return;
    active = project;
    if (note) notes.set(project, note);
    if (!file) return;
    const temp = file + '.' + randomUUID();
    try {
      writeFileSync(temp, JSON.stringify({ active, notes: [...notes] }), {
        mode: 0o600,
        flag: 'wx',
      });
      renameSync(temp, file);
    } catch {
      // A failure to remember navigation must never turn a committed save into a retry.
      try {
        rmSync(temp, { force: true });
      } catch {}
    }
  }
  return {
    start(method) {
      // Only explicit navigation supersedes an in-flight selection. In particular
      // an autosave may still be completing after a different note was opened.
      if (['openProject', 'createProject', 'openNote', 'importNote'].includes(method)) navigation++;
      return navigation;
    },
    apply(method, args, result, generation) {
      if (generation !== navigation) return result;
      if (method === 'getProjects') {
        if (!result.projects.some((p) => p.id === active)) active = result.lastProjectId;
        return { ...result, lastProjectId: active, lastNoteId: notes.get(active) ?? null };
      }
      if (method === 'openProject') remember(args[0]);
      if (method === 'createProject') remember(result.id);
      if (method === 'openNote' || method === 'importNote') remember(result.projectId, result.id);
      if (
        (method === 'copyNote' || (method === 'saveNote' && !args[0].noteId)) &&
        result.projectId === active
      )
        remember(active, result.id);
      return result;
    },
    current: () => active,
  };
}
module.exports = { cloudProfile };
