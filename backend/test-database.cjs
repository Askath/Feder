const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

async function database(t) {
  if (!process.env.TEST_DATABASE_URL) throw Error('Provide a disposable TEST_DATABASE_URL');
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    options: '-c search_path=' + schema,
  });
  await pool.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    await pool.end();
  });
  return pool;
}

module.exports = database;
