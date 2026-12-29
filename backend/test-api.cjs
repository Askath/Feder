const { once } = require('node:events');
const { spawn, execFileSync } = require('node:child_process');
const { createServer } = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
let built = false;
async function startApi(t, pool, owner, grants = {}) {
  if (!built) {
    execFileSync('cargo', ['build', '--locked', '--manifest-path', __dirname + '/Cargo.toml'], {
      env: { ...process.env, SQLX_OFFLINE: 'true' },
    });
    built = true;
  }
  const url = new URL(process.env.TEST_DATABASE_URL);
  const schema = (await pool.query('SELECT current_schema() AS name')).rows[0].name;
  url.searchParams.set('options', '-csearch_path=' + schema);
  const port = createServer().listen(0, '127.0.0.1');
  await once(port, 'listening');
  const bind = '127.0.0.1:' + port.address().port;
  port.close();
  const child = spawn(__dirname + '/target/debug/feder-api', [], {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: url.href,
      FEDER_TOKEN: owner,
      FEDER_GRANTS: JSON.stringify(grants),
      FEDER_BIND: bind,
      TOKIO_WORKER_THREADS: '1',
    },
  });
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode && child.kill()) await once(child, 'exit');
  });
  const origin = 'http://' + bind;
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    if (await fetch(origin).catch(() => null)) return origin;
    await delay(30);
  }
  throw Error('Rust startup failed');
}

module.exports = startApi;
