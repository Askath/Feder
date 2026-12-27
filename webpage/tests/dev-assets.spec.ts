import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

test('development server serves the homepage logo and both screenshots', async ({ request }) => {
  const page = await request.get('/');
  expect(page.ok()).toBe(true);
  const html = await page.text();

  const assets = [
    { url: html.match(/<link[^>]+rel="icon"[^>]+href="([^"]+)"/)?.[1], type: 'image/svg+xml' },
    {
      url: html.match(/<a[^>]+class="brand[^"]*"[^>]*>\s*<img[^>]+src="([^"]+)"/)?.[1],
      type: 'image/svg+xml',
    },
    { url: html.match(/<source[^>]+srcset="([^"]+)"/)?.[1], type: 'image/png' },
    { url: html.match(/<picture[^>]*>[\s\S]*?<img[^>]+src="([^"]+)"/)?.[1], type: 'image/png' },
  ];

  for (const { url, type } of assets) {
    expect(url).toBeTruthy();
    if (url!.startsWith('data:')) {
      const response = await fetch(url!);
      expect(response.headers.get('content-type')).toContain(type);
      expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
    } else {
      const response = await request.get(url!.replaceAll('&amp;', '&'));
      expect(response.status(), url).toBe(200);
      expect(response.headers()['content-type'], url).toContain(type);
      expect((await response.body()).length, url).toBeGreaterThan(0);
    }
  }
});

test('development server does not expose unrelated repository files', async ({ request }) => {
  const path = fileURLToPath(new URL('../../README.md', import.meta.url)).replaceAll('\\', '/');
  const response = await request.get('/@fs/' + path);
  expect(response.status()).toBe(403);
});
