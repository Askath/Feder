// @ts-check

const schemas = require('./ipc-schemas');

/** @import { Channel, Handlers, CommandHandlers, Notifications, Requests, Responses } from '../../shared/ipc' */
/** @typedef {{window: Electron.BrowserWindow, event: Electron.IpcMainInvokeEvent}} Context */
/** @typedef {(sender: Electron.WebContents) => Electron.BrowserWindow | null} FindWindow */

/** @type {Requests} */
const requests = schemas.requests;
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
      if (!sender) throw new Error('Window not found');
      const request = requests[channel].safeParse(raw);
      // Never include user content or credentials in validation errors.
      if (!request.success) throw new Error('Invalid request for ' + channel);
      const result = await handlers[channel](sender, ...request.data);
      const response = responses[channel].safeParse(result);
      if (!response.success) throw new Error('Invalid response for ' + channel);
      return response.data;
    });
  }
  for (const channel of /** @type {Channel[]} */ (Object.keys(handlers))) register(channel);

  ipc.on('ai-cancel', (event, ...args) => {
    const sender = context(event);
    if (sender && args.length === 0) commands['ai-cancel'](sender);
  });
}

module.exports = { registerHandlers, notify };
