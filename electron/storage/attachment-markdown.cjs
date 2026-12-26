const { parse, postprocess, preprocess } = require('micromark');
const { unified } = require('unified');
const { default: remarkParse } = require('remark-parse');
const { default: remarkGfm } = require('remark-gfm');

const parser = unified().use(remarkParse).use(remarkGfm).freeze();
const attachmentUrl = /^attachment\/([a-f0-9-]{36})$/;

function attachmentDestinations(markdown) {
  // Exclude the YAML block exactly as preview does. Keep absolute offsets for
  // patching the source, without serializing Markdown or changing other text.
  const header = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?(?<=\n)---[ \t]*(?=\r?\n|$)/.exec(markdown);
  const offset = header?.[0].length ?? (markdown.startsWith('\uFEFF') ? 1 : 0);
  const body = markdown.slice(offset);
  const tree = parser.parse(body);
  const imageReferences = new Set();
  const definitions = new Map();
  const targets = new Map();
  function target(node) {
    const match = attachmentUrl.exec(node.url);
    if (match) targets.set(node.position.start.offset, match[1]);
  }
  function visit(node) {
    if (node.type === 'image') target(node);
    if (node.type === 'imageReference') imageReferences.add(node.identifier);
    if (node.type === 'definition' && !definitions.has(node.identifier))
      definitions.set(node.identifier, node);
    for (const child of node.children ?? []) visit(child);
  }
  visit(tree);
  for (const identifier of imageReferences) {
    const definition = definitions.get(identifier);
    if (definition) target(definition);
  }
  if (!targets.size) return [];

  // The AST resolves image references and decodes escaped/entity URL text;
  // micromark gives us the precise destination spans of those selected nodes.
  // Never search for attachment-looking text in alt text, titles or code.
  const events = postprocess(
    parse({ extensions: parser.data('micromarkExtensions') })
      .document()
      .write(preprocess()(body, undefined, true)),
  );
  const destinations = [];
  const parents = [];
  for (const [event, token] of events) {
    if (event === 'exit') {
      parents.pop();
      continue;
    }
    if (
      token.type === 'resourceDestinationString' ||
      token.type === 'definitionDestinationString'
    ) {
      const owner = parents.findLast(({ type }) => ['image', 'link', 'definition'].includes(type));
      const id = owner && targets.get(owner.start.offset);
      if (id)
        destinations.push({ id, from: offset + token.start.offset, to: offset + token.end.offset });
    }
    parents.push(token);
  }
  return destinations;
}

module.exports = { attachmentDestinations };
