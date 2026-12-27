// @ts-check
const path = require('node:path');

/** @param {string[]} argv @param {string} cwd */
function markdownArguments(argv, cwd) {
  const files = [];
  let positional = false;
  for (const arg of argv.slice(1)) {
    if (!positional && arg === '--') {
      positional = true;
      continue;
    }
    if (!positional && arg.startsWith('-')) continue;
    if (/\.(md|markdown)$/i.test(arg)) files.push(path.resolve(cwd, arg));
  }
  return files;
}

module.exports = { markdownArguments };
