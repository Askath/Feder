const { isMarkdown, decodeMarkdown } = require('./bounded-file.cjs');
const backup = require('./backup.cjs');
const { identities, withIdentity } = require('./identity.cjs');
const {
  bodyMatchExpression,
  rankedHits,
  rankingParams,
  searchBodies,
  startSearchWorker,
} = require('./body-search.cjs');
const { randomUUID } = require('node:crypto');
const { mkdir, readFile, unlink, writeFile } = require('node:fs/promises');
const { constants, rmSync, readdirSync, readFileSync } = require('node:fs');
const { extname, join, parse } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { isScalar, isSeq, parseDocument } = require('yaml');
const schemaVersion = 1;
const sampleNotes = require('./sample-notes.cjs');

function parseFrontMatter(markdown) {
  const frontMatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)(?<=\n)---[ \t]*(?=\r?\n|$)/.exec(markdown);
  if (!frontMatter) return;
  const document = parseDocument(frontMatter[1]);
  if (!document.errors.length) return document;
}

function parseTags(document) {
  if (!document) return [];
  const field = document.get('tags', true);
  const values = isSeq(field)
    ? field.items.filter(isScalar).map(({ value }) => value)
    : isScalar(field) && typeof field.value === 'string'
      ? field.value.split(',')
      : [];
  const tags = new Map();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const name = value.trim().normalize('NFC');
    const key = name.toLowerCase();
    if (name && !tags.has(key)) tags.set(key, name);
  }
  return [...tags.values()];
}

const defaultProjectId = 'default';
const editorFontFamilies = new Set(['default', 'menlo', 'consolas', 'courier-new']);
const defaultEditorPreferences = Object.freeze({
  fontFamily: 'default',
  fontSize: 14,
  theme: 'dark',
});

function validEditorPreferences(preferences) {
  return (
    preferences &&
    (editorFontFamilies.has(preferences.fontFamily) ||
      (typeof preferences.fontFamily === 'string' &&
        /^local:[^\x00-\x1f\x7f]{1,256}$/u.test(preferences.fontFamily) &&
        preferences.fontFamily.slice(6).trim().length > 0)) &&
    (preferences.vim === undefined || typeof preferences.vim === 'boolean') &&
    Number.isInteger(preferences.fontSize) &&
    preferences.fontSize >= 10 &&
    preferences.fontSize <= 32 &&
    (preferences.theme === undefined ||
      (typeof preferences.theme === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(preferences.theme)))
  );
}
const noteColumns =
  'id, project_id AS projectId, notebook_id AS notebookId, title, revision, updated_at AS updatedAt';
const tagColumn = `(SELECT json_group_array(name ORDER BY position)
  FROM note_tags WHERE note_id = notes.id) AS tags`;

function decodeTags(note) {
  return { ...note, tags: JSON.parse(note.tags) };
}

function markdownBody(markdown) {
  const frontMatter = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?(?<=\n)---[ \t]*(?:\r?\n|$)/.exec(markdown);
  return frontMatter ? markdown.slice(frontMatter[0].length).replace(/^\r?\n/, '') : markdown;
}

function explorerTemplate(prefix) {
  if (!prefix.includes('show_template_in_explorer')) return {};
  const value = parseFrontMatter(prefix)?.get('show_template_in_explorer');
  return typeof value === 'string' && value.trim() ? { templateType: value.trim() } : {};
}

function explorerExcerpt(prefix) {
  const body = markdownBody(prefix);
  // A long header can outlast the 512-character SQL prefix. Omit the
  // excerpt rather than displaying metadata or fetching the entire note.
  if (body === prefix && /^\uFEFF?---[ \t]*(?:\r?\n|$)/.test(prefix)) return '';
  return body
    .replace(/^# .+?(?:\r?\n|$)/, '')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/[*#_`>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 144);
}

// Bundled templates and legacy migration keep their original size compatibility.
function readMarkdown(filename) {
  return decodeMarkdown(readFileSync(filename));
}

function openLibrary(directory, { backgroundSearch = false, generateId, readOnly = false } = {}) {
  const filename = join(directory, 'notes.sqlite');
  const attachments = join(directory, 'attachments');
  const db = new DatabaseSync(filename, { readOnly });
  db.exec('PRAGMA busy_timeout = 3000');
  const fold = (value) => value.normalize('NFC').toLowerCase();
  db.function('feder_fold', { deterministic: true }, fold);
  const ids = identities(db, generateId);
  let worker;
  let initializing = true;
  const close = () => {
    db.close();
    return worker?.close();
  };

  // Resolve public IDs and consume them in one synchronous snapshot. Existing
  // mutation helpers join the outer transaction instead of opening another.
  function transaction(operation, write = true) {
    if (db.isTransaction) return operation();
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      requireCompatibleSchema();
      const result = operation();
      if (result instanceof Promise) throw Error('Transactions must be synchronous');
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function requireCompatibleSchema() {
    const version = Number(db.prepare('PRAGMA user_version').get().user_version);
    if (version !== schemaVersion && !(initializing && !readOnly && version === 0)) {
      throw Error(
        `Incompatible library schema ${version}; supported: ${schemaVersion}. Open the matching Feder desktop version.`,
      );
    }
    return version;
  }

  function requireProject(projectId) {
    requireCompatibleSchema();
    if (
      typeof projectId !== 'string' ||
      !db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)
    ) {
      throw new Error('Project not found');
    }
  }

  function readNote(projectId, id) {
    requireProject(projectId);
    if (typeof id !== 'string') throw new Error('Invalid note ID');
    const note = db
      .prepare(
        `SELECT ${noteColumns}, ${tagColumn}, markdown FROM notes WHERE project_id = ? AND id = ?`,
      )
      .get(projectId, id);
    if (!note) throw new Error('Note not found');
    return decodeTags(note);
  }

  function readTemplateNote(id) {
    requireCompatibleSchema();
    const note =
      typeof id === 'string' &&
      db
        .prepare(
          `SELECT ${noteColumns}, ${tagColumn}, markdown FROM notes
       JOIN note_templates ON note_id = notes.id WHERE notes.id = ? AND NOT archived`,
        )
        .get(id);
    if (!note || parseFrontMatter(note.markdown)?.get('template') !== 'yes')
      throw new Error('Template not found');
    return { ...decodeTags(note), markdown: markdownBody(note.markdown) };
  }

  function indexMetadata({ id, markdown }) {
    const document = parseFrontMatter(markdown);
    const tags = parseTags(document);
    if (document?.get('template') === 'yes')
      db.prepare('INSERT OR IGNORE INTO note_templates (note_id) VALUES (?)').run(id);
    else db.prepare('DELETE FROM note_templates WHERE note_id = ?').run(id);
    db.prepare('DELETE FROM note_tags WHERE note_id = ?').run(id);
    if (tags.length) {
      const insert = db.prepare('INSERT INTO note_tags (note_id, position, name) VALUES (?, ?, ?)');
      tags.forEach((name, position) => insert.run(id, position, name));
    }
    return tags;
  }

  function indexNote(note) {
    db.prepare('INSERT INTO notes_fts (note_id, title, markdown) VALUES (?, ?, ?)').run(
      note.id,
      note.title,
      markdownBody(note.markdown).normalize('NFC'),
    );
  }

  function createNote(projectId, title, markdown, { id = randomUUID(), now = Date.now() } = {}) {
    requireProject(projectId);
    if (typeof title !== 'string' || !title.trim() || typeof markdown !== 'string') {
      throw new Error('Invalid note');
    }

    ensureRootNotebook(projectId);
    const publicId = ids.allocate('notes');
    markdown = withIdentity(markdown, ids.project(projectId), publicId);
    const note = db
      .prepare(
        `
      INSERT INTO notes (id, public_id, project_id, notebook_id, title, markdown, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      RETURNING ${noteColumns}, markdown
    `,
      )
      .get(id, publicId, projectId, projectId, title.trim(), markdown, now, now);
    ids.checked(id);
    indexNote(note);
    return { ...note, tags: indexMetadata(note) };
  }

  function ensureRootNotebook(projectId) {
    db.prepare('INSERT OR IGNORE INTO notebooks (id, project_id, name) VALUES (?, ?, ?)').run(
      projectId,
      projectId,
      'Notes',
    );
  }

  function requireFolder(projectId, folderId) {
    if (
      typeof folderId !== 'string' ||
      folderId === projectId ||
      !db
        .prepare('SELECT id FROM notebooks WHERE project_id = ? AND id = ?')
        .get(projectId, folderId)
    ) {
      throw new Error('Folder not found');
    }
  }

  function listNotes(projectId, includeArchived = false) {
    requireProject(projectId);
    return db
      .prepare(
        `
      SELECT ${noteColumns}, ${tagColumn}, substr(markdown, 1, 512) AS excerpt,
        EXISTS(SELECT 1 FROM note_templates WHERE note_id = notes.id) AS isTemplate, archived
      FROM notes
      WHERE project_id = ? AND (? OR NOT archived)
      ORDER BY updated_at DESC, title COLLATE NOCASE, id
    `,
      )
      .all(projectId, Number(includeArchived))
      .map(({ archived, ...row }) => ({
        ...decodeTags(row),
        ...(archived ? { archived: true } : {}),
        isTemplate: Boolean(row.isTemplate),
        ...explorerTemplate(row.excerpt),
        excerpt: explorerExcerpt(row.excerpt),
      }));
  }

  function getSetting(key) {
    requireCompatibleSchema();
    return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
  }

  function setSetting(key, value) {
    requireCompatibleSchema();
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
  }

  function importLegacyNotes() {
    if (getSetting('legacy-notes-imported')) return;

    const legacy = join(directory, 'notes');
    let entries;
    try {
      entries = readdirSync(legacy, { withFileTypes: true });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      entries = [];
    }
    for (const entry of entries) {
      if (entry.isFile() && extname(entry.name).toLowerCase() === '.md') {
        createNote(
          defaultProjectId,
          parse(entry.name).name,
          readMarkdown(join(legacy, entry.name)),
        );
      }
    }
    setSetting('legacy-notes-imported', 'true');
  }

  function starterTemplates() {
    return readdirSync(join(__dirname, 'templates')).filter(isMarkdown).sort();
  }

  function seedSampleNotes() {
    const notes = getSetting('sample-notes-seeded') ? [] : [...sampleNotes];
    if (!getSetting('starter-templates-seeded')) {
      const templates = join(__dirname, 'templates');
      for (const file of starterTemplates()) {
        const markdown = readMarkdown(join(templates, file));
        notes.push({
          id: 'template-' + parse(file).name,
          title: parseFrontMatter(markdown).get('title'),
          markdown,
        });
      }
      setSetting('starter-templates-seeded', 'true');
    }
    if (!getSetting('starter-template-labels')) {
      for (const file of starterTemplates()) {
        const id = 'template-' + parse(file).name;
        const revision = starterRevision(id);
        const note = db
          .prepare("SELECT markdown FROM notes WHERE project_id='default' AND id=? AND revision=?")
          .get(id, revision);
        if (!note || parseFrontMatter(note.markdown)?.has('show_template_in_explorer')) continue;
        const type = explorerTemplate(
          readMarkdown(join(__dirname, 'templates', file)),
        ).templateType;
        const markdown = note.markdown.replace(
          /^  template: yes$/m,
          '$&\n  show_template_in_explorer: ' + type,
        );
        if (markdown === note.markdown) continue;
        db.prepare('UPDATE notes SET markdown=?, revision=revision+1 WHERE id=?').run(markdown, id);
        setSetting('starter-revision:' + id, String(revision + 1));
      }
      setSetting('starter-template-labels', 'true');
    }
    if (!notes.length) return;
    const { oldest } = db
      .prepare('SELECT MIN(updated_at) AS oldest FROM notes WHERE project_id = ?')
      .get(defaultProjectId);
    const firstSampleTime = (oldest ?? Date.now()) - 1;
    notes.forEach((note, index) => {
      createNote(defaultProjectId, note.title, note.markdown, {
        id: note.id,
        now: firstSampleTime - index,
      });
    });
    setSetting('sample-notes-seeded', 'true');
  }

  try {
    requireCompatibleSchema();
    if (!readOnly)
      transaction(() => {
        db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS notebooks (
        id TEXT NOT NULL,
        project_id TEXT NOT NULL REFERENCES projects(id),
        name TEXT NOT NULL,
        parent_id TEXT,
        PRIMARY KEY (project_id, id)
      );
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY NOT NULL,
        project_id TEXT NOT NULL,
        notebook_id TEXT NOT NULL,
        title TEXT NOT NULL,
        markdown TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (project_id, notebook_id) REFERENCES notebooks(project_id, id)
      );
      CREATE INDEX IF NOT EXISTS notes_by_project ON notes (project_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS note_history (
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        markdown TEXT NOT NULL,
        PRIMARY KEY (note_id, revision)
      );
      CREATE TRIGGER IF NOT EXISTS archive_markdown BEFORE UPDATE OF markdown ON notes
      WHEN OLD.markdown <> NEW.markdown AND OLD.revision <> NEW.revision
      BEGIN
        INSERT INTO note_history VALUES (OLD.id, OLD.revision, OLD.updated_at, OLD.markdown);
      END;
      CREATE TABLE IF NOT EXISTS images (
        id TEXT PRIMARY KEY NOT NULL,
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg'))
      );
      CREATE TABLE IF NOT EXISTS note_templates (
        note_id TEXT PRIMARY KEY NOT NULL REFERENCES notes(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS note_tags (
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        name TEXT NOT NULL,
        PRIMARY KEY (note_id, position)
      );
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(note_id UNINDEXED, title, markdown);
    `);
        if (
          !db
            .prepare('PRAGMA table_info(notebooks)')
            .all()
            .some(({ name }) => name === 'parent_id')
        ) {
          db.exec('ALTER TABLE notebooks ADD COLUMN parent_id TEXT');
        }
        db.prepare('INSERT OR IGNORE INTO projects (id, name) VALUES (?, ?)').run(
          defaultProjectId,
          'Default project',
        );
        if (
          !db
            .prepare('PRAGMA table_info(notes)')
            .all()
            .some(({ name }) => name === 'archived')
        )
          db.exec(
            'ALTER TABLE notes ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0, 1))',
          );
        const repaired = ids.migrate();
        for (const id of repaired) {
          const note = db.prepare('SELECT id, title, markdown FROM notes WHERE id=?').get(id);
          db.prepare('DELETE FROM notes_fts WHERE note_id=?').run(id);
          indexNote(note);
          indexMetadata(note);
        }
        db.exec(`PRAGMA user_version = ${schemaVersion}`);
        ensureRootNotebook(defaultProjectId);
        if (!getSetting('note-tags-backfilled') || !getSetting('templates-v1')) {
          for (const note of db.prepare('SELECT id, markdown FROM notes').iterate())
            indexMetadata(note);
          setSetting('note-tags-backfilled', 'true');
          setSetting('templates-v1', 'true');
        }
        if (!getSetting('body-index-v1')) {
          db.exec('DELETE FROM notes_fts');
          for (const note of db.prepare('SELECT id, title, markdown FROM notes').iterate())
            indexNote(note);
          setSetting('body-index-v1', 'true');
        }
        importLegacyNotes();
        seedSampleNotes();
      });
    initializing = false;
  } catch (error) {
    close();
    throw error;
  }

  function listFolders(projectId) {
    requireProject(projectId);
    return db
      .prepare(
        `
      SELECT id, name, parent_id AS parentId FROM notebooks
      WHERE project_id = ? AND id != ?
    `,
      )
      .all(projectId, projectId);
  }

  /** @returns {import('../../shared/desktop-api').Explorer} */
  function getExplorer(projectId) {
    const notes = listNotes(projectId, true);
    const folders = listFolders(projectId);
    const sort = getSetting(`explorer-sort:${projectId}`) === 'name' ? 'name' : 'recent';
    return { notes, folders, sort };
  }

  function saveNote({ projectId, title, markdown, noteId, expectedRevision }) {
    if (noteId === undefined) {
      const note = createNote(projectId, title, markdown);
      setSetting(`last-note:${projectId}`, note.id);
      return note;
    }
    requireProject(projectId);
    const rename = title !== undefined;
    if (
      typeof noteId !== 'string' ||
      (rename
        ? typeof title !== 'string' || !title.trim() || markdown !== undefined
        : typeof markdown !== 'string') ||
      !Number.isSafeInteger(expectedRevision)
    ) {
      throw new Error('Invalid update');
    }

    const column = rename ? 'title' : 'markdown';
    const current = db
      .prepare('SELECT public_id FROM notes WHERE id=? AND project_id=? AND revision=?')
      .get(noteId, projectId, expectedRevision);
    if (!current) throw new Error('REVISION_CONFLICT: Note revision conflict');
    const value = rename
      ? title.trim()
      : withIdentity(markdown, ids.project(projectId), current.public_id);
    const note = db
      .prepare(
        `
          UPDATE notes SET ${column} = ?, revision = revision + 1,
            updated_at = CASE WHEN ${column} <> ? THEN MAX(updated_at + 1, ?) ELSE updated_at END
          WHERE id = ? AND project_id = ? AND revision = ?
          RETURNING ${noteColumns}, markdown
        `,
      )
      .get(value, value, Date.now(), noteId, projectId, expectedRevision);
    if (!note) throw new Error('REVISION_CONFLICT: Note revision conflict');
    if (!rename) ids.checked(noteId);
    db.prepare('DELETE FROM notes_fts WHERE note_id = ?').run(note.id);
    indexNote(note);
    return { ...note, tags: indexMetadata(note) };
  }

  async function storeImage(projectId, noteId, bytes, mime, onStored, reference) {
    const id = randomUUID();
    const file = join(attachments, id);
    await mkdir(attachments, { recursive: true });
    await writeFile(file, bytes, { flag: 'wx' });
    try {
      return transaction(() => {
        // File I/O yielded to other clients. A restore can reuse both internal IDs.
        if (reference) {
          if (ids.resolveProject(reference.projectId) !== projectId)
            throw Error('Project not found');
          if (ids.resolveNote(projectId, reference.noteId) !== noteId)
            throw Error('Note not found');
        }
        const note = readNote(projectId, noteId);
        db.prepare('INSERT INTO images (id, note_id, mime) VALUES (?, ?, ?)').run(id, noteId, mime);
        return onStored(id, note);
      });
    } catch (error) {
      await unlink(file);
      throw error;
    }
  }

  function libraryVersion() {
    requireCompatibleSchema();
    return `${db.prepare('PRAGMA data_version').get().data_version}:${db.prepare('SELECT total_changes() AS changes').get().changes}`;
  }

  function starterIds() {
    return [
      ...sampleNotes.map((note) => note.id),
      ...starterTemplates().map((file) => 'template-' + parse(file).name),
    ];
  }

  function starterRevision(id) {
    return Number(getSetting('starter-revision:' + id) ?? 1);
  }

  function advanceHeads(revision) {
    // A restored untouched starter is still removable, even after another backup cycle.
    const untouched = db.prepare(
      "SELECT 1 FROM notes WHERE project_id='default' AND id=? AND revision=?",
    );
    for (const id of starterIds()) {
      if (untouched.get(id, starterRevision(id)))
        setSetting('starter-revision:' + id, String(revision));
    }
    // Leave archived revision numbers and Markdown intact.
    db.prepare('UPDATE notes SET revision=?').run(revision);
  }

  return {
    close,
    /** @template T
     * @param {() => T} operation
     * @param {boolean} [write]
     * @returns {T}
     */
    transaction(operation, write = true) {
      return transaction(operation, write);
    },
    libraryVersion,
    async copyNote(projectId, sourceNoteId, title, markdown) {
      readNote(projectId, sourceNoteId);
      if (typeof markdown !== 'string') throw Error('Invalid note');
      const copied = [];
      try {
        const { attachmentDestinations } = require('./attachment-markdown.cjs');
        const destinations = attachmentDestinations(markdown);
        const references = new Set(destinations.map(({ id }) => id));
        for (const originalId of references) {
          const image = db
            .prepare('SELECT mime FROM images WHERE id=? AND note_id=?')
            .get(originalId, sourceNoteId);
          if (!image) continue;
          const bytes = await readFile(join(attachments, originalId), {
            flag: constants.O_RDONLY | constants.O_NOFOLLOW,
          });
          const id = randomUUID();
          await writeFile(join(attachments, id), bytes, { flag: 'wx' });
          copied.push({ id, originalId, mime: image.mime });
        }
        const replacements = new Map(copied.map((image) => [image.originalId, image.id]));
        let body = markdown;
        for (const { id, from, to } of destinations.sort((a, b) => b.from - a.from)) {
          if (replacements.has(id))
            body = body.slice(0, from) + 'attachment/' + replacements.get(id) + body.slice(to);
        }
        return transaction(() => {
          readNote(projectId, sourceNoteId);
          const note = createNote(projectId, title, body);
          for (const image of copied)
            db.prepare('INSERT INTO images (id, note_id, mime) VALUES (?, ?, ?)').run(
              image.id,
              note.id,
              image.mime,
            );
          setSetting(`last-note:${projectId}`, note.id);
          return note;
        });
      } catch (error) {
        await Promise.allSettled(copied.map((image) => unlink(join(attachments, image.id))));
        throw error;
      }
    },
    addImage(projectId, noteId, bytes, mime) {
      return storeImage(projectId, noteId, bytes, mime, (id) => id, undefined);
    },
    /** @param {{projectId:string,noteId:string}} [reference] */
    appendImage(projectId, noteId, expectedRevision, bytes, mime, alt, reference) {
      return storeImage(
        projectId,
        noteId,
        bytes,
        mime,
        (id, note) => {
          const markdown = note.markdown + '\n\n![' + alt + '](attachment/' + id + ')';
          return saveNote({ projectId, noteId, expectedRevision, markdown });
        },
        reference,
      );
    },
    /** @returns {Promise<{ bytes: Buffer<ArrayBuffer>, mime: string } | null>} */
    async readImage(projectId, noteId, id) {
      requireCompatibleSchema();
      if (
        ![projectId, noteId, id].every((value) => typeof value === 'string') ||
        !/^[a-f0-9-]{36}$/.test(id)
      )
        return null;
      const image = db
        .prepare(
          `SELECT mime FROM images JOIN notes ON images.note_id = notes.id
           WHERE notes.project_id = ? AND notes.id = ? AND images.id = ?`,
        )
        .get(projectId, noteId, id);
      if (!image) return null;
      try {
        return {
          bytes: await readFile(join(attachments, id), {
            flag: constants.O_RDONLY | constants.O_NOFOLLOW,
          }),
          mime: image.mime,
        };
      } catch {
        return null;
      }
    },
    removeDefaults() {
      transaction(() => {
        const remove =
          db.prepare(`DELETE FROM notes WHERE project_id='default' AND notebook_id='default' AND id=? AND revision=?
           AND NOT EXISTS (SELECT 1 FROM images WHERE note_id=notes.id)`);
        for (const id of starterIds()) {
          if (!remove.run(id, starterRevision(id)).changes) continue;
          db.prepare('DELETE FROM notes_fts WHERE note_id=?').run(id);
          db.prepare("DELETE FROM settings WHERE key='last-note:default' AND value=?").run(id);
        }
      });
    },
    exportLibrary(parent) {
      return backup.exportLibrary(db, directory, parent);
    },
    restoreLibrary(folder, confirmIncomplete = async () => false) {
      return backup.restoreLibrary(db, directory, folder, {
        transaction,
        libraryVersion,
        schemaVersion,
        confirmIncomplete,
        advanceHeads,
        index(note) {
          indexNote(note);
          indexMetadata(note);
        },
      });
    },
    resetLibrary() {
      const images = transaction(() => {
        const ids = db.prepare('SELECT id FROM images').all();
        const revision = backup.nextRevision(db);
        db.exec(`
          DELETE FROM notes_fts;
          DELETE FROM notes;
          DELETE FROM settings WHERE key GLOB 'starter-revision:*' OR key GLOB 'last-note:*'
            OR key GLOB 'explorer-sort:*' OR key IN ('sample-notes-seeded', 'starter-templates-seeded');
        `);
        db.prepare('DELETE FROM notebooks WHERE project_id != ? OR id != ?').run(
          defaultProjectId,
          defaultProjectId,
        );
        db.prepare('DELETE FROM projects WHERE id != ?').run(defaultProjectId);
        seedSampleNotes();
        advanceHeads(revision);
        setSetting('last-project', defaultProjectId);
        setSetting(`last-note:${defaultProjectId}`, 'sample-welcome');
        return ids;
      });
      for (const { id } of images) {
        if (/^[a-f0-9-]{36}$/.test(id)) rmSync(join(attachments, id), { force: true });
      }
    },
    getEditorPreferences() {
      const value = getSetting('editor-preferences');
      if (!value) return defaultEditorPreferences;
      try {
        const preferences = JSON.parse(value);
        return validEditorPreferences(preferences)
          ? {
              ...(preferences.vim ? { vim: true } : {}),
              fontFamily: preferences.fontFamily,
              fontSize: preferences.fontSize,
              theme: preferences.theme ?? 'dark',
            }
          : defaultEditorPreferences;
      } catch {
        return defaultEditorPreferences;
      }
    },
    saveEditorPreferences(preferences) {
      if (!validEditorPreferences(preferences)) throw new Error('Invalid editor preferences');
      const { fontFamily, fontSize, theme = 'dark' } = preferences;
      setSetting(
        'editor-preferences',
        JSON.stringify({ fontFamily, fontSize, theme, vim: preferences.vim }),
      );
    },
    /** @returns {Awaited<ReturnType<import('../../shared/desktop-api').NoteLibrary['getProjects']>>} */
    getProjects() {
      requireCompatibleSchema();
      const projects = db.prepare('SELECT id, name FROM projects ORDER BY name, id').all();
      const last = getSetting('last-project');
      const lastProjectId = projects.some(({ id }) => id === last) ? last : defaultProjectId;
      return {
        projects,
        lastProjectId,
        lastNoteId: getSetting(`last-note:${lastProjectId}`) ?? null,
      };
    },
    // Keep candidate selection, tag filtering and relevance ranking in SQLite.
    // Never materialize whole Markdown bodies for every candidate in a search.
    *publicNotes(projectId, query = '', tag = '', { limit = -1, offset = 0 } = {}) {
      requireProject(projectId);
      const match = bodyMatchExpression(query);
      const params = match ? rankingParams(db, projectId, query, match) : [];
      const hits = match
        ? rankedHits
        : `SELECT NULL AS note_id, NULL AS hitRowId, NULL AS relevance WHERE 0`;
      const rows = db
        .prepare(
          `WITH hits AS MATERIALIZED (${hits})
        SELECT notes.id, public_id AS noteId, NULLIF(notebook_id,project_id) AS folderId,
          notes.title, revision, updated_at AS updatedAt, ${tagColumn}, hits.hitRowId,
          CASE WHEN instr(feder_fold(notes.title), ?) > 0 THEN 0 ELSE 1 END AS titleRank
        FROM notes LEFT JOIN hits ON hits.note_id=notes.id
        WHERE project_id=? AND NOT archived AND (titleRank=0 OR hits.note_id IS NOT NULL)
          AND (?='' OR EXISTS (SELECT 1 FROM note_tags WHERE note_id=notes.id AND feder_fold(name)=?))
        ORDER BY titleRank, hits.relevance NULLS LAST, updated_at DESC, notes.title COLLATE NOCASE, notes.id
        LIMIT ? OFFSET ?
      `,
        )
        .iterate(...params, fold(query), projectId, fold(tag), fold(tag), limit, offset);
      const owner = ids.project(projectId);
      const readBody = db.prepare('SELECT markdown FROM notes WHERE id=?');
      // node:sqlite binds Numbers as REAL. FTS5 prefix scans can ignore a
      // non-integer rowid constraint, so verify the note identity too.
      const readSnippet = db.prepare(
        `SELECT snippet(notes_fts, 2, '', '', '…', 24) AS matched
         FROM notes_fts WHERE notes_fts.markdown MATCH ? AND rowid=CAST(? AS INTEGER) AND note_id=?`,
      );
      for (const row of rows) {
        const { id, hitRowId, titleRank, ...note } = decodeTags(row);
        // Fetch snippets or Markdown only after SQL has selected this page.
        const body =
          hitRowId === null
            ? markdownBody(readBody.get(id).markdown)
            : readSnippet.get(match, hitRowId, id).matched;
        const excerpt = body.slice(0, 200) + (body.length > 200 ? '…' : '');
        yield { ...note, projectId: owner, excerpt };
      }
    },
    countPublicNotes(projectId, query = '', tag = '') {
      requireProject(projectId);
      const match = bodyMatchExpression(query);
      const bodyPredicate = match
        ? 'OR notes.id IN (SELECT note_id FROM notes_fts WHERE notes_fts.markdown MATCH ?)'
        : '';
      const { count } = db
        .prepare(
          `SELECT count(*) AS count FROM notes
           WHERE project_id=? AND NOT archived AND (instr(feder_fold(title), ?) > 0 ${bodyPredicate})
             AND (?='' OR EXISTS (SELECT 1 FROM note_tags WHERE note_id=notes.id AND feder_fold(name)=?))`,
        )
        .get(projectId, fold(query), ...(match ? [match] : []), fold(tag), fold(tag));
      return Number(count);
    },
    listPublicTags(projectId) {
      requireProject(projectId);
      return db
        .prepare(
          `SELECT DISTINCT name FROM note_tags JOIN notes ON notes.id=note_id
        WHERE project_id=? AND NOT archived ORDER BY name`,
        )
        .all(projectId)
        .map(({ name }) => name)
        .sort();
    },
    listPublicProjects(containingNoteId) {
      requireCompatibleSchema();
      return db
        .prepare(
          `SELECT public_id AS projectId, name FROM projects
        WHERE ? IS NULL OR id = (SELECT project_id FROM notes WHERE public_id = ?)
        ORDER BY name,id`,
        )
        .all(containingNoteId ?? null, containingNoteId ?? null);
    },
    resolveProject(id) {
      requireCompatibleSchema();
      return ids.resolveProject(id);
    },
    resolveNote(projectId, id) {
      requireCompatibleSchema();
      return ids.resolveNote(projectId, id);
    },
    publicProjectId(id) {
      requireCompatibleSchema();
      return ids.project(id);
    },
    publicNoteId(id) {
      requireCompatibleSchema();
      return ids.note(id);
    },
    createNote: (projectId, title, markdown) =>
      transaction(() => createNote(projectId, title, markdown)),
    changedNote(projectId, id, revision) {
      requireCompatibleSchema();
      const changed = db
        .prepare('SELECT 1 FROM notes WHERE project_id=? AND id=? AND revision > ?')
        .get(projectId, id, revision);
      return changed ? readNote(projectId, id) : null;
    },
    listNotes,
    listTemplates() {
      requireCompatibleSchema();
      return db
        .prepare(
          `
        SELECT ${noteColumns}, ${tagColumn}, substr(markdown, 1, 512) AS prefix,
          (SELECT name FROM projects WHERE id = notes.project_id) AS project
        FROM notes JOIN note_templates ON note_id = notes.id
        WHERE NOT archived
        ORDER BY title COLLATE NOCASE, project, id
      `,
        )
        .all()
        .map(({ prefix, ...row }) => ({ ...decodeTags(row), ...explorerTemplate(prefix) }));
    },
    readTemplate: (id) => readTemplateNote(id).markdown,
    readTemplateNote,
    createProject(name, { activate = true } = {}) {
      if (typeof name !== 'string' || !name.trim()) throw new Error('Project name is required');
      const trimmed = name.trim().normalize('NFC');
      return transaction(() => {
        const projects = db.prepare('SELECT name FROM projects').all();
        if (
          projects.some(
            (project) => project.name.normalize('NFC').toLowerCase() === trimmed.toLowerCase(),
          )
        ) {
          throw new Error('A project with that name already exists');
        }
        const id = randomUUID();
        db.prepare('INSERT INTO projects (id, name, public_id) VALUES (?, ?, ?)').run(
          id,
          trimmed,
          ids.allocate('projects'),
        );
        ensureRootNotebook(id);
        if (activate) setSetting('last-project', id);
        return { id, name: trimmed };
      });
    },
    openProject(projectId) {
      return transaction(() => {
        const explorer = getExplorer(projectId);
        setSetting('last-project', projectId);
        return explorer;
      });
    },
    getExplorer,
    listFolders,
    async searchNoteBodies({ projectId, query }) {
      requireProject(projectId);
      if (typeof query !== 'string') throw new Error('Invalid search');
      if (!backgroundSearch) return searchBodies(db, projectId, query);
      worker ??= startSearchWorker(filename);
      return worker.search(projectId, query);
    },
    createFolder(projectId, name, parentId) {
      requireProject(projectId);
      if (typeof name !== 'string' || !name.trim()) throw new Error('Folder name is required');
      const trimmed = name.trim().normalize('NFC');
      return transaction(() => {
        if (parentId !== null) requireFolder(projectId, parentId);
        const siblings = db
          .prepare(
            `
          SELECT name FROM notebooks WHERE project_id = ? AND id != ? AND parent_id IS ?
        `,
          )
          .all(projectId, projectId, parentId);
        if (siblings.some((folder) => folder.name.toLowerCase() === trimmed.toLowerCase())) {
          throw new Error('A folder with that name already exists');
        }
        return db
          .prepare(
            `
          INSERT INTO notebooks (id, project_id, name, parent_id) VALUES (?, ?, ?, ?)
          RETURNING id, name, parent_id AS parentId
        `,
          )
          .get(randomUUID(), projectId, trimmed, parentId);
      });
    },
    /** @param {{expectedRevision:number, fromFolderId:string|null}|null} guard */
    moveNote(projectId, noteId, folderId, guard = null) {
      requireProject(projectId);
      if (typeof noteId !== 'string') throw new Error('Invalid note ID');
      return transaction(() => {
        // Desktop moves can change the folder without editing the Markdown.
        // Compare both values while holding the same write lock as the move.
        if (guard) {
          const note = readNote(projectId, noteId);
          if (
            note.revision !== guard.expectedRevision ||
            note.notebookId !== (guard.fromFolderId ?? projectId)
          )
            throw new Error('Note revision or folder conflict');
        }
        if (folderId === null) ensureRootNotebook(projectId);
        else requireFolder(projectId, folderId);
        const result = db
          .prepare(
            `
          UPDATE notes SET notebook_id = ?, revision = revision + ? WHERE project_id = ? AND id = ?
        `,
          )
          .run(folderId ?? projectId, guard ? 1 : 0, projectId, noteId);
        if (!result.changes) throw new Error('Note not found');
        if (guard) return readNote(projectId, noteId);
      });
    },
    async changeNoteArchive(projectId, noteId, revision, action) {
      requireProject(projectId);
      const images = transaction(() => {
        const current = db
          .prepare('SELECT archived, revision FROM notes WHERE project_id=? AND id=?')
          .get(projectId, noteId);
        if (
          !current ||
          current.revision !== revision ||
          !['archive', 'restore', 'delete'].includes(action) ||
          Boolean(current.archived) !== (action !== 'archive')
        )
          throw Error('REVISION_CONFLICT: Note revision conflict');
        if (action === 'delete') {
          const images = db.prepare('SELECT id FROM images WHERE note_id=?').all(noteId);
          db.prepare('DELETE FROM notes_fts WHERE note_id=?').run(noteId);
          db.prepare('DELETE FROM notes WHERE id=? AND project_id=?').run(noteId, projectId);
          db.prepare('DELETE FROM settings WHERE key=? AND value=?').run(
            'last-note:' + projectId,
            noteId,
          );
          return images;
        }
        db.prepare(
          'UPDATE notes SET archived=?, revision=revision+1 WHERE id=? AND project_id=?',
        ).run(Number(action === 'archive'), noteId, projectId);
        if (action === 'archive')
          db.prepare('DELETE FROM settings WHERE key=? AND value=?').run(
            'last-note:' + projectId,
            noteId,
          );
        return [];
      });
      // Only remove files belonging to the deleted note, after committing the database.
      await Promise.allSettled(
        images
          .filter(({ id }) => /^[a-f0-9-]{36}$/.test(id))
          .map(({ id }) => unlink(join(attachments, id))),
      );
      return true;
    },
    setExplorerSort(projectId, sort) {
      requireProject(projectId);
      if (sort !== 'recent' && sort !== 'name') throw new Error('Invalid sort order');
      setSetting(`explorer-sort:${projectId}`, sort);
    },
    readNote,
    noteHistory(projectId, id) {
      readNote(projectId, id);
      return db
        .prepare(
          'SELECT revision, updated_at AS updatedAt FROM note_history WHERE note_id=? ORDER BY revision DESC',
        )
        .all(id)
        .map((row) => ({ revision: Number(row.revision), updatedAt: Number(row.updatedAt) }));
    },
    readVersion(projectId, id, revision) {
      requireProject(projectId);
      const version = db
        .prepare(
          `SELECT h.markdown FROM note_history h JOIN notes n ON n.id=h.note_id
        WHERE n.project_id=? AND h.note_id=? AND h.revision=?`,
        )
        .get(projectId, id, revision);
      if (!version) throw new Error('Version not found');
      return String(version.markdown);
    },
    openNote(projectId, id) {
      if (/^p[a-f0-9]{12}$/.test(projectId) && /^n[a-f0-9]{12}$/.test(id)) {
        projectId = ids.resolveProject(projectId);
        id = ids.resolveNote(projectId, id);
      }
      const note = readNote(projectId, id);
      setSetting(`last-note:${projectId}`, note.id);
      return note;
    },
    /** @param {import('../../shared/save-note').SaveNote} request */
    saveNote(request) {
      return transaction(() => saveNote(request));
    },
    importNote(projectId, title, markdown) {
      return transaction(() => {
        const note = createNote(projectId, title, markdown);
        setSetting('last-project', projectId);
        setSetting(`last-note:${projectId}`, note.id);
        return note;
      });
    },
  };
}

module.exports = {
  openLibrary,
  isMarkdown,
  readMarkdown,
  parseFrontMatter,
  parseTags,
  markdownBody,
  explorerExcerpt,
  explorerTemplate,
};
