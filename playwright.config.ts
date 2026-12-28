import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // Concurrent Electron windows on macOS steal focus from menus and inline editors.
  workers: process.platform === 'darwin' ? 1 : undefined,
  retries: process.env['CI'] ? 2 : 0,
  reporter: 'list',
});
