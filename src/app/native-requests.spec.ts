import { TestBed } from '@angular/core/testing';
import { ELECTRON_API } from './electron-api';
import { NativeRequests } from './native-requests';

it('keeps shortcuts available after dismissing a dialog and rechecks on an import event', async () => {
  let notifyImport: (() => void) | undefined;
  const unsubscribe = vi.fn();
  const peekImport = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('Plan.md');
  TestBed.configureTestingModule({
    providers: [
      NativeRequests,
      {
        provide: ELECTRON_API,
        useValue: {
          takeProjectMenu: vi.fn().mockResolvedValue(null),
          peekImport,
          onImportAvailable: (notify: () => void) => {
            notifyImport = notify;
            return unsubscribe;
          },
          onProjectMenuAvailable: () => unsubscribe,
          onOpenNoteRequested: () => unsubscribe,
          onMoveNoteRequested: () => unsubscribe,
        },
      },
    ],
  });
  const requests = TestBed.inject(NativeRequests);
  const ui = {
    busy: () => requests.checking,
    project: vi.fn(),
    open: vi.fn(),
    error: vi.fn(),
    importFile: vi.fn().mockResolvedValue(undefined),
  };
  const check = () => requests.check(ui);
  requests.listen(() => void check(), vi.fn(), vi.fn());
  await check();
  const dismissed = check();
  expect(requests.checking).toBe(false);
  await dismissed;
  expect(peekImport).toHaveBeenCalledOnce();
  notifyImport?.();
  await vi.waitFor(() => {
    expect(ui.importFile).toHaveBeenCalledWith('Plan.md');
  });
});
