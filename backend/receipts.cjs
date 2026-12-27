const { createHash } = require('node:crypto');
const { CreationChanged } = require('../electron/main/creation-changed.cjs');
const { perform } = require('./storage.cjs');

// Claim and complete the operation in the same transaction as the mutation.
// ON CONFLICT waits for a concurrent first attempt to commit or roll back.
async function createOnce(db, operationId, method, params, grant) {
  const [token, allowed] = grant;
  const hash = createHash('sha256').update(JSON.stringify([token, allowed, method]));
  if (method === 'addImage') {
    // Hash raw image bytes directly, without expanding a 20 MiB Buffer to JSON.
    hash.update(JSON.stringify(params.slice(0, 2))).update(params[2]);
  } else hash.update(JSON.stringify(params));
  const fingerprint = hash.digest('hex');
  const claim = await db.query(
    'INSERT INTO creation_receipts(id,fingerprint) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [operationId, fingerprint],
  );
  if (claim.rowCount) {
    const result = await perform(db, method, params, allowed);
    // Keep only resource identifiers, never note text, images or tokens.
    await db.query('UPDATE creation_receipts SET resource=$2 WHERE id=$1', [
      operationId,
      method === 'addImage' ? result : result.id,
    ]);
    return result;
  }
  const {
    rows: [receipt],
  } = await db.query('SELECT resource FROM creation_receipts WHERE id=$1 AND fingerprint=$2', [
    operationId,
    fingerprint,
  ]);
  if (!receipt) throw Error('Invalid operation');
  const id = receipt.resource;
  if (method === 'addImage') return id;
  if (method === 'createProject') return { id, name: params[0].trim() };
  if (method === 'createFolder')
    return { id, name: params[1].trim().normalize('NFC'), parentId: params[2] };
  const projectId = method === 'copyNote' ? params[0] : params[0].projectId;
  const note = await perform(db, 'openNote', [projectId, id], allowed);
  // Import opens the latest saved note. A save or copy still owns an editor
  // draft which must not be silently replaced by the other client's changes.
  if (note.revision !== 1 && method !== 'importNote') throw new CreationChanged(id);
  return note;
}
module.exports = { createOnce };
