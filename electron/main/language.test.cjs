const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, globSync } = require('node:fs');
const { translate, setLanguage } = require('./language');
const german = require('./de.json');

test('every literal translation key in UI and menu code has a German translation', () => {
  for (const file of globSync(['src/app/**/*.html', 'src/app/**/*.ts', 'electron/main/*.js'])) {
    if (file.endsWith('.spec.ts')) continue;
    const source = readFileSync(file, 'utf8');
    for (const [, key] of source.matchAll(/\b(?:t|translate)\(\s*'([^']+)'\s*[,)]/g)) {
      assert.ok(Object.hasOwn(german, key), file + ' missing: ' + key);
    }
  }
});
test('menu language follows the interface', () => {
  setLanguage('de');
  assert.equal(translate('File'), 'Datei');
  setLanguage('en');
  assert.equal(translate('File'), 'File');
});
