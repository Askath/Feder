// @ts-check

const { CreationChanged } = require('./creation-changed.cjs');
const { recordSecurityEvent } = require('./security-events');

/** @param {string} message */
function rejectRequest(message) {
  recordSecurityEvent('ipc-rejected');
  return new Error(message);
}

const schemas = require('./ipc-schemas');

/** @import { Channel, Handlers, CommandHandlers, Notifications, Requests, Responses } from '../../shared/ipc' */
/** @typedef {{window: Electron.BrowserWindow, event: Electron.IpcMainInvokeEvent}} Context */
/** @typedef {(sender: Electron.WebContents) => Electron.BrowserWindow | null} FindWindow */

/** @type {Requests} */
const requests = schemas.requests;
const publicErrors = new Set([
  'REVISION_CONFLICT: Note revision conflict',
  'Note revision or folder conflict',
  'Project not found',
  'Note not found',
  'Folder not found',
  'Template not found',
  'A project with that name already exists',
  'A folder with that name already exists',
  'Project name is required',
  'Folder name is required',
  'Choose a CSS file',
]);
/** @type {Responses} */
const responses = schemas.responses;

/**
 * @template {keyof Notifications} K
 * @param {Electron.WebContents | Electron.WebFrameMain} target
 * @param {K} channel
 * @param {Notifications[K]} args
 */
function notify(target, channel, ...args) {
  target.send(channel, ...args);
}

/**
 * @param {Pick<Electron.IpcMain, 'handle' | 'on'>} ipc
 * @param {FindWindow} findWindow
 * @param {Handlers<Context>} handlers
 * @param {CommandHandlers<Context>} commands
 */
function registerHandlers(ipc, findWindow, handlers, commands) {
  /** @param {Electron.IpcMainInvokeEvent} event */
  function context(event) {
    const frame = event.senderFrame;
    if (!frame || frame.detached || frame !== event.sender.mainFrame) return;
    const window = findWindow(event.sender);
    return window ? { window, event } : undefined;
  }

  /** @template {Channel} K @param {K} channel */
  function register(channel) {
    ipc.handle(channel, async (event, ...raw) => {
      const sender = context(event);
      if (!sender) throw rejectRequest('Window not found');
      const request = requests[channel].safeParse(raw);
      // Never include user content or credentials in validation errors.
      if (!request.success) throw rejectRequest('Invalid request for ' + channel);
      let result;
      try {
        result = await handlers[channel](sender, ...request.data);
      } catch (error) {
        recordSecurityEvent(
          channel === 'finish-import' || channel === 'place-image'
            ? 'import-rejected'
            : 'operation-failed',
        );
        if (
          error instanceof CreationChanged &&
          (channel === 'save-note' || channel === 'copy-note')
        )
          throw new Error(error.message);
        if (error instanceof Error && publicErrors.has(error.message))
          throw new Error(error.message);
        if (channel === 'finish-import')
          throw new Error('Choose a readable UTF-8 Markdown file up to 5 MiB.');
        if (channel === 'place-image')
          throw new Error('Choose a PNG or JPEG up to 20 MiB and 16 megapixels.');
        throw new Error('Could not complete the request.');
      }
      const response = responses[channel].safeParse(result);
      if (!response.success) {
        recordSecurityEvent('integrity-failure');
        throw new Error('Invalid response for ' + channel);
      }
      return response.data;
    });
  }
  for (const channel of /** @type {Channel[]} */ (Object.keys(handlers))) register(channel);

  ipc.on('ai-cancel', (event, ...args) => {
    const sender = context(event);
    if (sender && args.length === 0) commands['ai-cancel'](sender);
    else recordSecurityEvent('ipc-rejected');
  });
}

module.exports = { registerHandlers, notify };
