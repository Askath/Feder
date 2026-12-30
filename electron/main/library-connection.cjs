const {
  deviceProfile,
  startApi,
  stopApi,
  verifyApi,
  origin: bundledOrigin,
} = require('./bundled-api.cjs');
const { mkdirSync } = require('node:fs');
const { dirname, join } = require('node:path');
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
        if (saved.url || saved.disconnected) this.config = saved;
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
      ...(this.config.mode ? { mode: this.config.mode, libraryId: this.config.libraryId } : {}),
      ...(this.config.profiles
        ? {
            configured: Object.keys(this.config.profiles).filter(
              (key) => key === 'local' || key === 'supabase',
            ),
          }
        : {}),
      remote,
      url: this.config.mode ? '' : origin,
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
  profile(mode) {
    const encrypted = this.config.profiles?.[mode];
    if (!encrypted) return;
    if (!this.secure()) throw Error('Keyring unavailable');
    const data = JSON.parse(this.vault.decryptString(Buffer.from(encrypted, 'base64')));
    if (data.mode !== mode) throw Error('Wrong database profile');
    return data;
  }
  managedClient(profile) {
    const directory = join(dirname(this.file), 'libraries', profile.id);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    return this.connect(bundledOrigin, profile.owner, directory, async () => {
      if (this.busy && this.validating !== profile) throw Error('Switch in progress');
      await verifyApi(bundledOrigin, profile.control);
    });
  }
  async resume(version) {
    this.version = version;
    if (this.config.stopping) {
      await stopApi(this.profile(this.config.stopping));
      this.config.stopping = undefined;
      writeProfile(this.file, this.config);
      return;
    }
    if (!this.config.mode) return;
    const profile = this.profile(this.config.mode);
    if (this.config.version !== version) await stopApi(profile);
    await startApi(profile);
    if (this.config.version !== version) {
      this.config.version = version;
      writeProfile(this.file, this.config);
    }
    this.client = this.managedClient(profile);
  }
  async disconnect() {
    if (!this.config.mode) return;
    const previous = this.profile(this.config.mode);
    const next = { remote: true, url: '', profiles: this.config.profiles, disconnected: true };
    writeProfile(this.file, { ...next, stopping: this.config.mode });
    this.client = undefined;
    this.sessionToken = '';
    await stopApi(previous);
    this.config = next;
    writeProfile(this.file, next);
    rmSync(join(dirname(this.file), 'mcp-token'), { force: true });
  }
  async selectDatabase(choice) {
    if (!this.secure()) throw Error('Keyring unavailable');
    const previous = this.profile(choice.mode);
    if (!choice.url && !previous) throw Error('Missing database');
    const profile = deviceProfile(choice.url ? choice : previous, previous);
    const encrypted = this.vault.encryptString(JSON.stringify(profile)).toString('base64');
    const next = {
      remote: true,
      url: bundledOrigin,
      version: this.version,
      mode: profile.mode,
      libraryId: profile.id,
      profiles: { ...this.config.profiles, [profile.mode]: encrypted },
    };
    await this.disconnect();
    const fallback = this.config;
    writeProfile(this.file, {
      remote: true,
      url: '',
      profiles: next.profiles,
      disconnected: true,
      stopping: profile.mode,
    });
    let started = false;
    try {
      await startApi(profile);
      started = true;
      const candidate = this.managedClient(profile);
      this.validating = profile;
      const projects = responses['get-projects'].parse(await candidate.getProjects());
      if (!projects.projects.some((p) => p.id === projects.lastProjectId))
        throw Error('No accessible project');
      writeProfile(join(dirname(this.file), 'mcp-token'), profile.mcp, true);
      writeProfile(this.file, next);
      this.config = next;
      this.client = candidate;
      this.sessionToken = '';
    } catch (error) {
      if (started) await stopApi(profile);
      writeProfile(this.file, fallback);
      throw error;
    } finally {
      this.validating = undefined;
    }
  }
  current() {
    if (this.busy || this.config.disconnected) throw Error('Library disconnected');
    if (this.config.mode && !this.client) throw Error('Bundled API unavailable');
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
      if (choice.mode) return await this.selectDatabase(choice);
      if (!choice.remote) throw Error('A server is required');
      const origin = serverOrigin(choice.url);
      if (this.config.mode && origin === bundledOrigin) throw Error('Reserved API address');
      const token = choice.token.trim() || this.credential(origin);
      if (!token) throw Error('Missing token');
      const candidate = this.connect(origin, token, dirname(this.file));
      const projects = responses['get-projects'].parse(await candidate.getProjects());
      if (!projects.projects.some((p) => p.id === projects.lastProjectId))
        throw Error('No accessible project');
      await this.disconnect();
      const next = {
        remote: true,
        url: origin,
        ...(this.config.profiles ? { profiles: this.config.profiles } : {}),
      };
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
function writeProfile(file, data, raw = false) {
  const temp = file + '.' + randomUUID();
  try {
    writeFileSync(temp, raw ? data : JSON.stringify(data), { mode: 0o600, flag: 'wx' });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

module.exports = { LibraryConnection, writeProfile };
