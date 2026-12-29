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

test('PR tests run headless on Linux', () => {
  const { checks, webpage } = workflow().jobs;
  const commands = checks.steps.map((step) => step.run).join('\n');
  for (const suite of ['lint', 'test:unit', 'test:main']) {
    assert.ok(commands.includes('pnpm ' + suite), 'missing ' + suite);
  }
  const release = parse(readFileSync(join(__dirname, 'workflows/release.yml'), 'utf8'));
  const commandsForRelease = release.jobs.build.steps.map((s) => s.run).join('\n');
  assert.match(commandsForRelease, /pnpm test:postgres/);
  assert.match(commandsForRelease, /FEDER_EXECUTABLE=.*playwright test/);
  for (const job of Object.values(workflow().jobs)) {
    assert.match(job['runs-on'], /^ubuntu-/);
    assert.doesNotMatch(JSON.stringify(job.steps), /test:e2e|xvfb-run|install-electron/);
  }
  assert.ok(webpage.steps.some((step) => step.run === 'pnpm test'));
});

test('Codex reports only the current head and blocks unresolved findings', () => {
  const { execFileSync } = require('node:child_process');
  const review = parse(readFileSync(join(__dirname, 'workflows/codex.yml'), 'utf8'));
  const job = review.jobs.review;
  assert.match(job.if, /github.event.comment.user.id == 199175422/);
  assert.deepEqual(review.permissions, { 'pull-requests': 'read', statuses: 'write' });
  const run = job.steps[0].run;
  function status(commit_sha, has_unresolved_findings) {
    const state = { code_review: { commit_sha, status: 'completed', has_unresolved_findings } };
    return execFileSync(
      'bash',
      ['-ec', 'gh() { if [[ $2 == */pulls/* ]]; then echo head; else echo "$@"; fi; }\n' + run],
      {
        env: {
          ...process.env,
          BODY: '<!-- codex-review-state:v1 ' + JSON.stringify(state) + ' -->',
          PR: '1',
          GITHUB_REPOSITORY: 'owner/repo',
        },
        encoding: 'utf8',
      },
    );
  }
  assert.equal(status('old', false), '');
  assert.match(status('head', true), /statuses\/head .*state=failure/);
  assert.match(status('head', false), /statuses\/head .*state=success/);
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

test('Review resolved checks every thread page and only publishes changes', () => {
  const { execFileSync } = require('node:child_process');
  const review = parse(readFileSync(join(__dirname, 'workflows/review-resolved.yml'), 'utf8'));
  assert.ok(review.on.schedule.length);
  assert.ok(review.on.workflow_run.workflows.includes('PR Agent'));
  const [step] = review.jobs.refresh.steps;
  const mock = `
    gh() {
      case "$2" in
        graphql) echo "$PAGES" ;;
        */statuses/head) echo "$@" ;;
        */statuses) echo "$PREVIOUS" ;;
        *) exit 1 ;;
      esac
    }
  `;
  function run(pages, previous = '') {
    const PAGES = JSON.stringify(
      pages.map((flags) => ({
        data: {
          repository: {
            pullRequest: {
              headRefOid: 'head',
              reviewThreads: { nodes: flags.map((isResolved) => ({ isResolved })) },
            },
          },
        },
      })),
    );
    return execFileSync('bash', ['-eo', 'pipefail', '-c', mock + step.run], {
      env: {
        PATH: process.env.PATH,
        GITHUB_REPOSITORY: 'Askath/Feder',
        PR: '134',
        PAGES,
        PREVIOUS: previous,
      },
      encoding: 'utf8',
    });
  }
  assert.match(run([[]]), /state=success/);
  assert.match(run([[true], [false]], 'success'), /state=failure/);
  assert.match(run([[true, true]], 'failure'), /state=success/);
  assert.equal(run([[false, false]], 'failure'), '');
});
