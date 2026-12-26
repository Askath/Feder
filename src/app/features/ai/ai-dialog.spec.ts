import { TestBed } from '@angular/core/testing';
import { ELECTRON_API } from '../../electron-api';
import { AiDialog } from './ai-dialog';

describe('AI dialog', () => {
  it('only replaces text after explicit approval', async () => {
    const runAI = vi.fn().mockResolvedValue('Updated');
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
    await fixture.whenStable();
    expect(runAI).toHaveBeenCalledWith({ mode: 'write', prompt: 'Proofread', text: 'Original' });
    expect(apply).not.toHaveBeenCalled();
    Array.from(host.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === 'Apply')
      ?.click();
    expect(apply).toHaveBeenCalledWith('Updated');
  });
});
