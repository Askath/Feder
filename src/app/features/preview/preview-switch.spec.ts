import { TestBed } from '@angular/core/testing';
import { NoteSession } from '../notes/note-session';
import { Preview } from './preview';

it('keeps same-note output during typing but clears it when a different file loads or rendering fails', async () => {
  const session = TestBed.inject(NoteSession);
  const fixture = TestBed.createComponent(Preview);
  const render = vi.spyOn(fixture.componentInstance, 'render');
  const pending = Promise.withResolvers<string>();
  const next = Promise.withResolvers<string>();
  render
    .mockResolvedValueOnce('<p>First document</p>')
    .mockReturnValueOnce(pending.promise)
    .mockReturnValueOnce(next.promise);
  const host = fixture.nativeElement as HTMLElement;
  session.load(undefined, 'Notes.md');
  fixture.componentRef.setInput('markdown', 'First');
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  expect(host.textContent).toContain('First document');
  fixture.componentRef.setInput('markdown', 'First edit');
  fixture.detectChanges();
  expect(host.textContent).toContain('First document');
  session.load(undefined, 'Notes.md');
  fixture.componentRef.setInput('markdown', 'Second');
  fixture.detectChanges();
  expect(host.textContent).not.toContain('First document');
  pending.resolve('<p>Late result</p>');
  next.reject(new Error('Failed'));
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    expect(host.textContent).not.toContain('Late result');
  });
});

it('scrolls the focused preview to its boundaries without capturing child controls', () => {
  const fixture = TestBed.createComponent(Preview);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  Object.defineProperties(host, {
    scrollHeight: { value: 1000 },
    clientHeight: { value: 200 },
  });
  const press = (target: HTMLElement, key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  host.scrollTop = 300;
  expect(press(host, 'Home')).toBe(true);
  expect(host.scrollTop).toBe(0);
  expect(press(host, 'End')).toBe(true);
  expect(host.scrollTop).toBe(800);

  const button = document.createElement('button');
  host.append(button);
  expect(press(button, 'Home')).toBe(false);
  expect(press(host, 'Home', { shiftKey: true })).toBe(false);
  expect(host.scrollTop).toBe(800);
});
