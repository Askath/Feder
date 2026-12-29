const { isScalar, isSeq, parseDocument } = require('yaml');

function parseFrontMatter(markdown) {
  const frontMatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)(?<=\n)---[ \t]*(?=\r?\n|$)/.exec(markdown);
  if (!frontMatter) return;
  const document = parseDocument(frontMatter[1]);
  if (!document.errors.length) return document;
}

function parseTags(document) {
  if (!document) return [];
  const field = document.get('tags', true);
  const values = isSeq(field)
    ? field.items.filter(isScalar).map(({ value }) => value)
    : isScalar(field) && typeof field.value === 'string'
      ? field.value.split(',')
      : [];
  const tags = new Map();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const name = value.trim().normalize('NFC');
    const key = name.toLowerCase();
    if (name && !tags.has(key)) tags.set(key, name);
  }
  return [...tags.values()];
}

function markdownBody(markdown) {
  const frontMatter = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?(?<=\n)---[ \t]*(?:\r?\n|$)/.exec(markdown);
  return frontMatter ? markdown.slice(frontMatter[0].length).replace(/^\r?\n/, '') : markdown;
}

function explorerTemplate(prefix) {
  if (!prefix.includes('show_template_in_explorer')) return {};
  const value = parseFrontMatter(prefix)?.get('show_template_in_explorer');
  return typeof value === 'string' && value.trim() ? { templateType: value.trim() } : {};
}

function explorerExcerpt(prefix) {
  const body = markdownBody(prefix);
  // A long header can outlast the 512-character SQL prefix. Omit the
  // excerpt rather than displaying metadata or fetching the entire note.
  if (body === prefix && /^\uFEFF?---[ \t]*(?:\r?\n|$)/.test(prefix)) return '';
  return body
    .replace(/^# .+?(?:\r?\n|$)/, '')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/[*#_`>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 144);
}

module.exports = { parseFrontMatter, parseTags, markdownBody, explorerExcerpt, explorerTemplate };
