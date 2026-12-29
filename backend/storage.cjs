const { readFileSync, constants } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID, randomBytes } = require('node:crypto');
const { indexBody, searchBodies } = require('./search.cjs');
const { upgrade, folderKey } = require('./migrations.cjs');
const { withIdentity } = require('../electron/storage/identity.cjs');
const {
  parseFrontMatter,
  parseTags,
  markdownBody,
  explorerExcerpt,
  explorerTemplate,
} = require('../electron/storage/notes.cjs');
const { attachmentDestinations } = require('../electron/storage/attachment-markdown.cjs');
const publicId = (prefix) => prefix + randomBytes(6).toString('hex');
const fields =
  'id,project AS "projectId",coalesce(folder,project) AS "notebookId",title,revision,updated_at::float8 AS "updatedAt",tags';
function metadata(markdown) {
  const doc = parseFrontMatter(markdown);
  return [parseTags(doc), doc?.get('template') === 'yes'];
}
async function insert(db, n) {
  const note = (
    await db.query(
      `INSERT INTO notes(id,public_id,project,folder,title,markdown,revision,created_at,updated_at,tags,template,archived)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${fields},markdown`,
      [
        n.id,
        n.public_id,
        n.project_id,
        n.notebook_id === n.project_id ? null : n.notebook_id,
        n.title,
        n.markdown,
        n.revision,
        n.created_at,
        n.updated_at,
        ...metadata(n.markdown),
        Boolean(n.archived),
      ],
    )
  ).rows[0];
  await indexBody(db, note);
  return note;
}

async function initialize(db, source) {
  await upgrade(db);
  if ((await db.query('SELECT 1 FROM projects LIMIT 1')).rowCount) {
    if (source) throw Error('Migrate only into an empty database');
    return;
  }
  if (!source) {
    await db.query(
      "INSERT INTO projects(id,name,public_id) VALUES('default','Default project',$1)",
      [publicId('p')],
    );
    return;
  }
  const sqlite = new DatabaseSync(join(source, 'notes.sqlite'), { readOnly: true });
  try {
    sqlite.exec('BEGIN');
    const rows = (table) => sqlite.prepare('SELECT * FROM ' + table).iterate();
    const setting = (key) =>
      sqlite.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;
    if (sqlite.prepare('PRAGMA user_version').get().user_version !== 1)
      throw Error('Unsupported schema');
    for (const p of rows('projects'))
      await db.query('INSERT INTO projects(id,public_id,name,sort) VALUES($1,$2,$3,$4)', [
        p.id,
        p.public_id,
        p.name,
        setting('explorer-sort:' + p.id) ?? 'recent',
      ]);
    for (const f of rows('notebooks'))
      if (f.project_id !== f.id)
        await db.query(
          'INSERT INTO folders(project,id,name,parent,name_key) VALUES($1,$2,$3,$4,$5)',
          [f.project_id, f.id, f.name, f.parent_id, folderKey(f.name)],
        );
    for (const n of rows('notes')) await insert(db, n);
    if (sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE name='note_history'").get())
      for (const h of rows('note_history'))
        await db.query('INSERT INTO history VALUES($1,$2,$3,$4)', [
          h.note_id,
          h.revision,
          h.updated_at,
          h.markdown,
        ]);
    for (const i of rows('images')) {
      if (!/^[a-f0-9-]{36}$/.test(i.id)) throw Error('Invalid image');
      await db.query('INSERT INTO images VALUES($1,$2,$3,$4)', [
        i.id,
        i.note_id,
        i.mime,
        readFileSync(join(source, 'attachments', i.id), {
          flag: constants.O_RDONLY | constants.O_NOFOLLOW,
        }),
      ]);
    }
  } finally {
    sqlite.close();
  }
}

async function perform(db, method, args, allowed) {
  const query = async (sql, ...params) => (await db.query(sql, params)).rows;
  const one = async (...params) => {
    const row = (await query(...params))[0];
    if (!row) throw Error('Unavailable');
    return row;
  };
  const [a, b, c, d] = args;
  const project = typeof a === 'object' ? a.projectId : a;
  if (method === 'libraryVersion') {
    // Only changes to visible projects invalidate this client's explorer.
    const row = await one(
      `SELECT coalesce(json_agg(json_build_array(id,version) ORDER BY id)::text,'[]') AS version
      FROM projects WHERE $1::text[] IS NULL OR id=ANY($1)`,
      allowed,
    );
    return row.version;
  }
  if (method === 'getProjects') {
    const projects = await query(
      'SELECT id,name FROM projects WHERE $1::text[] IS NULL OR id=ANY($1) ORDER BY name,id',
      allowed,
    );
    if (!projects.length) throw Error('Unavailable');
    // New clients need a deterministic initial selection. Navigation stays local.
    return {
      projects,
      lastProjectId: projects.find((p) => p.id === 'default')?.id ?? projects[0].id,
      lastNoteId: null,
    };
  }
  if (method === 'listTemplates')
    return (
      await query(
        `SELECT ${fields},left(markdown,512) AS prefix,(SELECT name FROM projects WHERE id=notes.project) AS project FROM notes WHERE template AND NOT archived AND ($1::text[] IS NULL OR project=ANY($1)) ORDER BY title`,
        allowed,
      )
    ).map(({ prefix, ...row }) => ({ ...row, ...explorerTemplate(prefix) }));
  if (method === 'readTemplate')
    return markdownBody(
      (
        await one(
          'SELECT markdown FROM notes WHERE template AND NOT archived AND id=$1 AND ($2::text[] IS NULL OR project=ANY($2))',
          a,
          allowed,
        )
      ).markdown,
    );
  if (method === 'createProject') {
    if (allowed || !a.trim()) throw Error('Unavailable');
    return one(
      'INSERT INTO projects(id,name,public_id) VALUES($1,$2,$3) RETURNING id,name',
      randomUUID(),
      a.trim().normalize('NFC'),
      publicId('p'),
    );
  }
  if (method === 'openNote' && /^p[a-f0-9]{12}$/.test(a) && /^n[a-f0-9]{12}$/.test(b)) {
    return one(
      `SELECT ${fields},markdown FROM notes WHERE public_id=$2
       AND project=(SELECT id FROM projects WHERE public_id=$1)
       AND ($3::text[] IS NULL OR project=ANY($3))`,
      a,
      b,
      allowed,
    );
  }
  if (allowed && !allowed.includes(project)) throw Error('Unavailable');
  if (
    [
      'saveNote',
      'importNote',
      'moveNote',
      'changeNoteArchive',
      'copyNote',
      'createFolder',
      'setExplorerSort',
      'addImage',
    ].includes(method)
  ) {
    await one('UPDATE projects SET version=version+1 WHERE id=$1 RETURNING id', project);
  } else {
    await one('SELECT 1 FROM projects WHERE id=$1', project);
  }
  const note = async (id) =>
    one(`SELECT ${fields},markdown FROM notes WHERE project=$1 AND id=$2`, project, id);
  switch (method) {
    case 'openProject':
    case 'getExplorer': {
      const rows = await query(
        `SELECT ${fields},template AS "isTemplate",archived,left(markdown,512) AS excerpt FROM notes WHERE project=$1 ORDER BY updated_at DESC,title,id`,
        a,
      );
      return {
        notes: rows.map(({ archived, ...row }) => ({
          ...row,
          ...(archived ? { archived: true } : {}),
          ...explorerTemplate(row.excerpt),
          excerpt: explorerExcerpt(row.excerpt),
        })),
        folders: await query(
          'SELECT id,name,parent AS "parentId" FROM folders WHERE project=$1',
          a,
        ),
        sort: (await one('SELECT sort FROM projects WHERE id=$1', a)).sort,
      };
    }
    case 'setExplorerSort':
      await query('UPDATE projects SET sort=$2 WHERE id=$1', a, b);
      return;
    case 'createFolder':
      if (!b.trim()) throw Error('Missing name');
      return one(
        'INSERT INTO folders(project,id,name,parent,name_key) VALUES($1,$2,$3,$4,$5) RETURNING id,name,parent AS "parentId"',
        a,
        randomUUID(),
        b.trim().normalize('NFC'),
        c,
        folderKey(b),
      );
    case 'moveNote':
      await one('UPDATE notes SET folder=$3 WHERE project=$1 AND id=$2 RETURNING id', a, b, c);
      return;
    case 'changeNoteArchive': {
      const current = await one(
        'SELECT archived,revision FROM notes WHERE project=$1 AND id=$2 FOR UPDATE',
        a,
        b,
      );
      if (
        current.revision !== c ||
        !['archive', 'restore', 'delete'].includes(d) ||
        current.archived !== (d !== 'archive')
      )
        throw Error('Conflict');
      if (d === 'delete') {
        await query('DELETE FROM history WHERE note=$1', b);
        await query('DELETE FROM images WHERE note=$1', b);
        await query('DELETE FROM notes WHERE project=$1 AND id=$2', a, b);
      } else {
        await query(
          'UPDATE notes SET archived=$3,revision=revision+1 WHERE project=$1 AND id=$2',
          a,
          b,
          d === 'archive',
        );
      }
      return true;
    }
    case 'openNote':
      return note(b);
    case 'changedNote':
      return (
        (
          await query(
            `SELECT ${fields},markdown FROM notes WHERE project=$1 AND id=$2 AND revision>$3`,
            a,
            b,
            c,
          )
        )[0] ?? null
      );
    case 'noteHistory':
      await note(b);
      return query(
        'SELECT revision,updated_at::float8 AS "updatedAt" FROM history WHERE note=$1 ORDER BY revision DESC',
        b,
      );
    case 'readVersion':
      await note(b);
      return (await one('SELECT markdown FROM history WHERE note=$1 AND revision=$2', b, c))
        .markdown;
    case 'readImage':
      await note(b);
      return (
        (
          await query(
            "SELECT mime,encode(bytes,'base64') AS bytes FROM images WHERE note=$1 AND id=$2",
            b,
            c,
          )
        )[0] ?? null
      );
    case 'addImage':
      await note(b);
      return (
        await one('INSERT INTO images VALUES($1,$2,$3,$4) RETURNING id', randomUUID(), b, d, c)
      ).id;
    case 'searchNoteBodies':
      return searchBodies(db, project, a.query);
    case 'copyNote':
    case 'importNote':
    case 'saveNote': {
      const owner = (await one('SELECT public_id FROM projects WHERE id=$1', project)).public_id;
      if (a.noteId) {
        const previous = await one(
          'SELECT * FROM notes WHERE project=$1 AND id=$2 FOR UPDATE',
          project,
          a.noteId,
        );
        if (a.expectedRevision !== previous.revision) throw Error('Conflict');
        const markdown =
          a.markdown === undefined
            ? previous.markdown
            : withIdentity(a.markdown, owner, previous.public_id);
        const title = a.title?.trim() ?? previous.title;
        if (!title) throw Error('Missing title');
        if (markdown !== previous.markdown)
          await query(
            'INSERT INTO history VALUES ($1,$2,$3,$4)',
            previous.id,
            previous.revision,
            previous.updated_at,
            previous.markdown,
          );
        const timestamp =
          markdown === previous.markdown && title === previous.title
            ? previous.updated_at
            : Math.max(Number(previous.updated_at) + 1, Date.now());
        const updated = await one(
          `UPDATE notes SET title=$3,markdown=$4,updated_at=$5,revision=revision+1,tags=$6,template=$7 WHERE project=$1 AND id=$2 RETURNING ${fields},markdown`,
          project,
          a.noteId,
          title,
          markdown,
          timestamp,
          ...metadata(markdown),
        );
        if (markdown !== previous.markdown || title !== previous.title)
          await indexBody(db, updated, { replace: true });
        return updated;
      }
      const copy = method === 'copyNote';
      let markdown = copy ? d : a.markdown;
      const title = (copy ? c : a.title).trim();
      if (!title) throw Error('Missing title');
      const id = randomUUID();
      const pub = publicId('n');
      const now = Date.now();
      const images = new Map();
      if (copy) {
        await note(b);
        const refs = attachmentDestinations(markdown);
        const owned = await query(
          'SELECT id FROM images WHERE note=$1 AND id=ANY($2::text[])',
          b,
          refs.map((ref) => ref.id),
        );
        for (const image of owned) images.set(image.id, randomUUID());
        for (const ref of refs.sort((x, y) => y.from - x.from)) {
          if (!images.has(ref.id)) continue;
          markdown =
            markdown.slice(0, ref.from) +
            'attachment/' +
            images.get(ref.id) +
            markdown.slice(ref.to);
        }
      }
      const created = await insert(db, {
        id,
        public_id: pub,
        project_id: project,
        title,
        markdown: withIdentity(markdown, owner, pub),
        revision: 1,
        created_at: now,
        updated_at: now,
      });
      for (const [old, image] of images)
        await one(
          'INSERT INTO images SELECT $1,$2,mime,bytes FROM images WHERE id=$3 AND note=$4 RETURNING id',
          image,
          id,
          old,
          b,
        );
      return created;
    }
    default:
      throw Error('Unavailable');
  }
}
module.exports = { initialize, perform };
