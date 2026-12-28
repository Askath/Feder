const { Worker, parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

function searchTerms(query) {
  return query.normalize('NFC').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];
}

function bodyMatchExpression(query) {
  return searchTerms(query)
    .map((term) => `"${term}"*`)
    .join(' AND ');
}

// FTS5 stores one big-endian base-128 varint per column in %_docsize.
// Sum the indexed title and body sizes without fetching the Markdown.
function tokenCount(bytes) {
  let total = 0;
  let value = 0;
  for (const byte of bytes) {
    value = value * 128 + (byte & 127);
    if (byte < 128) {
      total += value;
      value = 0;
    }
  }
  return total;
}

// Use FTS5 itself for case folding and diacritics. Isolate the query index:
// even TEMP writes on the main connection would invalidate libraryVersion().
function prefixes(query) {
  const tokenizer = new DatabaseSync(':memory:');
  try {
    tokenizer.exec(`
      CREATE VIRTUAL TABLE input USING fts5(text);
      CREATE VIRTUAL TABLE tokens USING fts5vocab(input,row);
    `);
    tokenizer.prepare('INSERT INTO input VALUES (?)').run(searchTerms(query).join(' '));
    return tokenizer.prepare('SELECT json_group_array(term) AS terms FROM tokens').get().terms;
  } finally {
    tokenizer.close();
  }
}

const initialized = new WeakSet();
function rankingParams(db, projectId, query, match) {
  if (!initialized.has(db)) {
    db.exec('CREATE VIRTUAL TABLE temp.postings USING fts5vocab(main,notes_fts,instance)');
    db.function('feder_token_count', { deterministic: true }, tokenCount);
    db.function('feder_log', { deterministic: true }, (x) => Math.log(x));
    initialized.add(db);
  }
  return [match, projectId, prefixes(query)];
}

// Native FTS5 rank includes every project in the library. Compute the same
// BM25 weights using project metadata and only the queried posting ranges.
// CROSS JOIN keeps each prefix on the outside of the vocabulary range scan.
// Read only c0 (the unindexed note ID) from FTS5's %_content table. A full
// scan of the virtual table itself may also fetch titles and Markdown.
const rankedHits = `
  WITH candidates AS MATERIALIZED (
    SELECT rowid AS candidate FROM notes_fts WHERE notes_fts.markdown MATCH ?
  ), project AS MATERIALIZED (
    SELECT f.id AS hitRowId, f.c0 AS note_id, feder_token_count(s.sz) AS tokens
    FROM notes_fts_content f JOIN notes_fts_docsize s ON s.id=f.id
    JOIN notes n ON n.id=f.c0 WHERE n.project_id=? AND NOT n.archived AND EXISTS (SELECT 1 FROM candidates)
  ), corpus AS (
    SELECT count(*) AS size, avg(tokens) AS average FROM project
  ), prefixes AS MATERIALIZED (
    SELECT value AS term FROM json_each(?)
  ), frequencies AS (
    SELECT v.doc, p.term, count(*) AS freq, count(*) OVER(PARTITION BY p.term) AS documents
    FROM prefixes p CROSS JOIN temp.postings v
    JOIN project ON hitRowId=v.doc
    WHERE v.col='markdown' AND v.term>=p.term AND v.term<p.term||char(1114111)
    GROUP BY v.doc,p.term
  )
  SELECT note_id,hitRowId,-sum(
    max(0.000001, feder_log((size-documents+0.5)/(documents+0.5))) *
    (2.2*freq)/(freq+1.2*(0.25+0.75*tokens/average))
  ) AS relevance
  FROM frequencies JOIN project ON hitRowId=doc CROSS JOIN corpus
  WHERE hitRowId IN (SELECT candidate FROM candidates)
  GROUP BY hitRowId
  HAVING count(*)=(SELECT count(*) FROM prefixes)
`;

function searchBodies(db, projectId, query) {
  const match = bodyMatchExpression(query);
  if (!match) return [];
  const params = rankingParams(db, projectId, query, match);
  return db
    .prepare(rankedHits + ' ORDER BY relevance, note_id')
    .all(...params)
    .map(({ note_id }) => ({ noteId: note_id }));
}

if (parentPort && workerData?.searchDatabase) {
  const db = new DatabaseSync(workerData.searchDatabase, { readOnly: true });
  parentPort.on('message', ({ projectId, query }) => {
    try {
      parentPort.postMessage(searchBodies(db, projectId, query));
    } catch {
      parentPort.postMessage(null);
    }
  });
}

function startSearchWorker(filename) {
  const worker = new Worker(__filename, { workerData: { searchDatabase: filename } });
  // The worker runs synchronous statements in message order.
  const pending = [];
  let stopped = false;
  worker.on('message', (rows) => {
    const { resolve, reject } = pending.shift();
    if (rows) resolve(rows);
    else reject(new Error('Body search failed'));
  });
  function stop() {
    stopped = true;
    for (const { reject } of pending.splice(0)) reject(new Error('Search worker stopped'));
  }
  worker.on('error', stop);
  worker.on('exit', stop);
  return {
    search(projectId, query) {
      return new Promise((resolve, reject) => {
        if (stopped) throw new Error('Search worker stopped');
        worker.postMessage({ projectId, query });
        pending.push({ resolve, reject });
      });
    },
    close() {
      return worker.terminate();
    },
  };
}

module.exports = {
  bodyMatchExpression,
  rankedHits,
  rankingParams,
  searchBodies,
  startSearchWorker,
};
