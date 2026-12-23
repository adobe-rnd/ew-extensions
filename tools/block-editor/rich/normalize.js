import { inertFragment } from '../rich-html.js';
import { childrenOf } from './annotations.js';

// A custom style is stored as a pattern around the text (`[[eyebrow|Text]]`) and edited as the paragraph's
// `style` attribute. Each direction below finds a paragraph's style and converts it to the other form.

// The size check rejects text where an overlapping prefix and suffix (`**` and `**`) share characters.
const hasPattern = ({ firstChild, lastChild, content }, { prefix, suffix }) => firstChild?.isText && lastChild.isText
  && !firstChild.marks.length && !lastChild.marks.length && content.size >= prefix.length + suffix.length
  && firstChild.text.startsWith(prefix) && lastChild.text.endsWith(suffix);

const FROM_STORAGE = {
  find: (node, styles) => (node.attrs.style ? undefined : styles.find((style) => hasPattern(node, style))),
  apply: (node, content, { name, prefix, suffix }) => node.type.create(
    { ...node.attrs, style: name },
    content.cut(prefix.length, content.size - suffix.length),
    node.marks,
  ),
};

const TO_STORAGE = {
  find: (node, styles) => styles.find((style) => style.name === node.attrs.style),
  apply: (node, content, { prefix, suffix }, { schema, deps: { wrapper: { Fragment } } }) => node.type.create(
    { ...node.attrs, style: null },
    Fragment.from(schema.text(prefix)).append(content).append(Fragment.from(schema.text(suffix))),
    node.marks,
  ),
};

// Rebuilds the tree, converting paragraph styles in one direction. DA keeps no marks on a line break.
function convert(node, context, direction) {
  if (node.isText) return node;
  if (node.type.name === 'hard_break') return node.mark([]);
  const children = childrenOf(node).map((child) => convert(child, context, direction));
  const content = context.deps.wrapper.Fragment.fromArray(children);
  const style = node.type === context.schema.nodes.paragraph && direction.find(node, context.styles);
  return style ? direction.apply(node, content, style, context) : node.type.create(node.attrs, content, node.marks);
}

function withYDoc({ Y }, use) {
  const ydoc = new Y.Doc();
  try { return use(ydoc); } finally { ydoc.destroy(); }
}

export function storageFragment(doc, context) {
  const stored = convert(doc, context, TO_STORAGE);
  return context.deps.wrapper.DOMSerializer.fromSchema(context.schema).serializeFragment(stored.content);
}

/** Copies blocks in storage form, so a custom style travels as its pattern and pastes back as that style. */
export function storageClipboard(context) {
  const serializer = context.deps.wrapper.DOMSerializer.fromSchema(context.schema);
  return {
    serializeFragment(content, options, target) {
      if (!content.firstChild?.isBlock) return serializer.serializeFragment(content, options, target);
      const doc = convert(context.schema.topNodeType.create(null, content), context, TO_STORAGE);
      return serializer.serializeFragment(doc.content, options, target);
    },
  };
}

export function parseStorage(root, context) {
  const doc = context.deps.wrapper.DOMParser.fromSchema(context.schema).parse(root, { preserveWhitespace: true });
  return convert(doc, context, FROM_STORAGE);
}

// DA's parser only reads a whole page, so the cell goes into a placeholder block on an otherwise empty page.
const asDaPage = (html) => `<body><header></header><main><div><div class="rich-codec"><div><div>${html}</div></div></div></div></main><footer></footer></body>`;
const DA_CELL = '.rich-codec > div > div';

/** Returns the HTML DA would store for `fragment`: it goes through DA's own load (aem2doc) and save (doc2aem). */
export function storeHtml(fragment, { deps: { wrapper, parser } }) {
  const cell = document.createElement('template');
  cell.content.append(fragment);
  return withYDoc(wrapper, (ydoc) => {
    parser.aem2doc(asDaPage(cell.innerHTML), ydoc);
    const stored = inertFragment(parser.doc2aem(ydoc)).querySelector(DA_CELL);
    if (!stored) throw new Error('Rich text storage conversion failed.');
    return stored.innerHTML;
  });
}

const throughYjs = (doc, { deps: { wrapper }, schema }) => withYDoc(wrapper, (ydoc) => {
  wrapper.prosemirrorToYXmlFragment(doc, ydoc.getXmlFragment('prosemirror'));
  return wrapper.yDocToProsemirror(schema, ydoc);
});

/** Puts a document in the exact form DA stores, so saving it again changes nothing. */
export function normalize(doc, context) {
  const styled = convert(doc, context, FROM_STORAGE); // style patterns typed as text become styles
  const parsed = parseStorage(storageFragment(styled, context), context); // drops what the schema can't hold
  const synced = throughYjs(parsed, context); // DA edits through Yjs
  const stored = storeHtml(storageFragment(synced, context), context);
  return parseStorage(inertFragment(stored), context);
}
