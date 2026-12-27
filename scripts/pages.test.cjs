const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const output = join(__dirname, '../pages-site');
const root = new URL('https://askath.github.io/Feder/');
const guide = new URL('guide/', root);

function html(path) {
  return readFileSync(join(output, path), 'utf8');
}

function checkAsset(value, page) {
  if (value.startsWith('data:')) return;
  const url = new URL(value.replaceAll('&amp;', '&'), page);
  assert.equal(url.origin, root.origin);
  assert.ok(url.pathname.startsWith(root.pathname), url.href);
  assert.ok(
    existsSync(join(output, decodeURIComponent(url.pathname.slice(root.pathname.length)))),
    url.href,
  );
}

test('Pages root is the Astro homepage with working assets and guide links', () => {
  const page = html('index.html');
  assert.match(page, /A quieter place to think\./);
  assert.ok(page.includes('href="/Feder/guide/"'));
  for (const [, value] of page.matchAll(/(?:src|srcset)="([^"]+)"/g)) {
    checkAsset(value, root);
  }
  for (const [, value] of page.matchAll(/<link[^>]+href="([^"]+)"/g)) {
    checkAsset(value, root);
  }
  assert.ok(existsSync(join(output, '_astro')));
});

test('guide home, nested content, assets and search survive subdirectory deployment', () => {
  const page = html('guide/index.html');
  assert.match(page, /Feder for Mac/);
  assert.ok(page.includes('href="https://askath.github.io/Feder/"'));
  assert.ok(page.includes('href="./first-note/"'));
  const child = html('guide/custom-css/index.html');
  assert.match(child, /Custom CSS/);
  for (const [, value] of child.matchAll(/(?:src|href)="(\.\.\/assets\/[^"]+)"/g)) {
    checkAsset(value, new URL('custom-css/', guide));
  }
  assert.ok(existsSync(join(output, 'guide/_docmd-search/search-index.json')));
  assert.ok(!existsSync(join(output, 'spec-site')));
});

test('previous guide routes redirect to the new guide without publishing internal specifications', () => {
  const redirect = html('custom-css/index.html');
  assert.ok(redirect.includes('https://askath.github.io/Feder/guide/custom-css/'));
  assert.ok(redirect.includes('location.hash'));
  assert.ok(!existsSync(join(output, 'architecture/index.html')));
});
