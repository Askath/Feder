import { TestBed } from '@angular/core/testing';
import { ELECTRON_API } from '../../electron-api';
import { AiDialog } from './ai-dialog';

describe('AI dialog', () => {
  it('cancels the request and ignores late previews when closed', async () => {
    const cancelAI = vi.fn();
    let preview!: (value: string) => void;
    let finish!: (value: string) => void;
    const runAI = (_: unknown, update: typeof preview) => {
      preview = update;
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    };
    TestBed.overrideProvider(ELECTRON_API, { useValue: { runAI, cancelAI } });
    const fixture = TestBed.createComponent(AiDialog);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const dialog = host.querySelector('dialog');
    if (!dialog) throw new Error('Missing AI dialog');
    dialog.showModal = () => {
      dialog.open = true;
    };
    dialog.close = () => {
      dialog.open = false;
    };
    fixture.componentInstance.showQuestion('project');
    fixture.detectChanges();
    const input = host.querySelector('input');
    if (!input) throw new Error('Missing question');
    input.value = 'When?';
    host.querySelector('form')?.dispatchEvent(new Event('submit'));
    preview('Tomorrow');
    fixture.detectChanges();
    expect(host.textContent).toContain('Tomorrow');
    host.querySelector<HTMLButtonElement>('[aria-label="Close"]')?.click();
    expect(cancelAI).toHaveBeenCalledOnce();
    fixture.componentInstance.showQuestion('other');
    preview('Late');
    finish('Late');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('[aria-label="Answer"]')).toBeNull();
  });

  it('only replaces text after explicit approval', async () => {
    let finish!: (value: string) => void;
    const runAI = vi.fn((_: unknown, preview: (text: string) => void) => {
      preview('Up');
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    });
    TestBed.overrideProvider(ELECTRON_API, { useValue: { runAI } });
    const fixture = TestBed.createComponent(AiDialog);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const dialog = host.querySelector('dialog');
    if (!dialog) throw new Error('Missing AI dialog');
    dialog.showModal = () => (dialog.open = true);
    dialog.close = () => (dialog.open = false);
    const apply = vi.fn().mockReturnValue(true);
    fixture.componentInstance.showWriting({ text: 'Original', apply });
    fixture.detectChanges();
    expect(host.querySelector('input')?.value).toBe('');
    Array.from(host.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === 'Proofread')
      ?.click();
    fixture.detectChanges();
    expect(host.querySelector('[aria-label="Suggested Markdown"]')?.textContent.trim()).toBe('Up');
    expect(host.textContent).not.toContain('Apply');
    finish('Updated');
    await runAI.mock.results[0].value;
    fixture.detectChanges();
    await fixture.whenStable();
    expect(runAI).toHaveBeenCalledWith(
      { mode: 'write', prompt: 'Proofread', text: 'Original' },
      expect.any(Function),
    );
    expect(apply).not.toHaveBeenCalled();
    Array.from(host.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === 'Apply')
      ?.click();
    expect(apply).toHaveBeenCalledWith('Updated');
  });
});
