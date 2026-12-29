const { randomUUID } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { join, parse } = require('node:path');
const { initialize, insert } = require('./storage.cjs');
const database = require('./test-database.cjs');
const startApi = require('./test-api.cjs');
const { httpLibrary } = require('../electron/main/http-library.cjs');
const { parseFrontMatter } = require('../electron/storage/markdown.cjs');

module.exports = async function desktopFixture(after) {
  const t = { after };
  const pool = await database(t);
  const templates = join(__dirname, '../electron/storage/templates');
  const notes = [...require('../electron/storage/sample-notes.cjs')];
  for (const file of readdirSync(templates)
    .filter((f) => f.endsWith('.md'))
    .sort()) {
    const markdown = readFileSync(join(templates, file), 'utf8');
    notes.push({
      id: 'template-' + parse(file).name,
      title: parseFrontMatter(markdown).get('title'),
      markdown,
    });
  }
  await require('./transaction.cjs')(pool, async (db) => {
    await initialize(db);
    const now = Date.now();
    for (const [index, note] of notes.entries())
      await insert(db, {
        ...note,
        project_id: 'default',
        notebook_id: 'default',
        public_id: 'n' + randomUUID().replaceAll('-', '').slice(0, 12),
        revision: 1,
        created_at: now - index,
        updated_at: now - index,
      });
  });
  const token = randomUUID();
  const scopedToken = randomUUID();
  const url = await startApi(t, pool, token, { [scopedToken]: ['default'] });
  const client = httpLibrary(url, token);
  return {
    scopedToken,
    client,
    url,
    token,
    async removeImage(id) {
      await pool.query('DELETE FROM images WHERE id = $1', [id]);
    },
    async setWritesUnavailable(value) {
      await pool.query(
        value
          ? 'ALTER TABLE creation_receipts RENAME TO offline_receipts'
          : 'ALTER TABLE offline_receipts RENAME TO creation_receipts',
      );
    },
  };
};
