import type { ThemeDefinition } from '@fsegurai/codemirror-theme-bundle';
import {
  defineTheme,
  materialLightDefinition,
  materialLight,
  monokaiDefinition,
} from '@fsegurai/codemirror-theme-bundle';

export const monokaiYellowDefinition: ThemeDefinition = {
  ...monokaiDefinition,
  syntax: {
    ...monokaiDefinition.syntax,
    property: { ...monokaiDefinition.syntax.property, color: '#ffd866' },
    className: { ...monokaiDefinition.syntax.className, color: '#ffd866' },
    attribute: { ...monokaiDefinition.syntax.attribute, color: '#ffd866' },
    processingInstruction: { ...monokaiDefinition.syntax.processingInstruction, color: '#ffd866' },
    heading: { ...monokaiDefinition.syntax.heading, color: 'var(--editor-heading)' },
    headingLevel: { ...monokaiDefinition.syntax.headingLevel, color: 'var(--editor-heading)' },
    monospace: { ...monokaiDefinition.syntax.monospace, color: 'var(--editor-code)' },
    list: { ...monokaiDefinition.syntax.list, color: '#ffd866' },
  },
};
const monokaiYellow = defineTheme(monokaiYellowDefinition).extension;

function ravenEditor(base: ThemeDefinition) {
  const { syntax } = base;
  return defineTheme({
    ...base,
    name: base.dark ? 'Raven Dark' : 'Raven Light',
    syntax: {
      ...syntax,
      heading: { ...syntax.heading, color: 'var(--editor-heading)' },
      headingLevel: { ...syntax.headingLevel, color: 'var(--editor-heading)' },
      monospace: { ...syntax.monospace, color: 'var(--editor-code)' },
      list: { ...syntax.list, color: 'var(--accent)' },
      strong: { ...syntax.strong, color: 'var(--ink)' },
      emphasis: { ...syntax.emphasis, color: 'var(--accent)' },
      url: { ...syntax.url, color: 'var(--link)' },
      link: { ...syntax.link, color: 'var(--link)' },
      keyword: { ...syntax.keyword, color: 'var(--syntax-keyword)' },
      string: { ...syntax.string, color: 'var(--syntax-string)' },
      number: { ...syntax.number, color: 'var(--syntax-number)' },
    },
  }).extension;
}

// Saved IDs distinguish palettes. Raven reads the light/dark mode from the root.
export const themes = [
  { id: 'dark', palette: 'notebooks', label: 'Notebooks Dark', dark: true, editor: monokaiYellow },
  {
    id: 'light',
    palette: 'notebooks',
    label: 'Notebooks Light',
    dark: false,
    editor: materialLight,
  },
  {
    id: 'raven-dark',
    palette: 'raven',
    label: 'Raven Dark',
    dark: true,
    editor: ravenEditor(monokaiDefinition),
  },
  {
    id: 'raven-light',
    palette: 'raven',
    label: 'Raven Light',
    dark: false,
    editor: ravenEditor(materialLightDefinition),
  },
];

export function resolveTheme(id?: string) {
  return themes.find((theme) => theme.id === id) ?? themes[0];
}
