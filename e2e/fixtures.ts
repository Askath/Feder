import {
  _electron as electron,
  test as base,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EditorPage } from './pages/editor-page';

import type { NoteLibrary } from '../shared/desktop-api';

interface Server {
  url: string;
  scopedToken: string;
  token: string;
  client: Omit<NoteLibrary, 'placeImage'> & {
    addImage: (project: string, note: string, bytes: Buffer, mime: string) => Promise<string>;
  };
  removeImage: (id: string) => Promise<void>;
  setWritesUnavailable: (value: boolean) => Promise<void>;
}
const servers = new Map<string, Server>();
const startServer = require('../backend/desktop-fixture.cjs') as (
  after: (cleanup: () => Promise<void>) => void,
) => Promise<Server>;

export function launchElectron(
  dataDir: string,
  files: string[] = [],
  developmentExecutable?: string,
): Promise<ElectronApplication> {
  const executablePath = process.env['FEDER_EXECUTABLE'];
  const profile = `--user-data-dir=${dataDir}`;
  const server = servers.get(dataDir);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  delete env['TEST_DATABASE_URL'];
  delete env['DATABASE_URL'];
  delete env['ELECTRON_RUN_AS_NODE'];
  delete env['FEDER_LIBRARY_URL'];
  delete env['FEDER_TOKEN'];
  if (server) {
    env['FEDER_LIBRARY_URL'] = server.url;
    env['FEDER_TOKEN'] = server.token;
  }
  return executablePath
    ? electron.launch({ env, executablePath, args: [profile, ...files], chromiumSandbox: true })
    : electron.launch({
        env,
        executablePath: developmentExecutable,
        args: ['.', profile, ...files],
      });
}

interface ElectronFixtures {
  connected: boolean;
  server: Server;
  dataDir: string;
  app: ElectronApplication;
  window: Page;
  editorPage: EditorPage;
}

export const test = base.extend<ElectronFixtures>({
  connected: [true, { option: true }],
  server: async ({}, use) => {
    const cleanup: Array<() => Promise<void>> = [];
    try {
      await use(await startServer((fn) => cleanup.push(fn)));
    } finally {
      for (const close of cleanup.reverse()) await close();
    }
  },
  dataDir: async ({ connected, server }, use) => {
    const directory = await mkdtemp(join(tmpdir(), 'feder-e2e-'));
    try {
      if (connected) servers.set(directory, server);
      await use(directory);
      if ((await readdir(directory)).includes('notes.sqlite'))
        throw Error('Desktop created SQLite storage');
    } finally {
      servers.delete(directory);
      await rm(directory, { recursive: true, force: true });
    }
  },
  app: async ({ dataDir }, use) => {
    const app = await launchElectron(dataDir);
    try {
      await use(app);
    } finally {
      // Teardown can close an intentionally dirty draft. Never block CI on a native prompt.
      if (app.windows().length)
        await app.evaluate(({ dialog }) => {
          dialog.showMessageBoxSync = () => 1;
        });
      await app.close();
    }
  },
  window: async ({ app }, use) => {
    await use(await app.firstWindow());
  },
  editorPage: async ({ window }, use) => {
    await use(new EditorPage(window));
  },
});

export { expect } from '@playwright/test';
