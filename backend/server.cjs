const { CreationChanged } = require('../electron/main/creation-changed.cjs');
const { createOnce } = require('./receipts.cjs');
const { createServer } = require('node:http');
const { timingSafeEqual } = require('node:crypto');
const { excerpts } = require('../electron/main/project-excerpts.cjs');
const { Pool } = require('pg');
const { initialize, perform } = require('./storage.cjs');
const { requests } = require('../electron/main/ipc-schemas.js');
const { methods, creates } = require('../electron/main/http-library.cjs');
const { validateImage } = require('../electron/storage/image-validation.cjs');
async function transaction(pool, operation) {
  const db = await pool.connect();
  let discard = false;
  try {
    await db.query('BEGIN');
    const result = await operation(db);
    discard = true;
    await db.query('COMMIT');
    discard = false;
    return result;
  } catch (error) {
    // A failed COMMIT acknowledgement does not tell us whether it committed.
    // Discard the connection and let the next attempt consult the receipt.
    if (discard) throw new Error('Commit uncertain', { cause: error });
    try {
      await db.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    db.release(discard);
  }
}

async function createBackend(pool, token, source, scopedTokens = {}) {
  if (!token || token.length < 32) throw Error('Set a high-entropy owner token (32+ characters)');
  const grants = Object.entries(scopedTokens);
  for (const [secret, allowed] of grants) {
    if (
      secret.length < 32 ||
      secret === token ||
      !Array.isArray(allowed) ||
      allowed.some((id) => typeof id !== 'string')
    )
      throw Error('Invalid project grant');
  }
  grants.unshift([token, null]);
  await transaction(pool, (db) => initialize(db, source));
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const credential = Buffer.from(req.headers.authorization ?? '');
    const grant = grants.find(([secret]) => {
      const expected = Buffer.from('Bearer ' + secret);
      return expected.length === credential.length && timingSafeEqual(expected, credential);
    });
    if (!grant || req.method !== 'POST' || req.url !== '/library') return res.writeHead(403).end();
    let executing = false;
    try {
      let size = 0;
      const parts = [];
      for await (const part of req) {
        size += part.length;
        if (size > 30 * 1024 * 1024) return res.writeHead(413).end();
        parts.push(part);
      }
      const { method, args, operationId } = JSON.parse(Buffer.concat(parts).toString('utf8'));
      if (method === 'projectExcerpts') {
        const [project, terms, options] = args;
        requests['get-explorer'].parse([project]);
        if (
          args.length !== 3 ||
          !Array.isArray(terms) ||
          terms.length > 12 ||
          !terms.every(
            (word) =>
              typeof word === 'string' && word.length <= 15000 && /^[\p{L}\p{N}]+$/u.test(word),
          ) ||
          typeof options?.local !== 'boolean' ||
          (options.completion?.noteId != null && typeof options.completion.noteId !== 'string')
        )
          throw Error('Invalid search');
        const controller = new AbortController();
        res.on('close', () => controller.abort());
        const result = await transaction(pool, async (db) => {
          const run = (name, args) => perform(db, name, args, grant[1]);
          const library = {
            listNotes: async (id) => (await run('getExplorer', [id])).notes,
            searchNoteBodies: (query) => run('searchNoteBodies', [query]),
            readNote: (id, note) => run('changedNote', [id, note, 0]),
          };
          return excerpts(library, project, terms, {
            local: options.local,
            completion: options.completion,
            signal: controller.signal,
          });
        });
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ result }));
      }
      if (!methods.includes(method)) throw Error('Unknown method');
      const channel = method.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
      let params;
      if (method === 'importNote') {
        params = requests['save-note'].parse(args);
        if (params[0].noteId) throw Error('Expected a new note');
      } else if (method === 'addImage') {
        const [project, note, encoded] = args;
        requests['place-image'].parse([project, note]);
        const bytes = Buffer.from(encoded, 'base64');
        params = [project, note, bytes, validateImage(bytes)];
      } else if (method === 'changedNote' && args[2] === 0) {
        params = [...requests['open-note'].parse(args.slice(0, 2)), 0];
      } else params = requests[channel].parse(args);
      if (
        operationId !== undefined &&
        (!creates(method, params) ||
          typeof operationId !== 'string' ||
          !/^[a-f0-9-]{36}$/.test(operationId))
      )
        throw Error('Invalid operation');
      executing = true;
      const result = await transaction(pool, (db) =>
        operationId
          ? createOnce(db, operationId, method, params, grant)
          : perform(db, method, params, grant[1]),
      );
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ result }));
    } catch (error) {
      if (error instanceof CreationChanged)
        return res
          .writeHead(409, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ createdId: error.createdId }));
      if (error.message === 'Conflict') return res.writeHead(409).end();
      const rejected =
        !executing ||
        error.code?.startsWith('23') ||
        ['Unavailable', 'Missing title', 'Missing name', 'Invalid operation'].includes(
          error.message,
        );
      res.writeHead(rejected ? 400 : 503).end();
    }
  });
}

if (require.main === module) {
  const { DATABASE_URL, FEDER_TOKEN, FEDER_MIGRATE_FROM, FEDER_GRANTS, PORT } = process.env;
  if (!DATABASE_URL) throw Error('Set DATABASE_URL');
  createBackend(
    new Pool({ connectionString: DATABASE_URL }),
    FEDER_TOKEN,
    FEDER_MIGRATE_FROM,
    JSON.parse(FEDER_GRANTS ?? '{}'),
  ).then((server) => server.listen(Number(PORT ?? 3131), '127.0.0.1'));
}
module.exports = { createBackend };
