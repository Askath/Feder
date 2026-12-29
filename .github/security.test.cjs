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
      assert.match(
        action,
        action.startsWith('docker://') ? /@sha256:[a-f0-9]{64}$/ : /@[a-f0-9]{40}$/,
      );
    const config = parse(source);
    if (!('pull_request' in config.on)) continue;
    if (name === 'pr-agent.yml') {
      const { env } = config.jobs.pr_agent_job.steps[0];
      assert.match(env.OPENROUTER__KEY, /^\$\{\{\s*secrets\.OPENROUTER_API_KEY\s*\}\}$/);
      delete env.OPENROUTER__KEY;
    }
    assert.doesNotMatch(JSON.stringify(config), /\bsecrets\b|"environment":/i);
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

test('PR Agent reviews same-repository opens and pushes through OpenRouter', () => {
  const agent = parse(workflow('pr-agent.yml'));
  const job = agent.jobs.pr_agent_job;
  assert.deepEqual(agent.on.pull_request.types, ['opened', 'synchronize']);
  assert.match(job.if, /github.event.pull_request.head.repo.full_name == github.repository/);
  assert.equal(job.steps.length, 1);
  const [{ uses, env }] = job.steps;
  assert.match(uses, /^docker:\/\/pragent\/pr-agent@sha256:[a-f0-9]{64}$/);
  assert.match(env.CONFIG__MODEL, /^openrouter\//);
  assert.deepEqual(JSON.parse(env.GITHUB_ACTION_CONFIG__PR_ACTIONS), agent.on.pull_request.types);
});
