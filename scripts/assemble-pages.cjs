const { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const website = join(root, 'webpage/dist');
const guide = join(root, 'guide-site');
const output = join(root, 'pages-site');

for (const source of [website, guide]) {
  if (!existsSync(join(source, 'index.html'))) throw new Error('Missing built site: ' + source);
}

rmSync(output, { recursive: true, force: true });
cpSync(website, output, { recursive: true });
cpSync(guide, join(output, 'guide'), { recursive: true });
writeFileSync(join(output, '.nojekyll'), '');

// Keep links from already-released versions of Feder and bookmarked guide pages working.
for (const entry of readdirSync(guide, { withFileTypes: true })) {
  if (!entry.isDirectory() || !/^[a-z0-9-]+$/.test(entry.name)) continue;
  if (!existsSync(join(guide, entry.name, 'index.html'))) continue;
  const destination = join(output, entry.name);
  mkdirSync(destination);
  const target = 'https://askath.github.io/Feder/guide/' + entry.name + '/';
  writeFileSync(
    join(destination, 'index.html'),
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Guide moved</title>
<link rel="canonical" href="${target}">
<script>location.replace(${JSON.stringify(target)} + location.search + location.hash);</script>
</head><body><p>The Feder guide has moved. <a href="${target}">Open the guide</a>.</p></body></html>
`,
  );
}
