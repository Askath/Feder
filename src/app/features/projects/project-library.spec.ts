import { TestBed } from '@angular/core/testing';
import { NOTE_LIBRARY } from '../../electron-api';
import type { Explorer } from '../../notes.types';
import { ProjectLibrary } from './project-library';

const recent: Explorer = { notes: [], folders: [], sort: 'recent' };
const byName: Explorer = { ...recent, sort: 'name' };

it('ignores stale explorer responses and failures when the project changes', async () => {
  let finish!: (value: Explorer) => void;
  let fail!: (error: Error) => void;
  const getExplorer = vi
    .fn()
    .mockReturnValueOnce(
      new Promise<Explorer>((resolve) => {
        finish = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise<Explorer>((_, reject) => {
        fail = reject;
      }),
    );
  TestBed.overrideProvider(NOTE_LIBRARY, {
    useValue: {
      getProjects: vi
        .fn()
        .mockResolvedValue({ projects: [], lastProjectId: 'old', lastNoteId: null }),
      openProject: vi.fn().mockResolvedValue(byName),
      getExplorer,
    },
  });
  const library = TestBed.inject(ProjectLibrary);
  await library.initialize();
  const first = library.refresh();
  const second = library.refresh();
  await library.switchProject({ kind: 'open-project', projectId: 'new' });
  finish(recent);
  fail(new Error('old'));
  await Promise.all([first, second]);
  expect(library.projectId()).toBe('new');
  expect(library.explorer()).toEqual(byName);
  expect(library.error()).toBe('');
});

it('drops an external project list fetched before a local project was created', async () => {
  const original = { id: 'old', name: 'Old' };
  const created = { id: 'new', name: 'New' };
  let resolve!: (value: {
    projects: { id: string; name: string }[];
    lastProjectId: string;
    lastNoteId: null;
  }) => void;
  const getProjects = vi
    .fn()
    .mockResolvedValueOnce({ projects: [original], lastProjectId: 'old', lastNoteId: null })
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
  TestBed.overrideProvider(NOTE_LIBRARY, {
    useValue: {
      getProjects,
      createProject: vi.fn().mockResolvedValue(created),
      getExplorer: vi.fn().mockResolvedValue(recent),
    },
  });
  const library = TestBed.inject(ProjectLibrary);
  await library.initialize();
  const refresh = library.refresh(true);
  await library.switchProject({ kind: 'create-project', name: created.name });
  resolve({ projects: [original], lastProjectId: 'old', lastNoteId: null });
  expect(await refresh).toBe(false);
  expect(library.projects()).toEqual([created, original]);
  expect(library.projectId()).toBe('new');
});

it('keeps a project created after a pending import lookup and startup request', async () => {
  const created = { id: 'work', name: 'Work' };
  const delayed = Promise.withResolvers<{
    projects: { id: string; name: string }[];
    lastProjectId: string;
    lastNoteId: string;
  }>();
  TestBed.overrideProvider(NOTE_LIBRARY, {
    useValue: {
      getProjects: () => delayed.promise,
      createProject: vi.fn().mockResolvedValue(created),
    },
  });
  const library = TestBed.inject(ProjectLibrary);
  const startup = library.initialize();
  const lookup = library.importDestination();
  await library.switchProject({ kind: 'create-project', name: 'Work' });
  delayed.resolve({
    projects: [{ id: 'old', name: 'Old' }],
    lastProjectId: 'old',
    lastNoteId: 'old-note',
  });
  expect(await startup).toBeNull();
  expect((await lookup).destination).toBe('work');
  expect(library.projects()).toEqual([created]);
  expect(library.projectId()).toBe('work');
});

it('recovers a project for temporary imports even after startup and lookup both failed', async () => {
  const projects = [{ id: 'remote', name: 'Cloud' }];
  const getProjects = vi
    .fn()
    .mockRejectedValueOnce(Error('Offline'))
    .mockRejectedValueOnce(Error('Offline'))
    .mockResolvedValue({ projects, lastProjectId: 'remote', lastNoteId: null, remote: true });
  TestBed.overrideProvider(NOTE_LIBRARY, {
    useValue: { getProjects, getExplorer: vi.fn().mockResolvedValue(recent) },
  });
  const library = TestBed.inject(ProjectLibrary);
  await expect(library.initialize()).rejects.toThrow('Offline');
  await expect(library.importDestination()).rejects.toThrow('Offline');
  await library.refresh(true);
  expect(library.projectId()).toBe('remote');
  expect(library.remote()).toBe(true);
  expect(library.projects()).toEqual(projects);
});
