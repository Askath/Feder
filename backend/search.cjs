const { markdownBody } = require('../electron/storage/markdown.cjs');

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

// Build positional tsvectors from the same punctuation-free tokens as the
// query. At most 256 positions per chunk also bounds the worst case (256
// distinct 2046-byte words plus offsets) well below PostgreSQL's 1 MiB limit.
async function indexBody(db, { id, title, markdown }) {
  const tokens = terms(markdownBody(markdown));
  const chunks = [];
  const long = [];
  let entries = [];
  for (const word of tokens) {
    if (Buffer.byteLength(word) > 2046) {
      long.push(word);
      continue;
    }
    entries.push(word + ':' + (entries.length + 1));
    if (entries.length === 256) {
      chunks.push(entries.join(' '));
      entries = [];
    }
  }
  if (entries.length) chunks.push(entries.join(' '));
  await db.query('UPDATE notes SET token_count=$2 WHERE id=$1', [
    id,
    tokens.length + terms(title).length,
  ]);
  if (chunks.length)
    await db.query(
      'INSERT INTO note_search(note,body) SELECT $1,chunk::tsvector FROM unnest($2::text[]) chunk',
      [id, chunks],
    );
  if (long.length)
    await db.query(
      'INSERT INTO long_words(note,word) SELECT $1,word FROM unnest($2::text[]) word',
      [id, long],
    );
}

module.exports = { indexBody };
