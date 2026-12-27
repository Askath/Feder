import { describe, expect, it } from 'vitest';
import { applyLanguage, interfaceLanguage, resolveLanguage, translate } from './language';
import translations from '../../electron/main/de.json';

describe('interface language', () => {
  it('uses the system locale only when requested', () => {
    expect(resolveLanguage('system', 'de-AT')).toBe('de');
    expect(resolveLanguage('system', 'fr')).toBe('en');
    expect(resolveLanguage('en', 'de')).toBe('en');
  });
  it('switches labels without translating unknown values', async () => {
    const initial = interfaceLanguage();
    try {
      await applyLanguage('de');
      expect(translate('New note')).toBe('Neue Notiz');
      expect(translate('Personal draft')).toBe('Personal draft');
      expect(Object.values(translations).every((value) => value.trim())).toBe(true);
      await applyLanguage('en');
      expect(translate('New note')).toBe('New note');
    } finally {
      await applyLanguage(initial);
    }
  });
});
