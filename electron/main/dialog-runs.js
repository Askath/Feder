// @ts-check

/**
 * @typedef {{
 *   once(event: 'destroyed', listener: () => void): void,
 *   removeListener(event: 'destroyed', listener: () => void): void
 * }} DialogSender
 */

class DialogRuns {
  /** @type {WeakMap<DialogSender, AbortController>} */
  #active = new WeakMap();

  /** @param {DialogSender} sender */
  cancel(sender) {
    this.#active.get(sender)?.abort();
  }

  /**
   * @template Result
   * @param {DialogSender} sender
   * @param {(signal: AbortSignal) => Promise<Result>} operation
   */
  async run(sender, operation) {
    this.cancel(sender);
    const controller = new AbortController();
    this.#active.set(sender, controller);
    const cancel = () => controller.abort();
    sender.once('destroyed', cancel);
    try {
      return await operation(controller.signal);
    } finally {
      sender.removeListener('destroyed', cancel);
      // A replacement may already own the sender when an aborted run settles.
      if (this.#active.get(sender) === controller) this.#active.delete(sender);
    }
  }
}

module.exports = { DialogRuns };
