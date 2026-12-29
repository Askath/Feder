import { parseFederLink } from '../notes/feder-link';
import { translate } from '../../language';
import { resolveTheme } from '../../themes/themes';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified, type Plugin } from 'unified';

const markdownToHtml = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeSanitize, {
    protocols: {
      ...defaultSchema.protocols,
      href: [...(defaultSchema.protocols?.['href'] ?? []), 'feder'],
    },
  });

const decoratePreview: Plugin<[], ReturnType<typeof markdownToHtml.runSync>> = () => (tree) => {
  for (const node of tree.children) {
    decorateElement(node);
    if (node.type !== 'element' || !node.position) continue;
    node.properties['dataSourceLine'] = node.position.start.line;
    if (node.tagName === 'pre') node.properties.className = ['code-block'];
  }
};

type HtmlNode = ReturnType<typeof markdownToHtml.runSync>['children'][number];

function decorateElement(node: HtmlNode): void {
  if (node.type !== 'element') return;
  if (
    node.tagName === 'a' &&
    /^feder:/i.test(node.properties.href ?? '') &&
    !parseFederLink(node.properties.href ?? '')
  ) {
    delete node.properties.href;
  }
  if (node.tagName === 'img') {
    const src = node.properties.src ?? '';
    if (!/^https?:\/\//i.test(src)) {
      delete node.properties.src;
      const match = /^attachment\/([a-f0-9-]{36})$/.exec(src);
      if (match) node.properties['dataAttachment'] = match[1];
    }
  }
  if (node.tagName === 'input' && node.properties.type === 'checkbox') {
    node.properties.ariaLabel = translate('Task');
  }
  node.children.forEach(decorateElement);
}

export interface Addition {
  from: number;
  to: number;
}

// Markdown escapes, character references and HTML line endings can shrink source text.
function renderedRanges(raw: string, start: number, code: boolean, additions: readonly Addition[]) {
  const ranges = additions.map(({ from, to }) => ({ from: from - start, to: to - start }));
  const tokens = code
    ? /\r\n/g
    : /\r\n|\\[!-/:-@[-`{-~]|&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|[a-zA-Z]\w*);/g;
  let removed = 0;
  for (const match of raw.matchAll(tokens)) {
    const token = match[0];
    const length = token.startsWith('&')
      ? new DOMParser().parseFromString('x' + token, 'text/html').body.textContent.length - 1
      : 1;
    const delta = token.length - length;
    if (!delta) continue;
    const before = match.index - removed;
    for (const range of ranges) {
      if (range.from > before) range.from = Math.max(before, range.from - delta);
      if (range.to > before) range.to = Math.max(before + length, range.to - delta);
    }
    removed += delta;
  }
  return ranges;
}

function locateAdditions(
  node: HtmlNode,
  source: string,
  additions: readonly Addition[],
  ranges: Addition[][],
): void {
  if (node.type !== 'element') return;
  node.children.forEach((child, index) => {
    if (child.type !== 'text') {
      locateAdditions(child, source, additions, ranges);
      return;
    }
    const position = node.tagName === 'code' ? node.position : child.position;
    const start = position?.start.offset;
    const end = position?.end.offset;
    if (start === undefined || end === undefined) return;
    const overlapping = additions.filter((r) => r.from < end && r.to > start);
    if (!overlapping.length) return;
    const code = node.tagName === 'code';
    const raw = source.slice(start, end);
    const fence = code && /^(?:`{3,}|~{3,})[^\n]*\n/.exec(raw);
    const skip = fence ? fence[0].length : code ? Math.max(0, raw.indexOf(child.value)) : 0;
    const id = ranges.push(renderedRanges(raw.slice(skip), start + skip, code, overlapping)) - 1;
    if (code) {
      node.properties['dataAdditionIndex'] = id;
    } else {
      node.children[index] = {
        type: 'element',
        tagName: 'span',
        properties: { dataAdditionIndex: id },
        children: [child],
      };
    }
  });
}

function markAdditions(document: Document, ranges: Addition[][]): void {
  for (const element of document.querySelectorAll<HTMLElement>('[data-addition-index]')) {
    const additions = ranges[Number(element.dataset['additionIndex'])];
    delete element.dataset['additionIndex'];
    let offset = 0;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
      const length = node.length;
      // Split right to left so earlier offsets stay valid.
      for (let i = additions.length - 1; i >= 0; i--) {
        const from = Math.max(0, additions[i].from - offset);
        const to = Math.min(length, additions[i].to - offset);
        if (to <= 0) break;
        if (from >= to) continue;
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, to);
        const span = document.createElement('span');
        span.className = 'remote-addition';
        range.surroundContents(span);
      }
      offset += length;
    }
    if (element.tagName === 'SPAN') element.replaceWith(...element.childNodes);
  }
}

const processor = markdownToHtml().use(decoratePreview).use(rehypeStringify);
let nextDiagramId = 0;

export async function renderMarkdown(
  md: string,
  theme: string,
  resolveImage?: (id: string) => Promise<string | null>,
  additions: readonly Addition[] = [],
): Promise<string> {
  // Preserve source line numbers for scroll sync while excluding YAML from Markdown.
  const block = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)(?<=\n)---[ \t]*(?=\r?\n|$)/.exec(md);
  const body = block ? block[0].replace(/[^\r\n]/g, ' ') + md.slice(block[0].length) : md;
  const ranges: Addition[][] = [];
  const tree = processor.runSync(processor.parse(body));
  if (additions.length) {
    for (const node of tree.children) locateAdditions(node, body, additions, ranges);
  }
  const yaml = block?.[1].replace(/\r?\n$/, '');
  const content = processor.stringify(tree);
  const document = new DOMParser().parseFromString(content, 'text/html');
  await Promise.all(
    [...document.querySelectorAll('img:not([src])')].map(async (image) => {
      const id = image.getAttribute('data-attachment');
      const url = id && (await resolveImage?.(id));
      if (url) image.setAttribute('src', url);
      else image.replaceWith(image.getAttribute('alt') ?? '');
    }),
  );
  if (yaml !== undefined) {
    const pre = document.createElement('pre');
    pre.className = 'code-block front-matter';
    pre.dataset['sourceLine'] = '1';
    pre.setAttribute('aria-label', translate('Front matter'));
    pre.setAttribute('role', 'group');
    const code = document.createElement('code');
    code.className = 'language-yaml';
    code.textContent = yaml;
    if (additions.length) {
      const start = md.indexOf('\n') + 1;
      code.dataset['additionIndex'] = String(
        ranges.push(additions.map(({ from, to }) => ({ from: from - start, to: to - start }))) - 1,
      );
    }
    pre.append(code);
    document.body.prepend(pre);
  }
  const codeBlocks = [...document.querySelectorAll<HTMLPreElement>('pre.code-block')];
  codeBlocks.forEach((pre) => {
    pre.setAttribute('tabindex', '0');
  });
  const diagrams = codeBlocks
    .map((pre) => ({ pre, code: pre.querySelector('code.language-mermaid') }))
    .filter((item): item is { pre: HTMLPreElement; code: HTMLElement } => item.code !== null);

  const highlightable = codeBlocks.filter(
    (pre) => pre.querySelector('code:not(.language-mermaid)') !== null,
  );
  if (highlightable.length) {
    const hljs = (await import('highlight.js/lib/common')).default;
    for (const pre of highlightable) {
      const code = pre.querySelector<HTMLElement>('code:not(.language-mermaid)');
      if (code) hljs.highlightElement(code);
    }
  }

  if (additions.length) markAdditions(document, ranges);
  if (diagrams.length) await renderDiagrams(document, diagrams, theme);
  return document.body.innerHTML;
}

async function renderDiagrams(
  document: Document,
  diagrams: { pre: HTMLPreElement; code: HTMLElement }[],
  theme: string,
): Promise<void> {
  const mermaid = await import('mermaid');
  mermaid.default.initialize({
    theme: resolveTheme(theme).dark ? 'dark' : 'default',
    securityLevel: 'strict',
    startOnLoad: false,
    suppressErrorRendering: true,
    // The standard Mermaid 13 renderer uses native SVG labels without the HTML-label plugin.
    imageLabels: false,
    secure: [
      'securityLevel',
      'secure',
      'startOnLoad',
      'maxTextSize',
      'maxEdges',
      'suppressErrorRendering',
      'htmlLabels',
      'imageLabels',
      'themeCSS',
      'fontFamily',
      'altFontFamily',
    ],
  });
  await Promise.all(
    diagrams.map(async ({ pre, code }) => {
      try {
        const { svg } = await mermaid.default.render(
          `feder-diagram-${String(nextDiagramId++)}`,
          code.textContent,
        );
        const figure = document.createElement('figure');
        figure.className = 'mermaid-diagram';
        figure.dataset['sourceLine'] = pre.dataset['sourceLine'] ?? '';
        figure.setAttribute('role', 'img');
        figure.setAttribute('aria-label', translate('Mermaid diagram'));
        figure.innerHTML = svg;
        // Mermaid 13's SVG has an img role even when no accessible title was provided.
        const diagram = figure.querySelector('svg');
        if (
          diagram &&
          !diagram.getAttribute('aria-label')?.trim() &&
          !diagram.getAttribute('aria-labelledby')?.trim() &&
          !diagram.querySelector(':scope > title')?.textContent.trim()
        ) {
          diagram.setAttribute('aria-label', translate('Mermaid diagram'));
        }
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        const source = document.createElement('pre');
        const sourceCode = document.createElement('code');
        summary.textContent = translate('Diagram source');
        sourceCode.textContent = code.textContent;
        source.append(sourceCode);
        details.append(summary, source);
        pre.replaceWith(figure, details);
      } catch (renderError) {
        console.error(renderError);
        const error = document.createElement('p');
        error.className = 'mermaid-error';
        error.setAttribute('role', 'status');
        error.textContent = translate('Could not render Mermaid diagram.');
        pre.after(error);
      }
    }),
  );
}
