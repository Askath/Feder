import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4321';

export default defineConfig({
  testDir: './tests',
  testIgnore: '**/dev-assets.spec.ts',
  use: {
    baseURL,
    launchOptions: { executablePath: process.env['CHROMIUM_PATH'] },
  },
  webServer: {
    command: 'pnpm exec vite preview --outDir dist --strictPort --host 127.0.0.1 --port 4321',
    url: baseURL,
  },
});
