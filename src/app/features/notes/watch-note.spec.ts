import type { NoteLibrary } from '../../notes.types';
import type { NoteSession } from './note-session';
import { watchNote } from './watch-note';

it('refreshes project and explorer caches even without an active note, only on changes', async () => {
  vi.useFakeTimers();
  let version = '1';
  const changedNote = vi.fn();
  const api = {
    libraryVersion: vi.fn(() => Promise.resolve(version)),
    changedNote,
  } as unknown as NoteLibrary;
  const session = { current: () => undefined } as unknown as NoteSession;
  const refresh = vi.fn(() => Promise.resolve(true));
  const stop = watchNote(api, session, () => false, vi.fn(), vi.fn(), refresh);
  try {
    await vi.advanceTimersByTimeAsync(1200);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1200);
    expect(refresh).toHaveBeenCalledTimes(1);
    version = '2';
    await vi.advanceTimersByTimeAsync(1200);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(changedNote).not.toHaveBeenCalled();
  } finally {
    stop();
    vi.useRealTimers();
  }
});

const currentNote = { id: 'one', projectId: 'project', revision: 1 };
const remoteNote = { ...currentNote, revision: 2, markdown: 'remote' };

it('does not drop a local edit arriving during a pending revision check', async () => {
  vi.useFakeTimers();
  let dirty = false;
  let resolve!: (note: unknown) => void;
  const changedNote = vi.fn(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const api = {
    libraryVersion: vi.fn(() => Promise.resolve('1')),
    changedNote,
  } as unknown as NoteLibrary;
  const load = vi.fn();
  const session = {
    current: () => currentNote,
    dirty: () => dirty,
    load,
  } as unknown as NoteSession;
  const reload = vi.fn();
  const conflict = vi.fn();
  const stop = watchNote(
    api,
    session,
    () => false,
    reload,
    conflict,
    vi.fn(() => Promise.resolve(true)),
  );
  try {
    await vi.advanceTimersByTimeAsync(1200);
    dirty = true;
    resolve(remoteNote);
    await vi.advanceTimersByTimeAsync(0);
    expect(conflict).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1200);
    expect(changedNote).toHaveBeenLastCalledWith('project', 'one', 2);
    resolve(null);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it('ignores a pending remote revision after switching to another note', async () => {
  vi.useFakeTimers();
  let current = currentNote;
  let resolve!: (note: unknown) => void;
  const changedNote = vi.fn(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const api = {
    libraryVersion: vi.fn(() => Promise.resolve('1')),
    changedNote,
  } as unknown as NoteLibrary;
  const load = vi.fn();
  const session = {
    current: () => current,
    dirty: () => false,
    load,
  } as unknown as NoteSession;
  const reload = vi.fn();
  const conflict = vi.fn();
  const stop = watchNote(
    api,
    session,
    () => false,
    reload,
    conflict,
    vi.fn(() => Promise.resolve(true)),
  );
  try {
    await vi.advanceTimersByTimeAsync(1200);
    current = { ...current, id: 'two' };
    resolve(remoteNote);
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(conflict).not.toHaveBeenCalled();
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it('still checks the active note when refreshing the explorer fails and retries the refresh', async () => {
  vi.useFakeTimers();
  const api = {
    libraryVersion: vi.fn(() => Promise.resolve('1')),
    changedNote: vi.fn(() => Promise.resolve(remoteNote)),
  } as unknown as NoteLibrary;
  const session = {
    current: () => currentNote,
    dirty: () => false,
    load: vi.fn(),
  } as unknown as NoteSession;
  const reload = vi.fn();
  const refresh = vi.fn().mockRejectedValueOnce(Error('busy')).mockResolvedValue(true);
  const stop = watchNote(api, session, () => false, reload, vi.fn(), refresh);
  try {
    await vi.advanceTimersByTimeAsync(1200);
    expect(reload).toHaveBeenCalledWith(remoteNote);
    await vi.advanceTimersByTimeAsync(1200);
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it('handles a reset before refreshing stale notes', async () => {
  vi.useFakeTimers();
  const reset = vi.fn();
  const refresh = vi.fn();
  const stop = watchNote(
    { libraryVersion: () => Promise.resolve('library-reset') } as unknown as NoteLibrary,
    { current: () => undefined } as unknown as NoteSession,
    () => false,
    vi.fn(),
    vi.fn(),
    refresh,
    () => false,
    reset,
  );
  try {
    await vi.advanceTimersByTimeAsync(1200);
    expect(reset).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    stop();
    vi.useRealTimers();
  }
});
