import { expect } from '@esm-bundle/chai';
import { normalize } from '../../../../tools/block-editor/rich/normalize.js';
import {
  codec, context, deps, schema,
} from '../fixtures/rich/helpers.js';
import { storeCell } from '../fixtures/rich/da-store.js';
import { GOLDEN, generateCells } from '../fixtures/rich/corpus.js';

const ctx = context();
const cells = generateCells(520);

// Raw documents come from ProseMirror's own parser or are built by hand, never through the codec, so the first
// normalize call sees content no production normalization has touched.
const pmParse = (html, options) => {
  const template = document.createElement('template');
  template.innerHTML = html;
  return deps.wrapper.DOMParser.fromSchema(schema).parse(template.content, options);
};
const mark = (m) => (typeof m === 'string' ? schema.marks[m].create() : m);
const p = (...inline) => schema.nodes.paragraph.create(null, inline);
const text = (value, ...marks) => schema.text(value, marks.map(mark));
const br = (...marks) => schema.nodes.hard_break.create(null, null, marks.map(mark));
const root = (...blocks) => schema.nodes.doc.create(null, blocks);
const link = schema.marks.link.create({ href: '/x' });

// [label, raw model, DA stored form, whether normalize must change the model]
const RAW = [
  ['marked hard break', () => root(p(text('a', 'em'), br('em'), text('b', 'em'))), '<p><em>a</em><br><em>b</em></p>', true],
  ['break carrying a link', () => root(p(text('a'), br(link), text('b'))), '<p>a<br>b</p>', true],
  ['double spaces', () => root(p(text('a  b'))), '<p>a b</p>', true],
  ['parser-kept whitespace', () => pmParse('<p>a \n  <strong>b</strong>  </p>', { preserveWhitespace: 'full' }), '<p>a <strong>b</strong></p>', true],
  ['empty root', () => root(p()), codec.inspectCell('').key],
  ['empty list item', () => root(schema.nodes.bullet_list.create(null, schema.nodes.list_item.create(null, p()))), '<ul><li></li></ul>'],
  ['whitespace-only link next to a space', () => root(p(text('a '), text(' ', link), text('b'))), '<p>a b</p>'],
  ['marked space with no neighbouring space', () => root(p(text('a'), text(' ', 'em'), text('b'))), '<p>a<em> </em>b</p>'],
  ['space after a break before a mark', () => root(p(text('a'), br(), text(' x '), text('b', 'em'))), '<p>a<br>x <em>b</em></p>'],
  ['space after a break with no later element', () => root(p(text('a'), br(), text(' x'))), '<p>a<br> x</p>'],
];

describe('rich normalize', () => {
  it('keeps bracketed pattern text as plain body text, stored byte for byte', () => {
    const cell = '<p>[[kicker|Kick]]</p>';
    const { ok, doc, key } = codec.inspectCell(cell);
    expect([ok, key, codec.serializeCell(doc), storeCell(cell)]).to.deep.equal([true, cell, cell, cell]);
    const [block] = doc.content.content;
    expect([doc.childCount, block.type.name, block.childCount, block.textContent, block.firstChild.marks, 'style' in block.attrs])
      .to.deep.equal([1, 'paragraph', 1, '[[kicker|Kick]]', [], false]);
  });

  RAW.forEach(([name, build, expected, repairs]) => {
    it(`normalizes a raw ${name} to the DA stored form in one pass`, () => {
      const once = normalize(build(), ctx);
      expect(() => once.check()).to.not.throw();
      expect(normalize(once, ctx).eq(once), 'N(N(x)) = N(x)').to.equal(true);
      if (repairs) expect(once.eq(build()), 'repaired').to.equal(false);
      expect(codec.serializeCell(once)).to.equal(expected);
    });
  });

  // Explicit 10 s budget (user decision, 2026-12-10): about 1.25 s of synchronous work alone, which hit Mocha's
  // default 2 s under parallel CPU contention. A budget for known heavy work, not a wait for a condition.
  it('accepts 500+ generated samples as a DA store fixpoint, in both sources, idempotently', () => {
    expect(new Set(cells).size).to.be.at.least(500);
    const failures = cells.filter((cell) => {
      const result = codec.inspectCell(cell);
      return !result.ok || codec.serializeCell(codec.inspectCell(result.key).doc) !== result.key
        || storeCell(result.key) !== result.key || storeCell(cell) !== result.key
        || codec.inspectCell(cell, { source: 'live' }).key !== result.key;
    });
    expect(failures.slice(0, 3)).to.deep.equal([]);
    const raw = [...cells.slice(0, 100).map((cell) => pmParse(cell, { preserveWhitespace: 'full' })),
      ...GOLDEN.map(([, input]) => pmParse(input))];
    expect(raw.filter((input) => {
      const once = normalize(input, ctx);
      return !normalize(once, ctx).eq(once);
    })).to.have.length(0);
  }).timeout(10000);
});
