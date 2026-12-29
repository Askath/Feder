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
async function indexBody(db, { id, title, markdown }, { replace = false } = {}) {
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
  if (replace) {
    await db.query('DELETE FROM note_search WHERE note=$1', [id]);
    await db.query('DELETE FROM long_words WHERE note=$1', [id]);
  }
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

// The AI selector counts distinct matching terms. Body search scores all occurrences.
const prefixHits = `WITH prefixes AS (
     SELECT term, CASE WHEN octet_length(term)<=2046 THEN (term || ':*')::tsquery END AS q
     FROM unnest($2::text[]) term
   ), hits AS (
     SELECT n.id,p.term, round(ts_rank_cd(c.body,p.q)*10) AS occurrences
     FROM prefixes p JOIN note_search c ON c.body @@ p.q
     JOIN notes n ON n.id=c.note WHERE n.project=$1 AND NOT n.archived
     UNION ALL
     SELECT n.id,p.term,1
     FROM prefixes p JOIN long_words w ON starts_with(w.word,p.term)
     JOIN notes n ON n.id=w.note WHERE n.project=$1 AND NOT n.archived
   )`;

// Score full notes, never individual chunks. For a single prefix, ts_rank_cd
// gives each matching position weight 0.1. Recover the frequency, aggregate
// across chunks, then apply FTS5's BM25 constants within the requested project.
async function searchBodies(db, project, query) {
  const prefixes = [...new Set(terms(query))];
  if (!prefixes.length) return [];
  const result = await db.query(
    `${prefixHits}, frequencies AS (
     SELECT id,term,sum(occurrences) AS freq, count(*) OVER(PARTITION BY term) AS documents
     FROM hits GROUP BY id,term
   ), corpus AS (
     SELECT count(*) AS size, avg(token_count)::float8 AS average FROM notes WHERE project=$1 AND NOT archived
   )
   SELECT f.id AS "noteId"
   FROM frequencies f JOIN notes n ON n.id=f.id CROSS JOIN corpus
   GROUP BY f.id
   HAVING count(*)=cardinality($2::text[])
   ORDER BY sum(
     greatest(0.000001, ln((size-documents+0.5)/(documents+0.5))) *
     (2.2*freq)/(freq+1.2*(0.25+0.75*n.token_count/average))
   ) DESC, f.id
 `,
    [project, prefixes],
  );
  return result.rows;
}
module.exports = { indexBody, searchBodies, prefixHits, terms };
