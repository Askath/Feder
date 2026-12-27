import { DebouncedSave } from './debounced-save';

describe('debounced library saves', () => {
  afterEach(() => vi.useRealTimers());

  it('coalesces edits and waits for an in-flight operation', () => {
    vi.useFakeTimers();
    const save = vi.fn();
    let busy = true;
    const pending = new DebouncedSave(() => busy, save);
    pending.schedule();
    vi.advanceTimersByTime(700);
    pending.schedule();
    vi.advanceTimersByTime(800);
    expect(save).not.toHaveBeenCalled();
    busy = false;
    vi.runAllTimers();
    expect(save).toHaveBeenCalledOnce();
  });

  it('cancels the timer on explicit saves or when leaving the document', () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const pending = new DebouncedSave(() => false, save);
    pending.schedule();
    pending.cancel();
    vi.runAllTimers();
    expect(save).not.toHaveBeenCalled();
  });
});
