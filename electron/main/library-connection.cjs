const { join, dirname } = require('node:path');
const { readFileSync, writeFileSync, renameSync, rmSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { httpLibrary } = require('./http-library.cjs');
const { responses } = require('./ipc-schemas.js');

function serverOrigin(value) {
  const url = new URL(value);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Invalid server address');
  return url.origin;
}

// Only the main process can resolve saved credentials. Pin them to one origin.
class LibraryConnection {
  constructor(file, vault, env, connect = httpLibrary) {
    this.file = file;
    this.vault = vault;
    this.env = env;
    this.connect = connect;
    this.client = undefined;
    this.sessionToken = '';
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof saved.remote !== 'boolean' || typeof saved.url !== 'string')
        throw Error('Invalid connection');
      this.config = saved;
    } catch (error) {
      // Never silently send writes to SQLite when the selected profile cannot be opened.
      this.config = {
        remote: error.code !== 'ENOENT' || !!env.FEDER_LIBRARY_URL,
        url: env.FEDER_LIBRARY_URL ?? '',
      };
    }
  }
  // The keyring fallback and environment-only mode have no persistent
  // remote flag. Publish only the PID so MCP can detect a live cloud session.
  announce(remote = this.remote) {
    const marker = join(dirname(this.file), 'cloud-session.json');
    if (remote) writeFileSync(marker, JSON.stringify({ pid: process.pid }), { mode: 0o600 });
    else rmSync(marker, { force: true });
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
  get remote() {
    return this.config.remote;
  }
  current() {
    if (!this.remote) return undefined;
    if (!this.client) {
      const origin = serverOrigin(this.config.url);
      this.client = this.connect(origin, this.credential(origin), dirname(this.file));
    }
    return this.client;
  }
  async select(choice) {
    if (this.busy) throw Error('Already switching');
    this.busy = true;
    try {
      let next = { ...this.config, remote: false };
      let candidate;
      let sessionToken = this.sessionToken;
      if (choice.remote) {
        const origin = serverOrigin(choice.url);
        const token = choice.token.trim() || this.credential(origin);
        if (!token) throw Error('Missing token');
        candidate = this.connect(origin, token, dirname(this.file));
        const projects = responses['get-projects'].parse(await candidate.getProjects());
        if (!projects.projects.some((p) => p.id === projects.lastProjectId))
          throw Error('No accessible project');
        next = { remote: true, url: origin };
        sessionToken = '';
        if (token !== this.envToken(origin)) {
          if (this.secure()) {
            next.encrypted = this.vault
              .encryptString(JSON.stringify({ origin, token }))
              .toString('base64');
          } else {
            sessionToken = token;
          }
        }
      }
      const temp = this.file + '.' + randomUUID();
      try {
        writeFileSync(temp, JSON.stringify(sessionToken ? { ...next, remote: false } : next), {
          mode: 0o600,
          flag: 'wx',
        });
        this.announce(next.remote);
        try {
          renameSync(temp, this.file);
        } catch (error) {
          this.announce();
          throw error;
        }
      } finally {
        rmSync(temp, { force: true });
      }
      this.config = next;
      this.client = candidate;
      this.sessionToken = sessionToken;
    } finally {
      this.busy = false;
    }
  }
}
module.exports = { LibraryConnection };
