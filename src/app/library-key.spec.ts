import { libraryKey, selectStorage } from './library-key';
it('keeps existing local keys and isolates migrated note IDs across cloud origins', () => {
  for (const key of ['notebooks.pins', 'notebooks.favorites', 'feder.read-revisions']) {
    selectStorage({ remote: true, url: 'https://one.example' });
    const first = libraryKey(key);
    selectStorage({ remote: true, url: 'https://two.example' });
    expect(libraryKey(key)).not.toBe(first);
    selectStorage({ remote: true, url: 'https://one.example' });
    expect(libraryKey(key)).toBe(first);
    selectStorage({ remote: false, url: 'https://one.example' });
    expect(libraryKey(key)).toBe(key);
    expect(first).not.toBe(key);
  }
});

it('isolates managed libraries on one loopback address', () => {
  const server = { remote: true, url: '' };
  selectStorage({ ...server, libraryId: 'local' });
  const first = libraryKey('pins');
  selectStorage({ ...server, libraryId: 'remote' });
  expect(libraryKey('pins')).not.toBe(first);
});
