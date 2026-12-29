const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { parse } = require('yaml');

const workflow = () => parse(readFileSync(join(__dirname, 'workflows/ci.yml'), 'utf8'));

test('pull requests run with read-only repository access and no persisted credentials', () => {
  const ci = workflow();
  assert.deepEqual(Object.keys(ci.on), ['pull_request']);
  assert.deepEqual(ci.permissions, { contents: 'read' });
  for (const job of Object.values(ci.jobs)) {
    assert.equal(job.permissions, undefined);
    const checkout = job.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
    assert.equal(checkout.with['persist-credentials'], false);
  }
});

test('desktop checks gate Electron on the fast suites and provide a large virtual display', () => {
  const { checks, desktop } = workflow().jobs;
  const commands = checks.steps.map((step) => step.run).join('\n');
  for (const suite of ['lint', 'test:unit', 'test:main']) {
    assert.ok(commands.includes('pnpm ' + suite), 'missing ' + suite);
  }
  assert.deepEqual(desktop.needs, ['checks', 'postgres']);
  assert.ok(desktop.steps.some((step) => step.run?.includes('scripts/test-postgres.sh')));
  const release = parse(readFileSync(join(__dirname, 'workflows/release.yml'), 'utf8'));
  const commandsForRelease = release.jobs.build.steps.map((s) => s.run).join('\n');
  assert.match(commandsForRelease, /pnpm test:postgres/);
  assert.match(commandsForRelease, /FEDER_EXECUTABLE=.*playwright test/);
  const linux = desktop.steps.find((step) => step.if === "runner.os == 'Linux'");
  assert.match(linux.run, /xvfb-run .*1920x1080x24.*pnpm test:e2e/);
  const mac = desktop.steps.find((step) => step.if === "runner.os == 'macOS'");
  assert.match(mac.run, /pnpm test:e2e .*e2e\/layout\/window/);
});

test('backend contracts have an isolated PostgreSQL service and their own dependency checks', () => {
  const { postgres } = workflow().jobs;
  assert.match(postgres.services.db.image, /^postgres:\d+/);
  const runs = postgres.steps.map((step) => step.run).join('\n');
  assert.match(runs, /--dir backend install --frozen-lockfile/);
  assert.match(runs, /--dir backend --ignore-workspace audit/);
  assert.match(runs, /node --test backend\/postgres.test.cjs/);
  assert.match(runs, /cargo test --locked --manifest-path backend\/Cargo.toml/);
  assert.match(runs, /node --test backend\/contract.test.cjs/);
  assert.match(postgres.env.TEST_DATABASE_URL, /127\.0\.0\.1/);
  const contracts = postgres.steps.find((step) =>
    step.run?.includes('node --test backend/postgres.test.cjs'),
  );
  assert.equal(contracts.env?.TEST_POSTGRES_CONTAINER, '${{ job.services.db.id }}');
  const config = parse(readFileSync(join(__dirname, 'dependabot.yml'), 'utf8'));
  assert.ok(config.updates.some((update) => update.directory === '/backend'));
});

test('Pages deployment preserves the built .nojekyll marker in the uploaded artifact', () => {
  const { docs } = parse(readFileSync(join(__dirname, 'workflows/docs.yml'), 'utf8')).jobs;
  const upload = docs.steps.find((step) => step.uses?.startsWith('actions/upload-pages-artifact@'));
  assert.equal(upload.with.path, 'pages-site/');
  assert.equal(upload.with['include-hidden-files'], true);
});
