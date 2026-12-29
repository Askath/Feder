const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { parse } = require('yaml');
const directory = join(__dirname, 'workflows');
const workflow = (name) => readFileSync(join(directory, name), 'utf8');

test('pin all external actions and keep release environments out of PRs', () => {
  for (const name of readdirSync(directory)) {
    const source = workflow(name);
    for (const [, action] of source.matchAll(/\buses:\s*(\S+)/g))
      assert.match(action, /@[a-f0-9]{40}$/);
    if (parse(source).on.pull_request !== undefined || 'pull_request' in parse(source).on)
      assert.doesNotMatch(source, /secrets\.|environment:/);
  }
  assert.match(workflow('ci.yml'), /pnpm audit --prod --audit-level high/);
});

test('release depends on trusted builds and manual rehearsal cannot publish', () => {
  const { build, release } = parse(workflow('release.yml')).jobs;
  assert.equal(release.needs, 'build');
  assert.match(release.if, /!inputs.rehearsal/);
  assert.equal(build.environment, 'desktop-build');
  const checks = build.steps.map(({ run }) => run).join('\n');
  for (const command of [
    'pnpm audit --prod --audit-level high',
    'hdiutil verify',
    'hdiutil attach',
    'lipo -archs',
    'plutil -extract CFBundleShortVersionString',
  ])
    assert.ok(checks.includes(command), command);
});

test('macOS release requires no Apple certificate or notarization credentials', () => {
  const source = workflow('release.yml');
  const { build } = parse(source).jobs;
  const mac = build.strategy.matrix.include.find(({ runner }) => runner === 'macos-15');
  assert.match(mac.target, /-c\.mac\.identity=-/);
  assert.match(mac.target, /-c\.mac\.notarize=false/);
  assert.match(mac.target, /-c\.dmg\.sign=false/);
  assert.doesNotMatch(
    source,
    /secrets\.|vars\.APPLE_|notarytool submit|stapler |spctl --assess|forceCodeSigning=true/,
  );
  assert.match(source, /not notarized/);
});
