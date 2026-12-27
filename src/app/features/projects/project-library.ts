import { computed, inject, linkedSignal, Service, signal } from '@angular/core';
import { NOTE_LIBRARY } from '../../electron-api';
import type { Explorer, ExplorerSort, Folder, Project, ProjectAction } from '../../notes.types';

@Service()
export class ProjectLibrary {
  private readonly api = inject(NOTE_LIBRARY);
  private readonly selected = signal<string | undefined>(undefined);
  private readonly list = signal<Project[]>([]);
  private readonly data = linkedSignal({
    source: this.selected,
    computation: (): Explorer => ({ notes: [], folders: [], sort: 'recent' }),
  });
  private load = 0;
  readonly remote = signal(false);
  readonly projects = this.list.asReadonly();
  readonly projectId = this.selected.asReadonly();
  readonly explorer = this.data.asReadonly();
  readonly error = signal('');
  readonly projectName = computed(
    () => this.projects().find(({ id }) => id === this.projectId())?.name ?? 'Project',
  );
  private get bridge() {
    if (!this.api) throw new Error('Project library unavailable');
    return this.api;
  }

  async initialize(): Promise<string | null> {
    const load = this.load;
    const { projects, lastProjectId, lastNoteId, remote } = await this.bridge.getProjects();
    this.remote.set(!!remote);
    if (load !== this.load) return null;
    this.list.set(projects);
    this.selected.set(lastProjectId);
    return lastNoteId;
  }

  private importRequest = 0;
  async importDestination() {
    const request = ++this.importRequest;
    const load = this.load;
    const { projects: available, lastProjectId } = await this.bridge.getProjects();
    if (request === this.importRequest && load === this.load) this.list.set(available);
    const projects = this.projects();
    const current = this.projectId();
    const destination =
      current && projects.some(({ id }) => id === current) ? current : lastProjectId;
    return { projects, destination };
  }

  async switchProject(action: ProjectAction): Promise<void> {
    // Invalidate collection snapshots before yielding to the switch IPC.
    this.load++;
    if (action.kind === 'open-project') {
      const explorer = await this.bridge.openProject(action.projectId);
      this.selected.set(action.projectId);
      this.data.set(explorer);
    } else {
      const project = await this.bridge.createProject(action.name);
      this.list.update((projects) =>
        [...projects.filter((item) => item.id !== project.id), project].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
      this.selected.set(project.id);
    }
    this.error.set('');
    this.load++;
  }

  async refresh(external = false): Promise<boolean> {
    const load = ++this.load;
    let projectId = this.projectId();
    const current = () => load === this.load && projectId === this.projectId();
    try {
      if (external && !projectId) {
        await this.initialize();
        projectId = this.projectId();
        if (!current()) return false;
      } else if (external) {
        const { projects } = await this.bridge.getProjects();
        if (!current()) return false;
        this.list.set(projects);
      }
      if (!projectId) return true;
      const explorer = await this.bridge.getExplorer(projectId);
      if (current()) {
        this.data.set(explorer);
        this.error.set('');
        return true;
      }
    } catch {
      if (current()) this.error.set('Could not load notes for this project.');
    }
    return false;
  }

  async notesChanged(projectId?: string): Promise<void> {
    if (projectId) this.selected.set(projectId);
    await this.refresh();
  }

  async sort(projectId: string, sort: ExplorerSort): Promise<void> {
    await this.bridge.setExplorerSort(projectId, sort);
    void this.refresh();
  }

  async createFolder(projectId: string, name: string, parentId: string | null): Promise<Folder> {
    const folder = await this.bridge.createFolder(projectId, name, parentId);
    void this.refresh();
    return folder;
  }

  async moveNote(projectId: string, noteId: string, folderId: string | null): Promise<void> {
    await this.bridge.moveNote(projectId, noteId, folderId);
    void this.refresh();
  }
}
