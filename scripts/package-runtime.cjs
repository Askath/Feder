const { build } = require('esbuild');
const { join } = require('node:path');

const project = join(__dirname, '..');
const defaultOutput = join(project, 'dist/desktop-runtime');

async function bundleAttachmentMarkdown(outdir = defaultOutput) {
  // Package a single Node-compatible Markdown helper rather than copying the
  // parser's complete dependency tree or unrelated renderer dependencies.
  await build({
    absWorkingDir: project,
    entryPoints: ['electron/storage/attachment-markdown.cjs'],
    outdir,
    outExtension: { '.js': '.cjs' },
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    bundle: true,
    legalComments: 'eof',
  });
}

// electron-builder invokes beforePack before constructing its file matchers.
module.exports = async () => bundleAttachmentMarkdown();
module.exports.bundleAttachmentMarkdown = bundleAttachmentMarkdown;
