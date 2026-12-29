import { isolateHistory, redo, undo, undoDepth } from '@codemirror/commands';
import { applyLocalSave, applySavedMarkdown } from './saved-markdown';
import { TestBed } from '@angular/core/testing';
import { EditorView, keymap } from '@codemirror/view';
import type { WritableSignal } from '@angular/core';
import { Editor } from './editor';

describe('Editor', () => {
  it('reports edits and replaces the document without marking the new note dirty', () => {
    const fixture = TestBed.createComponent(Editor);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const changed = vi.fn();
    component.edited.subscribe(changed);
    const host = fixture.nativeElement as HTMLElement;
    const element = host.querySelector<HTMLElement>('.cm-editor');
    if (!element) throw new Error('Editor element not found');
    EditorView.findFromDOM(element)?.dispatch({ changes: { from: 0, insert: 'draft' } });
    expect(component.markdown).toBe('draft');
    component.load('next note');
    expect(component.markdown).toBe('next note');
    expect(changed).toHaveBeenCalledOnce();
    fixture.destroy();
  });

  it('updates preview during continuous edits and stops updating when idle', () => {
    const fixture = TestBed.createComponent(Editor);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const editor = host.querySelector<HTMLElement>('.cm-editor');
    if (!editor) throw new Error('Editor element not found');
    const view = EditorView.findFromDOM(editor);
    if (!view) throw new Error('Editor not found');
    const preview = Reflect.get(
      fixture.componentInstance,
      'previewMarkdown',
    ) as WritableSignal<string>;
    const setPreview = vi.spyOn(preview, 'set');
    vi.useFakeTimers();
    try {
      view.dispatch({ changes: { from: 0, insert: 'a' } });
      vi.advanceTimersByTime(100);
      view.dispatch({ changes: { from: 1, insert: 'b' } });
      vi.advanceTimersByTime(100);
      expect(preview()).toBe('ab');
      view.dispatch({ changes: { from: 2, insert: 'c' } });
      vi.advanceTimersByTime(200);
      expect(preview()).toBe('abc');
      expect(setPreview).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(1000);
      expect(setPreview).toHaveBeenCalledTimes(2);
    } finally {
      fixture.destroy();
      vi.useRealTimers();
    }
  });
});

it('limits the splitter and only exposes it in split view', () => {
  const fixture = TestBed.createComponent(Editor);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const divider = host.querySelector<HTMLElement>('[role=separator]');
  if (!divider) throw new Error('Missing divider');
  for (const [key, value] of [
    ['ArrowLeft', '45'],
    ['End', '75'],
    ['Home', '25'],
  ]) {
    divider.dispatchEvent(new KeyboardEvent('keydown', { key }));
    fixture.detectChanges();
    expect(divider.getAttribute('aria-valuenow')).toBe(value);
  }
  fixture.componentInstance.viewMode.set('preview');
  fixture.detectChanges();
  expect(host.querySelector('[role=separator]')).toBeNull();
  fixture.destroy();
});

it('maps the existing cursor through remote edits without marking the editor dirty', () => {
  const fixture = TestBed.createComponent(Editor);
  fixture.detectChanges();
  const component = fixture.componentInstance;
  const host = fixture.nativeElement as HTMLElement;
  const element = host.querySelector<HTMLElement>('.cm-editor');
  if (!element) throw Error('Editor element not found');
  const view = EditorView.findFromDOM(element);
  if (!view) throw Error('Editor not found');
  component.load('begin middle end');
  view.dispatch({ selection: { anchor: 12 } });
  const edited = vi.fn();
  component.edited.subscribe(edited);
  component.applySavedMarkdown('new begin middle end', applySavedMarkdown);
  expect(view.state.selection.main.anchor).toBe(16);
  expect(component.markdown).toBe('new begin middle end');
  const added = () => host.querySelector('.cm-remote-addition')?.textContent;
  expect(added()).toBe('new ');
  component.applySavedMarkdown('new begin middle end again', applySavedMarkdown);
  expect(added()).toBe(' again');
  component.applySavedMarkdown('new begin middle end', applySavedMarkdown);
  expect(added()).toBeUndefined();
  component.applySavedMarkdown('local begin middle end', applyLocalSave);
  expect(added()).toBeUndefined();
  expect(edited).not.toHaveBeenCalled();
  fixture.destroy();
});

it('keeps selection and local undo history between disjoint remote edits', () => {
  const fixture = TestBed.createComponent(Editor);
  fixture.detectChanges();
  const component = fixture.componentInstance;
  const host = fixture.nativeElement as HTMLElement;
  const element = host.querySelector<HTMLElement>('.cm-editor');
  if (!element) throw Error('Editor element not found');
  const view = EditorView.findFromDOM(element);
  if (!view) throw Error('Editor not found');
  component.load('before\nmy local line\nafter');
  view.dispatch({ changes: { from: 15, insert: ' important' }, userEvent: 'input.type' });
  const current = component.markdown;
  const cursor = current.indexOf('important') + 4;
  view.dispatch({ selection: { anchor: cursor } });
  const updated = current.replace('before', 'new before').replace('after', 'changed after');
  component.applySavedMarkdown(updated, applySavedMarkdown);
  expect(view.state.selection.main.anchor).toBe(cursor + 4);
  expect(component.markdown).toBe(updated);
  const undo = view.state
    .facet(keymap)
    .flat()
    .find((binding) => binding.key === 'Mod-z');
  expect(undo?.run?.(view)).toBe(true);
  expect(component.markdown).toBe('new before\nmy local line\nchanged after');
  fixture.destroy();
});

it('drops overlapping undo history without changing the saved remote text or cursor', () => {
  const fixture = TestBed.createComponent(Editor);
  fixture.detectChanges();
  const component = fixture.componentInstance;
  const host = fixture.nativeElement as HTMLElement;
  const element = host.querySelector<HTMLElement>('.cm-editor');
  if (!element) throw Error('Editor element not found');
  const view = EditorView.findFromDOM(element);
  if (!view) throw Error('Editor not found');
  component.load('line old end');
  view.dispatch({ changes: { from: 5, to: 8, insert: 'local' }, userEvent: 'input.type' });
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  component.applySavedMarkdown('line remotely replaced end', applySavedMarkdown);
  expect(view.state.selection.main.anchor).toBe(view.state.doc.length);
  expect(undo(view)).toBe(false);
  expect(component.markdown).toBe('line remotely replaced end');
  view.dispatch({ changes: { from: 0, insert: 'new ' }, userEvent: 'input.type' });
  expect(undo(view)).toBe(true);
  expect(component.markdown).toBe('line remotely replaced end');
  // The next overlapping update also resets history, not just the first one.
  view.dispatch({ changes: { from: 5, to: 13, insert: 'local' }, userEvent: 'input.type' });
  component.applySavedMarkdown('line changed replaced end', applySavedMarkdown);
  expect(undoDepth(view.state)).toBe(0);
  fixture.destroy();
});

it('drops overlapping redo history and retains disjoint redo history', () => {
  const fixture = TestBed.createComponent(Editor);
  fixture.detectChanges();
  const component = fixture.componentInstance;
  const host = fixture.nativeElement as HTMLElement;
  const element = host.querySelector<HTMLElement>('.cm-editor');
  if (!element) throw Error('Editor element not found');
  const view = EditorView.findFromDOM(element);
  if (!view) throw Error('Editor not found');
  component.load('line old end');
  view.dispatch({ changes: { from: 5, to: 8, insert: 'local' }, userEvent: 'input.type' });
  expect(undo(view)).toBe(true);
  component.applySavedMarkdown('prefix line old end', applySavedMarkdown);
  expect(redo(view)).toBe(true);
  expect(component.markdown).toBe('prefix line local end');
  expect(undo(view)).toBe(true);
  component.applySavedMarkdown('prefix line remote end', applySavedMarkdown);
  expect(redo(view)).toBe(false);
  expect(component.markdown).toBe('prefix line remote end');
  fixture.destroy();
});

it('detects an overlapping older undo event behind a disjoint edit', () => {
  const fixture = TestBed.createComponent(Editor);
  fixture.detectChanges();
  const component = fixture.componentInstance;
  const host = fixture.nativeElement as HTMLElement;
  const element = host.querySelector<HTMLElement>('.cm-editor');
  if (!element) throw Error('Editor element not found');
  const view = EditorView.findFromDOM(element);
  if (!view) throw Error('Editor not found');
  component.load('line old end');
  view.dispatch({ changes: { from: 5, to: 8, insert: 'local' }, userEvent: 'input.type' });
  view.dispatch({
    changes: { from: 0, insert: 'prefix ' },
    annotations: isolateHistory.of('full'),
    userEvent: 'input.type',
  });
  expect(undoDepth(view.state)).toBe(2);
  component.applySavedMarkdown('prefix line remote end', applySavedMarkdown);
  expect(undo(view)).toBe(false);
  expect(component.markdown).toBe('prefix line remote end');
  fixture.destroy();
});

it('keeps template undo and redo after a local save prepends the note identity', () => {
  const fixture = TestBed.createComponent(Editor);
  fixture.detectChanges();
  const component = fixture.componentInstance;
  const host = fixture.nativeElement as HTMLElement;
  const element = host.querySelector<HTMLElement>('.cm-editor');
  if (!element) throw Error('Editor element not found');
  const view = EditorView.findFromDOM(element);
  if (!view) throw Error('Editor not found');
  const prefix = '---\nproject_id: p35b937ddea13\nnote_id: n1099ed7b92e8\n---\n';
  component.load(prefix + 'Original');
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: '/template' },
    annotations: isolateHistory.of('full'),
    userEvent: 'input.type',
  });
  view.dispatch({ changes: { from: 0, to: 9, insert: '# Discuss' }, userEvent: 'input.insert' });
  const edited = vi.fn();
  component.edited.subscribe(edited);
  component.applySavedMarkdown(prefix + '# Discuss', applyLocalSave);
  expect(edited).not.toHaveBeenCalled();
  expect(undo(view)).toBe(true);
  expect(component.markdown).toBe(prefix + '/template');
  expect(undo(view)).toBe(true);
  expect(component.markdown).toBe(prefix + 'Original');
  expect(redo(view)).toBe(true);
  expect(component.markdown).toBe(prefix + '/template');
  expect(redo(view)).toBe(true);
  expect(component.markdown).toBe(prefix + '# Discuss');
  fixture.destroy();
});

it('switches editor labels in place and keeps user Markdown untouched', async () => {
  const { interfaceLanguage, applyLanguage } = await import('../../language');
  const previous = interfaceLanguage();
  const fixture = TestBed.createComponent(Editor);
  try {
    interfaceLanguage.set('en');
    fixture.detectChanges();
    fixture.componentInstance.load('Untitled');
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.cm-content')?.getAttribute('aria-label')).toBe('Markdown editor');
    await applyLanguage('de');
    fixture.detectChanges();
    expect(host.querySelector('.cm-content')?.getAttribute('aria-label')).toBe('Markdown-Editor');
    expect(fixture.componentInstance.position()).toBe('Z. 1, Sp. 1');
    expect(fixture.componentInstance.markdown).toBe('Untitled');
  } finally {
    await applyLanguage(previous);
    fixture.destroy();
  }
});
