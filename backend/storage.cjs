const { readFileSync } = require('node:fs');
const { indexBody } = require('./search.cjs');
const { upgrade } = require('./migrations.cjs');

const { parseFrontMatter, parseTags } = require('../electron/storage/markdown.cjs');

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

async function initialize(db) {
  await upgrade(db);
  await db.query(readFileSync(__dirname + '/new-library.sql', 'utf8'));
}

module.exports = { insert, initialize };
