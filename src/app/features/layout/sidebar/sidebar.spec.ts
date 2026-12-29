import { TestBed } from '@angular/core/testing';
import type { NoteSummary } from '../../../notes.types';
import { Sidebar } from './sidebar';

function note(title: string, updatedAt: number, tags: string[] = []): NoteSummary {
  return {
    id: title,
    projectId: 'work',
    notebookId: 'work',
    title,
    revision: 1,
    updatedAt,
    tags,
  };
}

describe('Sidebar', () => {
  it('places Templates directly below All notes', () => {
    const fixture = TestBed.createComponent(Sidebar);
    fixture.componentRef.setInput('expanded', true);
    fixture.detectChanges();
    const sidebar = fixture.nativeElement as HTMLElement;
    const buttons = Array.from(sidebar.querySelectorAll('button'));
    const allNotes = buttons.findIndex((button) => button.textContent.includes('All notes'));
    expect(buttons[allNotes + 1].textContent.trim()).toBe('Templates');
  });

  it('uses a stable tag color even when frequency changes', () => {
    const fixture = TestBed.createComponent(Sidebar);
    fixture.componentRef.setInput('expanded', true);
    const first = note('One', 1, ['Alpha', 'Beta']);
    fixture.componentRef.setInput('notes', [first]);
    fixture.detectChanges();
    const dots = () =>
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.tag-dot');
    const before = dots()[1].style.backgroundColor;
    expect(before).toMatch(/var\(--tag-/);
    fixture.componentRef.setInput('notes', [first, note('Two', 2, ['BETA'])]);
    fixture.detectChanges();
    expect(dots()[0].style.backgroundColor).toBe(before);
  });

  it('ranks all tags by frequency and exposes them as buttons', () => {
    const fixture = TestBed.createComponent(Sidebar);
    fixture.componentRef.setInput('expanded', true);
    fixture.componentRef.setInput('notes', [
      note('First', 2, ['Zeta', 'Echo', 'Delta', 'Charlie', 'Bravo', 'Alpha', 'Foxtrot']),
      note('Second', 1, ['zeta']),
    ]);
    fixture.detectChanges();
    const sidebar = fixture.nativeElement as HTMLElement;
    const tags = sidebar.querySelectorAll('section[aria-labelledby="common-tags-heading"] button');
    expect(Array.from(tags, (tag) => tag.querySelector('span')?.textContent)).toEqual([
      'Zeta',
      'Alpha',
      'Bravo',
      'Charlie',
      'Delta',
      'Echo',
      'Foxtrot',
    ]);
    expect(tags[0].querySelector('small')?.textContent).toBe('2');
    expect(tags[0].hasAttribute('aria-label')).toBe(false);
  });

  it('hides sidebar content when minimized and shows it when expanded', () => {
    const fixture = TestBed.createComponent(Sidebar);
    fixture.detectChanges();
    const content = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '.sidebar-content',
    );
    if (!content) throw new Error('Sidebar content not found');

    expect(content.hidden).toBe(true);
    fixture.componentRef.setInput('expanded', true);
    fixture.detectChanges();
    expect(content.hidden).toBe(false);
    fixture.componentRef.setInput('expanded', false);
    fixture.detectChanges();
    expect(content.hidden).toBe(true);
    fixture.destroy();
  });
});

it('excludes archived notes from active counts and tags and exposes the archive', () => {
  const fixture = TestBed.createComponent(Sidebar);
  fixture.componentRef.setInput('expanded', true);
  fixture.componentRef.setInput('notes', [
    note('Active', 1, ['ActiveTag']),
    { ...note('Archived', 2, ['ArchivedTag']), archived: true },
  ]);
  const selected = vi.fn();
  fixture.componentInstance.sectionSelected.subscribe(selected);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const buttons = Array.from(host.querySelectorAll('button'));
  expect(buttons.find((button) => button.textContent.includes('All notes'))?.textContent).toContain(
    '1',
  );
  expect(host.textContent).not.toContain('ArchivedTag');
  const archive = buttons.find((button) => button.textContent.includes('Archive'));
  expect(archive?.textContent).toContain('1');
  archive?.click();
  expect(selected).toHaveBeenCalledWith('archive');
});
