const { dirname } = require('node:path');
const { readFileSync, writeFileSync, renameSync, rmSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { httpLibrary, serverOrigin } = require('./http-library.cjs');
const { responses } = require('./ipc-schemas.js');

// Only the main process can resolve saved credentials. Pin them to one origin.
class LibraryConnection {
  constructor(file, vault, env, connect = httpLibrary) {
    this.file = file;
    this.vault = vault;
    this.env = env;
    this.connect = connect;
    this.client = undefined;
    this.sessionToken = '';
    this.config = {
      remote: true,
      url: env.FEDER_LIBRARY_URL ?? 'http://127.0.0.1:3131',
      encrypted: '',
    };
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (saved.remote === true && typeof saved.url === 'string') {
        this.announced = true;
        if (saved.url) this.config = saved;
      }
    } catch {
      // A missing or unreadable profile can be repaired from Settings.
    }
  }

  announce() {
    // MCP rechecks this flag even after the desktop exits. An empty URL
    // leaves environment-only configuration free to change between launches.
    if (!this.announced) writeProfile(this.file, { remote: true, url: '' });
  }

  secure() {
    try {
      return (
        this.vault.isEncryptionAvailable() &&
        (process.platform !== 'linux' || this.vault.getSelectedStorageBackend() !== 'basic_text')
      );
    } catch {
      return false;
    }
  }
  envToken(url) {
    try {
      return serverOrigin(this.env.FEDER_LIBRARY_URL) === url ? this.env.FEDER_TOKEN : '';
    } catch {
      return '';
    }
  }
  status() {
    const { remote, url, encrypted } = this.config;
    let origin = '';
    try {
      origin = serverOrigin(url);
    } catch {
      /* Allow recovery from Settings. */
    }
    return {
      remote,
      url: origin,
      hasToken: !!(origin && (this.sessionToken || encrypted || this.envToken(origin))),
      secure: this.secure(),
    };
  }
  credential(origin) {
    if (origin !== serverOrigin(this.config.url)) throw Error('Enter a token for the new server');
    if (this.sessionToken) return this.sessionToken;
    if (this.config.encrypted) {
      if (!this.secure()) throw Error('Keyring unavailable');
      const data = JSON.parse(
        this.vault.decryptString(Buffer.from(this.config.encrypted, 'base64')),
      );
      if (data.origin !== origin) throw Error('Wrong server');
      return data.token;
    }
    return this.envToken(origin);
  }
  current() {
    if (!this.client) {
      const origin = serverOrigin(this.config.url);
      const token = this.credential(origin);
      if (!token) throw Error('Missing library token');
      this.client = this.connect(origin, token, dirname(this.file));
    }
    return this.client;
  }
  async select(choice) {
    if (this.busy) throw Error('Already switching');
    this.busy = true;
    try {
      if (!choice.remote) throw Error('A server is required');
      const origin = serverOrigin(choice.url);
      const token = choice.token.trim() || this.credential(origin);
      if (!token) throw Error('Missing token');
      const candidate = this.connect(origin, token, dirname(this.file));
      const projects = responses['get-projects'].parse(await candidate.getProjects());
      if (!projects.projects.some((p) => p.id === projects.lastProjectId))
        throw Error('No accessible project');
      const next = { remote: true, url: origin };
      let sessionToken = '';
      if (token !== this.envToken(origin)) {
        if (this.secure()) {
          next.encrypted = this.vault
            .encryptString(JSON.stringify({ origin, token }))
            .toString('base64');
        } else {
          sessionToken = token;
        }
      }
      writeProfile(this.file, next);
      this.config = next;
      this.client = candidate;
      this.sessionToken = sessionToken;
    } finally {
      this.busy = false;
    }
  }
}
function writeProfile(file, data) {
  const temp = file + '.' + randomUUID();
  try {
    writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

module.exports = { LibraryConnection, writeProfile };
