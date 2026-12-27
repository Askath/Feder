import { TestBed } from '@angular/core/testing';
import { ELECTRON_API } from '../../electron-api';
import { EditorSettings } from './editor-preferences';

it('waits for loaded preferences and retains them if the toolbar write fails', async () => {
  const saveEditorPreferences = vi.fn().mockRejectedValue(new Error('Write failed'));
  const preferences = { fontFamily: 'menlo', fontSize: 20, theme: 'light' };
  TestBed.overrideProvider(ELECTRON_API, {
    useValue: {
      getEditorPreferences: () => Promise.resolve(preferences),
      saveEditorPreferences,
    },
  });
  const settings = TestBed.inject(EditorSettings);
  await expect(settings.toggleTheme()).rejects.toThrow('Write failed');
  expect(saveEditorPreferences).toHaveBeenCalledWith({ ...preferences, theme: 'dark' });
  expect(settings.current()).toEqual(preferences);
  expect(settings.saving()).toBe(false);
});

it('supports local theme changes without Electron', async () => {
  const settings = TestBed.inject(EditorSettings);
  await settings.toggleTheme();
  expect(settings.dark()).toBe(false);
});

it('keeps Raven active when toggling modes and preserves editor preferences', async () => {
  const settings = TestBed.inject(EditorSettings);
  const preferences = { fontFamily: 'menlo', fontSize: 17, theme: 'raven-dark' } as const;
  await settings.ready;
  await settings.save(preferences);
  await settings.toggleTheme();
  expect(settings.current()).toEqual({ ...preferences, theme: 'raven-light' });
  expect(settings.dark()).toBe(false);
  await settings.toggleTheme();
  expect(settings.current()).toEqual(preferences);
  expect(settings.dark()).toBe(true);
});
