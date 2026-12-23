import { inertFragment } from '../rich-html.js';
import { childrenOf } from './annotations.js';

// DA keeps no marks on a line break, so the tree is rebuilt without them.
function unmarkBreaks(node, Fragment) {
  if (node.isText) return node;
  if (node.type.name === 'hard_break') return node.mark([]);
  const children = childrenOf(node).map((child) => unmarkBreaks(child, Fragment));
  return node.type.create(node.attrs, Fragment.fromArray(children), node.marks);
}

function withYDoc({ Y }, use) {
  const ydoc = new Y.Doc();
  try { return use(ydoc); } finally { ydoc.destroy(); }
}

export const storageFragment = (doc, { deps: { wrapper }, schema }) => wrapper.DOMSerializer.fromSchema(schema)
  .serializeFragment(unmarkBreaks(doc, wrapper.Fragment).content);

export const parseStorage = (root, { deps: { wrapper }, schema }) => unmarkBreaks(
  wrapper.DOMParser.fromSchema(schema).parse(root, { preserveWhitespace: true }),
  wrapper.Fragment,
);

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
  const parsed = parseStorage(storageFragment(doc, context), context); // drops what the schema can't hold
  const synced = throughYjs(parsed, context); // DA edits through Yjs
  const stored = storeHtml(storageFragment(synced, context), context);
  return parseStorage(inertFragment(stored), context);
}
