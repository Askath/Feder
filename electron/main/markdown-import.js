// @ts-check
const { translate: t } = require('./language');
const { notify } = require('./ipc-router');
const { app, BrowserWindow, dialog } = require('electron');
const path = require('node:path');
const { createWindow } = require('./window');

/** @type {string[]} */
const imports = [];
let pickingFile = false;

/** @param {string} filename */
function enqueueImport(filename) {
  imports.push(filename);
  if (!app.isReady()) return;
  const window = BrowserWindow.getAllWindows()[0] ?? createWindow();
  if (window.isMinimized()) window.restore();
  window.focus();
  notify(window.webContents, 'import-available');
}

async function pickMarkdown() {
  if (pickingFile) return;
  pickingFile = true;
  try {
    const window =
      BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? createWindow();
    const result = await dialog.showOpenDialog(window, {
      title: t('Import Markdown'),
      properties: ['openFile'],
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
    });
    if (!result.canceled && result.filePaths[0]) enqueueImport(result.filePaths[0]);
  } catch {
    dialog.showErrorBox(t('Import Markdown'), t('Could not open the file picker.'));
  } finally {
    pickingFile = false;
  }
}

function peekImport() {
  return imports.length ? path.basename(imports[0]) : null;
}

function takeImport() {
  return imports.shift();
}

module.exports = { enqueueImport, pickMarkdown, peekImport, takeImport };
