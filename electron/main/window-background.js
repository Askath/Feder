// @ts-check

// Keep the native backing opaque for Chromium's LCD text rasterization. These
// are the existing canvas colors, not replacements for the renderer's tokens.
/** @param {string | undefined} theme */
function canvasColor(theme) {
  switch (theme) {
    case 'raven-light':
      return '#f5f0e8';
    case 'raven-dark':
      return '#17181a';
    case 'light':
      return '#ffffff';
    default:
      return '#2c2a2e';
  }
}

/** @returns {Pick<Electron.BrowserWindowConstructorOptions, 'backgroundColor'>} */
function windowBackground(platform = process.platform) {
  return platform === 'linux' ? { backgroundColor: canvasColor('dark') } : {};
}

/**
 * @param {Pick<Electron.BrowserWindow, 'getBackgroundColor' | 'setBackgroundColor'>} window
 * @param {string | undefined} theme
 */
function syncWindowBackground(window, theme, platform = process.platform) {
  if (platform !== 'linux') return;
  const color = canvasColor(theme);
  if (window.getBackgroundColor().toLowerCase() !== color) window.setBackgroundColor(color);
}

module.exports = { windowBackground, syncWindowBackground };
