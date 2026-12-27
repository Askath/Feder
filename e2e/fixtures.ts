import {
  _electron as electron,
  test as base,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EditorPage } from './pages/editor-page';

export function launchElectron(
  dataDir: string,
  files: string[] = [],
): Promise<ElectronApplication> {
  const executablePath = process.env['FEDER_EXECUTABLE'];
  const profile = `--user-data-dir=${dataDir}`;
  return executablePath
    ? electron.launch({ executablePath, args: [profile, ...files], chromiumSandbox: true })
    : electron.launch({ args: ['.', profile, ...files] });
}

interface ElectronFixtures {
  dataDir: string;
  app: ElectronApplication;
  window: Page;
  editorPage: EditorPage;
}

export const test = base.extend<ElectronFixtures>({
  // Playwright requires an object destructuring pattern even for a dependency-free fixture.
  // eslint-disable-next-line no-empty-pattern
  dataDir: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), 'feder-e2e-'));
    try {
      await use(directory);
    } finally {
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
