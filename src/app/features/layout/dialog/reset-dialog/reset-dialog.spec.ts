import { TestBed } from '@angular/core/testing';
import { ELECTRON_API } from '../../../../electron-api';
import { ResetDialog } from './reset-dialog';
it.each(['denied', 'pending', 'unavailable'])(
  'offers no destructive action when %s',
  async (reason) => {
    TestBed.configureTestingModule({
      providers: [
        { provide: ELECTRON_API, useValue: { previewReset: () => Promise.resolve(reason) } },
      ],
    });
    const fixture = TestBed.createComponent(ResetDialog);
    fixture.detectChanges();
    const element = (fixture.nativeElement as HTMLElement).querySelector('dialog');
    if (!element) throw Error('Missing dialog');
    element.showModal = () => {
      element.open = true;
    };
    await fixture.componentInstance.show();
    fixture.detectChanges();
    const dialog = fixture.nativeElement as HTMLElement;
    expect(dialog.querySelector('input')).toBeNull();
    expect(dialog.querySelector('[role=alert]')?.textContent).toBeTruthy();
  },
);
