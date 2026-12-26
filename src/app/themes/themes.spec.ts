import { resolveTheme, themes } from './themes';

describe('theme registry', () => {
  it('resolves registered themes and falls back for missing themes', () => {
    for (const theme of themes) expect(resolveTheme(theme.id)).toBe(theme);
    expect(resolveTheme('removed-theme')).toBe(themes[0]);
    expect(resolveTheme()).toBe(themes[0]);
  });
});

it('uses the dark palette for Markdown headings and inline code', async () => {
  const { monokaiYellowDefinition } = await import('./themes');
  const { heading, headingLevel, monospace } = monokaiYellowDefinition.syntax;
  expect(heading.color).toBe('var(--editor-heading)');
  expect(headingLevel?.color).toBe(heading.color);
  expect(monospace?.color).toBe('var(--editor-code)');
});
