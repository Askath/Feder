import { RvButton, RvSelect } from '@askath/raven';
import { translate } from '../../../../language';
import { Component, ElementRef, output, signal, viewChild } from '@angular/core';
import type { Project } from '../../../../notes.types';
import { Dialog } from '../dialog';

@Component({
  selector: 'app-import-dialog',
  imports: [RvButton, RvSelect, Dialog],
  templateUrl: './import-dialog.html',
})
export class ImportDialog {
  protected readonly t = translate;
  private readonly dialog = viewChild.required(Dialog);
  private readonly projectSelect = viewChild.required<ElementRef<HTMLSelectElement>>('project');
  protected readonly loading = signal(false);
  private request = 0;
  protected readonly filename = signal('');
  protected readonly projects = signal<Project[]>([]);
  protected readonly defaultProjectId = signal('');
  readonly temporary = output();

  protected openTemporary(): void {
    this.dialog().close();
    this.temporary.emit();
  }

  readonly confirmed = output<string>();
  readonly canceled = output();

  get open(): boolean {
    return this.dialog().open;
  }

  async prepare(
    filename: string,
    load: () => Promise<{ projects: Project[]; destination: string }>,
  ): Promise<void> {
    this.loading.set(true);
    this.show(filename, [], '');
    const request = ++this.request;
    const result = await load().catch(() => undefined);
    if (request !== this.request) return;
    this.loading.set(false);
    if (result) {
      this.projects.set(result.projects);
      this.defaultProjectId.set(result.destination);
    }
  }

  show(filename: string, projects: Project[], defaultProjectId: string): void {
    this.filename.set(filename);
    this.projects.set(projects);
    this.defaultProjectId.set(defaultProjectId);
    const select = this.projectSelect().nativeElement;
    select.form?.reset();
    this.dialog().show();
    select.focus();
  }

  protected confirm(event: Event, projectId: string): void {
    event.preventDefault();
    if (!projectId) return;
    this.dialog().close();
    this.confirmed.emit(projectId);
  }

  protected cancel(): void {
    this.dialog().close();
    this.canceled.emit();
  }
}
