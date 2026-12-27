const assert = require('node:assert/strict');
const { test } = require('node:test');
const { windowBackground, syncWindowBackground } = require('./window-background');

test('Linux opts into an explicit opaque native background before the renderer loads', () => {
  assert.deepEqual(windowBackground('linux'), { backgroundColor: '#2c2a2e' });
  for (const platform of ['darwin', 'win32']) assert.deepEqual(windowBackground(platform), {});
});

test('native backing tracks each built-in palette without accepting arbitrary colors', () => {
  let color = '#2c2a2e';
  const changes = [];
  const window = {
    getBackgroundColor: () => color.toUpperCase(),
    setBackgroundColor: (value) => {
      color = value;
      changes.push(value);
    },
  };
  syncWindowBackground(window, 'dark', 'linux');
  assert.deepEqual(changes, []);
  for (const [theme, expected] of [
    ['raven-light', '#f5f0e8'],
    ['raven-dark', '#17181a'],
    ['light', '#ffffff'],
    ['dark', '#2c2a2e'],
    ['raven-light', '#f5f0e8'],
    ['transparent', '#2c2a2e'],
  ]) {
    syncWindowBackground(window, theme, 'linux');
    assert.equal(color, expected);
  }
  assert.equal(changes.length, 6);
  for (const platform of ['darwin', 'win32']) {
    syncWindowBackground(window, 'raven-light', platform);
    assert.equal(color, '#2c2a2e');
  }
});
