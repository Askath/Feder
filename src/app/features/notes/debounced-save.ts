export class DebouncedSave {
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly busy: () => boolean,
    private readonly save: () => void,
  ) {}

  schedule(): void {
    this.cancel();
    this.timer = setTimeout(() => {
      if (this.busy()) this.schedule();
      else this.save();
    }, 800);
  }

  cancel(): void {
    clearTimeout(this.timer);
  }
}
