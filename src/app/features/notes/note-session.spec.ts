import { TestBed } from '@angular/core/testing';
import { NOTE_LIBRARY } from '../../electron-api';
import { NoteSession, decideSwitch } from './note-session';

const action = { kind: 'import', projectId: 'work' } as const;
const note = {
  id: 'one',
  projectId: 'work',
  notebookId: 'work',
  title: 'Draft',
  tags: [],
  revision: 2,
  updatedAt: 2,
};

describe('note switching', () => {
  it('only replaces a dirty draft on explicit discard', () => {
    expect(decideSwitch(action, false, 'request')).toEqual({ kind: 'apply', action });
    expect(decideSwitch(action, true, 'request')).toEqual({ kind: 'prompt', action });
    expect(decideSwitch(action, true, 'discard')).toEqual({ kind: 'apply', action });
    expect(decideSwitch(action, true, 'cancel')).toEqual({ kind: 'cancel-import' });
    expect(decideSwitch(action, true, 'saved')).toEqual({ kind: 'cancel-import' });
    expect(decideSwitch(action, false, 'saved')).toEqual({ kind: 'apply', action });
    expect(decideSwitch({ kind: 'new' }, true, 'cancel')).toEqual({ kind: 'stay' });
    expect(decideSwitch(undefined, false, 'saved')).toEqual({ kind: 'stay' });
  });

  it('keeps later edits dirty while retaining the returned revision for the next save', async () => {
    const saveNote = vi
      .fn()
      .mockResolvedValueOnce(note)
      .mockRejectedValueOnce(new Error('Note revision conflict'));
    TestBed.overrideProvider(NOTE_LIBRARY, { useValue: { saveNote } });
    const session = TestBed.inject(NoteSession);
    session.edit();
    const saving = session.save('work', 'first', 'Draft');
    session.edit();
    await saving;
    expect(session.dirty()).toBe(true);
    expect(session.title()).toBe('Draft');
    await expect(session.save('work', 'second')).rejects.toThrow('Note revision conflict');
    expect(saveNote).toHaveBeenLastCalledWith({
      projectId: 'work',
      noteId: 'one',
      expectedRevision: 2,
      markdown: 'second',
    });
    expect(session.dirty()).toBe(true);
    session.load(undefined);
    expect(session.title()).toBe('Untitled');
    expect(session.dirty()).toBe(false);
  });
});

it('retains the original draft and revision if saving a conflict copy fails', async () => {
  const copyNote = vi
    .fn()
    .mockRejectedValueOnce(new Error('Disk full'))
    .mockResolvedValueOnce({ ...note, id: 'two' });
  TestBed.overrideProvider(NOTE_LIBRARY, { useValue: { copyNote } });
  const session = TestBed.inject(NoteSession);
  session.load(note);
  session.edit();
  await expect(session.save('work', 'local', 'Draft (copy)', true)).rejects.toThrow('Disk full');
  expect(session.id()).toBe('one');
  expect(session.dirty()).toBe(true);
  await session.save('work', 'local', 'Draft (copy)', true);
  expect(copyNote).toHaveBeenLastCalledWith('work', 'one', 'Draft (copy)', 'local');
  expect(session.id()).toBe('two');
  expect(session.dirty()).toBe(false);
});

it('renames without saving dirty Markdown and uses the new revision on save', async () => {
  const saveNote = vi.fn().mockResolvedValue({ ...note, title: 'Renamed', revision: 3 });
  TestBed.overrideProvider(NOTE_LIBRARY, { useValue: { saveNote } });
  const session = TestBed.inject(NoteSession);
  session.load(note);
  session.edit();
  await session.save('work', 'draft', 'Renamed');
  expect(saveNote).toHaveBeenCalledWith({
    projectId: 'work',
    noteId: 'one',
    expectedRevision: 2,
    title: 'Renamed',
  });
  expect(session.title()).toBe('Renamed');
  expect(session.dirty()).toBe(true);
  await session.save('work', 'draft');
  expect(saveNote).toHaveBeenLastCalledWith({
    projectId: 'work',
    noteId: 'one',
    expectedRevision: 3,
    markdown: 'draft',
  });
  expect(session.dirty()).toBe(false);
});

it('treats a cancelled temporary open like a cancelled import', () => {
  const request = { kind: 'temporary' } as const;
  expect(decideSwitch(request, true, 'request').kind).toBe('prompt');
  expect(decideSwitch(request, true, 'cancel').kind).toBe('cancel-import');
});

it('retains a failed rename on its original revision and retries before saving Markdown', async () => {
  const saveNote = vi
    .fn()
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ ...note, title: 'Changed', revision: 3 })
    .mockResolvedValueOnce({ ...note, title: 'Changed', revision: 4, markdown: 'body' });
  TestBed.overrideProvider(NOTE_LIBRARY, { useValue: { saveNote } });
  const session = TestBed.inject(NoteSession);
  session.load(note);
  session.editTitle('Changed');
  expect(session.dirty()).toBe(true);
  await expect(session.save('work', 'body')).rejects.toThrow('Offline');
  expect(session.titleInput()).toBe('Changed');
  expect(session.current()).toEqual(note);
  session.edit();
  await session.save('work', 'body');
  expect(saveNote).toHaveBeenNthCalledWith(2, {
    projectId: 'work',
    noteId: 'one',
    expectedRevision: 2,
    title: 'Changed',
  });
  expect(saveNote).toHaveBeenNthCalledWith(3, {
    projectId: 'work',
    noteId: 'one',
    expectedRevision: 3,
    markdown: 'body',
  });
  expect(session.dirty()).toBe(false);
  session.editTitle('Another title');
  session.load(undefined);
  expect(session.titleInput()).toBe('');
  expect(session.dirty()).toBe(false);
});
