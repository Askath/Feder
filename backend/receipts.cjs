const { createHash } = require('node:crypto');
const { CreationChanged } = require('../electron/main/creation-changed.cjs');
const { perform } = require('./storage.cjs');

class ReceiptDenied extends Error {}

function fingerprintFor(identity, method, params) {
  const hash = createHash('sha256').update(JSON.stringify(identity));
  if (method === 'addImage') {
    // Hash raw image bytes directly, without expanding a 20 MiB Buffer to JSON.
    hash.update(JSON.stringify(params.slice(0, 2))).update(params[2]);
  } else hash.update(JSON.stringify(params));
  return hash.digest('hex');
}

// Claim and complete the operation in the same transaction as the mutation.
// ON CONFLICT waits for a concurrent first attempt to commit or roll back.
async function createOnce(db, operationId, method, params, grant) {
  const [token, allowed] = grant;
  const projectId = typeof params[0] === 'string' ? params[0] : params[0].projectId;
  // Authorize each attempt, including replays that only return a folder or
  // image ID. Adding or reordering unrelated grants cannot change identity.
  if (allowed && (method === 'createProject' || !allowed.includes(projectId)))
    throw new ReceiptDenied();
  const fingerprint = fingerprintFor([token, method], method, params);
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
  } = await db.query('SELECT resource,fingerprint FROM creation_receipts WHERE id=$1', [
    operationId,
  ]);
  if (receipt.fingerprint !== fingerprint) {
    // Older fingerprints authenticated the complete, ordered grant list.
    // Upgrade only on exact proof. Otherwise keep the client's operation
    // pending so restoring its original grant can still recover the result.
    const legacy = fingerprintFor([token, allowed, method], method, params);
    if (receipt.fingerprint !== legacy) throw new ReceiptDenied();
    await db.query('UPDATE creation_receipts SET fingerprint=$2 WHERE id=$1', [
      operationId,
      fingerprint,
    ]);
  }
  const id = receipt.resource;
  if (method === 'addImage') return id;
  if (method === 'createProject') return { id, name: params[0].trim().normalize('NFC') };
  if (method === 'createFolder')
    return { id, name: params[1].trim().normalize('NFC'), parentId: params[2] };
  const note = await perform(db, 'openNote', [projectId, id], allowed);
  // Import opens the latest saved note. A save or copy still owns an editor
  // draft which must not be silently replaced by the other client's changes.
  if (note.revision !== 1 && method !== 'importNote') throw new CreationChanged(id);
  return note;
}
module.exports = { createOnce, ReceiptDenied };
