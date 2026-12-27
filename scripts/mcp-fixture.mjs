import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

const revision = '56e898f3c0d818c17c1a70f03d267b5f245d2e7a';
const root = resolve(import.meta.dirname, '..');
const cache = join(root, '.mcp-tests');
const fixture = join(cache, revision);

// Build a complete fixture before publishing it to concurrent Playwright workers.
// The server runs against the desktop implementation under test, never a copied fork.
function prepare() {
  if (existsSync(fixture)) return;
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, 'fetch-'));
  const git = (...args) =>
    execFileSync('git', args, { cwd: temp, stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    git('init', '--quiet');
    git('fetch', '--depth=1', 'https://github.com/Askath/Feder-MCP.git', revision);
    git('restore', '--source', revision, '--', 'mcp', '.agents', 'README.md', 'tsconfig.json');
    rmSync(join(temp, '.git'), { recursive: true });
    mkdirSync(join(temp, 'service'));
    for (const name of ['electron', 'shared']) {
      symlinkSync(join(root, name), join(temp, 'service', name), 'junction');
    }
    try {
      renameSync(temp, fixture);
    } catch (error) {
      if (!existsSync(fixture)) throw error;
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

prepare();
process.chdir(fixture);
if (process.argv[2] === '--test') {
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', 'mcp'], {
    stdio: 'inherit',
  });
  execFileSync(process.execPath, ['--test', 'mcp/server.test.mjs'], { stdio: 'inherit' });
} else {
  process.stdout.write(join(fixture, 'mcp/server.mts'));
}
