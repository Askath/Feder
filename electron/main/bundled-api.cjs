const { createHash, createHmac, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const origin = 'http://127.0.0.1:3132';
const secret = () => randomBytes(32).toString('hex');

function deviceProfile({ mode, url, ca, projects }, previous) {
  const db = new URL(url);
  if (
    !['local', 'supabase'].includes(mode) ||
    !['postgres:', 'postgresql:'].includes(db.protocol) ||
    !db.hostname ||
    !db.username ||
    db.pathname.length < 2
  )
    throw Error('Invalid database');
  const id = createHash('sha256')
    .update(JSON.stringify([mode, db.host, db.pathname, db.username]))
    .digest('hex');
  // Keep retry identities in the encrypted profile, including pre-upgrade owners.
  const owners = { ...previous?.owners };
  if (previous) owners[previous.id] = previous.owner;
  const owner = owners[id] ?? secret();
  delete owners[id];
  return {
    mode,
    url,
    ca,
    projects: projects ?? ['default'],
    id,
    owner,
    owners,
    mcp: secret(),
    control: secret(),
  };
}

async function verifyApi(address, control) {
  const nonce = secret();
  const response = await fetch(address + '/instance/' + nonce, {
    redirect: 'error',
    signal: AbortSignal.timeout(1500),
  });
  if (
    !response.ok ||
    (await response.text()) !== createHmac('sha256', control).update(nonce).digest('hex')
  )
    throw Error('Unrecognized local server');
}

function refused(error) {
  return error.cause?.code === 'ECONNREFUSED';
}

async function stopApi(profile, address = origin) {
  if (!profile) return;
  try {
    await verifyApi(address, profile.control);
    const response = await fetch(address + '/stop', {
      method: 'POST',
      body: profile.control,
      redirect: 'error',
      signal: AbortSignal.timeout(35000),
    });
    if (response.status !== 202) throw Error('Could not stop API');
    for (let i = 0; i < 100; i++) {
      await delay(50);
      await verifyApi(address, profile.control);
    }
    throw Error('API still running');
  } catch (error) {
    if (!refused(error)) throw error;
  }
}

function executable() {
  const { app } = require('electron');
  const name = process.platform === 'win32' ? 'feder-api.exe' : 'feder-api';
  return app?.isPackaged
    ? join(process.resourcesPath, 'bin', name)
    : join(__dirname, '../../backend/target/debug', name);
}

async function startApi(profile, address = origin, binary) {
  try {
    await verifyApi(address, profile.control);
    return;
  } catch (error) {
    if (!refused(error)) throw error;
  }
  const child = spawn(binary ?? executable(), [], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
      FEDER_DATABASE_MODE: profile.mode,
      DATABASE_URL: profile.url,
      FEDER_TOKEN: profile.owner,
      FEDER_API_CONTROL: profile.control,
      FEDER_API_PORT: new URL(address).port,
      FEDER_GRANTS: JSON.stringify({ [profile.mcp]: profile.projects }),
      ...(profile.mode === 'supabase' && profile.ca ? { FEDER_DATABASE_CA: profile.ca } : {}),
    },
  });
  let failed = false;
  child.once('error', () => {
    failed = true;
  });
  child.unref();
  try {
    for (let i = 0; i < 330 && !failed && child.exitCode === null; i++) {
      await delay(100);
      try {
        await verifyApi(address, profile.control);
        return;
      } catch (error) {
        if (!refused(error)) throw error;
      }
    }
    throw Error('Bundled API unavailable');
  } catch (error) {
    if (child.pid && child.exitCode === null) child.kill();
    throw error;
  }
}

module.exports = { origin, deviceProfile, startApi, stopApi, verifyApi };
