import type { LibraryConnectionInfo } from './notes.types';

// A library change reloads this renderer. Legacy keys belong to SQLite.
let prefix = '';
export function selectStorage(info: Pick<LibraryConnectionInfo, 'url' | 'remote'>) {
  prefix = info.remote ? 'cloud:' + info.url + ':' : '';
}
export function libraryKey(key: string) {
  return prefix + key;
}
