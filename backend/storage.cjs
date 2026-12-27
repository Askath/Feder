const { readFileSync, constants } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID, randomBytes } = require('node:crypto');
const { withIdentity } = require('../electron/storage/identity.cjs');
const {
  parseFrontMatter,
  parseTags,
  markdownBody,
  explorerExcerpt,
} = require('../electron/storage/notes.cjs');
const { attachmentDestinations } = require('../electron/storage/attachment-markdown.cjs');
const publicId = (prefix) => prefix + randomBytes(6).toString('hex');
const fields =
  'id,project AS "projectId",coalesce(folder,project) AS "notebookId",title,revision,updated_at::float8 AS "updatedAt",tags';
function terms(text) {
  return (
    text
      .normalize('NFD')
      .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
      .normalize('NFC')
      .toLowerCase()
      .match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []
  );
}
function metadata(markdown) {
  const doc = parseFrontMatter(markdown);
  return [parseTags(doc), doc?.get('template') === 'yes', terms(markdownBody(markdown)).join(' ')];
}
async function insert(db, n) {
  return (
    await db.query(
      `INSERT INTO notes VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,to_tsvector('simple',$12)) RETURNING ${fields},markdown`,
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
      ],
    )
  ).rows[0];
}

async function initialize(db, source) {
  await db.query(readFileSync(join(__dirname, '001-library.sql'), 'utf8'));
  if ((await db.query('SELECT 1 FROM state')).rowCount) {
    if (source) throw Error('Migrate only into an empty database');
    return;
  }
  if (!source) {
    await db.query(
      "INSERT INTO projects(id,name,public_id) VALUES('default','Default project',$1)",
      [publicId('p')],
    );
    await db.query("INSERT INTO state(active) VALUES('default')");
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
      await db.query('INSERT INTO projects VALUES($1,$2,$3,$4,$5)', [
        p.id,
        p.public_id,
        p.name,
        setting('explorer-sort:' + p.id) ?? 'recent',
        setting('last-note:' + p.id),
      ]);
    await db.query('INSERT INTO state(active) VALUES ($1)', [setting('last-project') ?? 'default']);
    for (const f of rows('notebooks'))
      if (f.project_id !== f.id)
        await db.query('INSERT INTO folders VALUES($1,$2,$3,$4)', [
          f.project_id,
          f.id,
          f.name,
          f.parent_id,
        ]);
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
  const visible = await query(
    'SELECT id,name FROM projects WHERE ($1::text[] IS NULL OR id=ANY($1)) ORDER BY name',
    allowed,
  );
  const ids = visible.map((p) => p.id);
  // A restricted token can only read or modify its assigned projects.
  if (method === 'getProjects') {
    const active = await one('SELECT active FROM state');
    const lastProjectId = ids.includes(active.active) ? active.active : ids[0];
    const { last_note: lastNoteId } = await one(
      'SELECT last_note FROM projects WHERE id=$1',
      lastProjectId,
    );
    return { projects: visible, lastProjectId, lastNoteId };
  }
  if (method === 'libraryVersion') return (await one('SELECT version::text FROM state')).version;
  if (method === 'listTemplates')
    return query(
      `SELECT ${fields},(SELECT name FROM projects WHERE id=notes.project) AS project FROM notes WHERE template AND project=ANY($1) ORDER BY title`,
      ids,
    );
  if (method === 'readTemplate')
    return markdownBody(
      (await one('SELECT markdown FROM notes WHERE template AND id=$1 AND project=ANY($2)', a, ids))
        .markdown,
    );
  if (
    [
      'saveNote',
      'importNote',
      'moveNote',
      'copyNote',
      'createFolder',
      'createProject',
      'setExplorerSort',
    ].includes(method)
  )
    await query('UPDATE state SET version=version+1');
  if (method === 'createProject') {
    if (allowed || !a.trim()) throw Error('Unavailable');
    const p = await one(
      'INSERT INTO projects(id,name,public_id) VALUES($1,$2,$3) RETURNING id,name',
      randomUUID(),
      a.trim(),
      publicId('p'),
    );
    await query('UPDATE state SET active=$1', p.id);
    return p;
  }
  if (!ids.includes(project)) throw Error('Unavailable');
  const note = async (id) =>
    one(`SELECT ${fields},markdown FROM notes WHERE project=$1 AND id=$2`, project, id);
  const remember = (id) => query('UPDATE projects SET last_note=$2 WHERE id=$1', project, id);
  switch (method) {
    case 'openProject':
    case 'getExplorer': {
      if (method === 'openProject') await query('UPDATE state SET active=$1', a);
      const rows = await query(
        `SELECT ${fields},template AS "isTemplate",left(markdown,512) AS excerpt FROM notes WHERE project=$1 ORDER BY updated_at DESC,title,id`,
        a,
      );
      return {
        notes: rows.map((row) => ({ ...row, excerpt: explorerExcerpt(row.excerpt) })),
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
        'INSERT INTO folders VALUES($1,$2,$3,$4) RETURNING id,name,parent AS "parentId"',
        a,
        randomUUID(),
        b.trim(),
        c,
      );
    case 'moveNote':
      await one('UPDATE notes SET folder=$3 WHERE project=$1 AND id=$2 RETURNING id', a, b, c);
      return;
    case 'openNote':
      await remember(b);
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
    case 'searchNoteBodies': {
      const expression = terms(a.query)
        .map((t) => t + ':*')
        .join(' & ');
      if (!expression) return [];
      return query(
        `SELECT id AS "noteId" FROM notes,to_tsquery('simple',$2) q WHERE project=$1 AND body @@ q ORDER BY ts_rank_cd(body,q) DESC,id`,
        project,
        expression,
      );
    }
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
        return one(
          `UPDATE notes SET title=$3,markdown=$4,updated_at=$5,revision=revision+1,tags=$6,template=$7,body=to_tsvector('simple',$8) WHERE project=$1 AND id=$2 RETURNING ${fields},markdown`,
          project,
          a.noteId,
          title,
          markdown,
          timestamp,
          ...metadata(markdown),
        );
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
        for (const ref of attachmentDestinations(markdown).sort((x, y) => y.from - x.from)) {
          if (!images.has(ref.id)) images.set(ref.id, randomUUID());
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
      await remember(id);
      if (method === 'importNote') await query('UPDATE state SET active=$1', project);
      return created;
    }
    default:
      throw Error('Unavailable');
  }
}
module.exports = { initialize, perform };
