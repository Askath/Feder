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

module.exports = transaction;
