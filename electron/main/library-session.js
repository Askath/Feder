// @ts-check

/** @template {{ close(): void }} Library */
class LibrarySession {
  /** @type {{ directory: string, library: Library } | undefined} */
  #current;
  #open;

  /** @param {(directory: string) => Library} open */
  constructor(open) {
    this.#open = open;
  }

  /** @param {string} directory */
  get(directory) {
    if (this.#current?.directory !== directory) {
      this.close();
      this.#current = { directory, library: this.#open(directory) };
    }
    return this.#current.library;
  }

  close() {
    const current = this.#current;
    this.#current = undefined;
    current?.library.close();
  }
}

module.exports = { LibrarySession };
