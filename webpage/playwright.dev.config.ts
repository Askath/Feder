import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4322';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/dev-assets.spec.ts',
  use: { baseURL },
  outputDir: 'test-results/dev-assets',
  webServer: {
    command: 'pnpm exec astro dev --ignore-lock --host 127.0.0.1 --port 4322',
    url: baseURL,
  },
});
