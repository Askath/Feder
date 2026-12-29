import { TestBed } from '@angular/core/testing';
import { ELECTRON_API } from '../../../../electron-api';
import { LibrarySettings } from './library-settings';

it('requires a new token when the server address changes', async () => {
  TestBed.overrideProvider(ELECTRON_API, {
    useValue: {
      getLibraryConnection: () =>
        Promise.resolve({
          remote: true,
          url: 'https://cloud.example.org',
          secure: true,
          hasToken: true,
        }),
    },
  });
  const fixture = TestBed.createComponent(LibrarySettings);
  const changed = vi.fn();
  fixture.componentInstance.changed.subscribe(changed);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const url = host.querySelector<HTMLInputElement>('input[type=url]');
  const token = host.querySelector<HTMLInputElement>('input[type=password]');
  if (!url || !token) throw Error('Missing fields');
  expect(host.querySelector('input[type=radio]')).toBeNull();
  expect(host.textContent).toContain(
    'Configure Feder-MCP separately with a server URL and access token.',
  );
  expect(host.textContent).not.toContain('SQLite');
  expect(token.value).toBe('');
  expect(token.required).toBe(false);
  url.value = 'https://other.example.org';
  url.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  expect(token.required).toBe(true);
  expect(changed).toHaveBeenLastCalledWith({ remote: true, url: url.value, token: '' });
});
