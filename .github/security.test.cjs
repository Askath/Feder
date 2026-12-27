const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { parse } = require('yaml');
const directory = join(__dirname, 'workflows');
const workflow = (name) => readFileSync(join(directory, name), 'utf8');

test('pin all external actions and isolate the signing environment from PRs', () => {
  for (const name of readdirSync(directory)) {
    const source = workflow(name);
    for (const [, action] of source.matchAll(/uses:\s*(\S+)/g))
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
  assert.match(build.environment, /macos-release/);
  const checks = build.steps.map(({ run }) => run).join('\n');
  for (const command of [
    'notarytool submit',
    'stapler staple',
    'stapler validate',
    'codesign --verify --deep --strict',
    'spctl --assess --type execute',
    'TeamIdentifier=',
    'Authority=Developer ID Application:',
    'runtime',
    'hdiutil verify',
  ])
    assert.ok(checks.includes(command), command);
});
