const fs = require('node:fs');
const { join } = require('node:path');

function restoreLibraryFolder(app) {
  if (app.commandLine.hasSwitch('user-data-dir')) return;
  const legacyProfile = join(app.getPath('appData'), 'noteeditor');
  if (
    !fs.existsSync(join(app.getPath('userData'), 'notes.sqlite')) &&
    fs.existsSync(join(legacyProfile, 'notes.sqlite'))
  ) {
    // Keep existing libraries and Chromium preferences together after the rename.
    app.setPath('userData', legacyProfile);
    app.setPath('sessionData', legacyProfile);
  }
}

module.exports = { restoreLibraryFolder };
