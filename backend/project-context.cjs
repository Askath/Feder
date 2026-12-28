const { excerptLimits, clipExcerpt } = require('../electron/main/project-excerpts.cjs');
const { prefixHits, terms } = require('./search.cjs');

// Score once per matching prefix even when a note spans many search chunks.
// Only the selected notes need Markdown. Limit the text returned by PostgreSQL
// too, since a single full document may be several MiB.
const contextQuery = `${prefixHits}, matches AS (
  SELECT id, count(DISTINCT term) AS score FROM hits GROUP BY id
), scored AS (
  SELECT n.id, n.title, n.updated_at, coalesce(m.score,0) +
    3 * (SELECT count(*) FROM unnest($3::text[]) word WHERE strpos(lower(n.title),word)>0) AS score
  FROM notes n LEFT JOIN matches m USING(id)
  WHERE n.project=$1 AND NOT n.archived AND n.id IS DISTINCT FROM $4
), chosen AS (
  SELECT * FROM scored WHERE NOT $5 OR score>0
  ORDER BY score DESC,updated_at DESC,title,id LIMIT $6
)
SELECT c.title, substring(n.markdown FROM
  greatest(1,least(length(n.markdown)-$7+1,coalesce(hit.position,1)-
    least($7/3,greatest(0,$7-hit.width))))
  FOR $7) AS text
FROM chosen c JOIN notes n ON n.id=c.id AND n.project=$1
LEFT JOIN LATERAL (
  SELECT strpos(lower(n.markdown),word) AS position, length(word) AS width
  FROM unnest($3::text[]) WITH ORDINALITY AS words(word,ord)
  WHERE strpos(lower(n.markdown),word)>0 ORDER BY ord LIMIT 1
) hit ON true
ORDER BY c.score DESC,c.updated_at DESC,c.title,c.id`;

async function projectContext(pool, db, project, words, options, signal) {
  signal.throwIfAborted();
  const limits = excerptLimits(options);
  // Bound the wait even when all pool connections are busy or the role
  // cannot cancel a query. Never queue cancellation behind this transaction.
  await db.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
  signal.throwIfAborted();
  let cancellation;
  const cancel = () => {
    if (pool.idleCount || pool.totalCount < pool.options.max) {
      cancellation = pool.query('SELECT pg_cancel_backend($1)', [db.processID]).catch(() => {});
    }
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const { rows } = await db.query(contextQuery, [
      project,
      [...new Set(words.flatMap(terms))],
      words.toSorted((a, b) => b.length - a.length),
      options.completion?.noteId ?? null,
      Boolean(options.completion),
      limits.count,
      limits.size,
    ]);
    signal.throwIfAborted();
    const results = [];
    let remaining = limits.total;
    for (const row of rows) {
      if (!remaining) break;
      // JS counts UTF-16 units while PostgreSQL counts characters.
      const text = clipExcerpt(row.text, words, Math.min(remaining, limits.size));
      results.push({ title: row.title.slice(0, limits.title), text });
      remaining -= text.length;
    }
    return results;
  } finally {
    signal.removeEventListener('abort', cancel);
    // Keep ownership until the cancellation finishes so it cannot target
    // the next borrower of this PostgreSQL session.
    await cancellation;
  }
}

module.exports = { projectContext };
