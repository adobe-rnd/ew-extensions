import { expect } from '@esm-bundle/chai';
import {
  inspectRichHtml, pastedHtml, richCapabilities, safeHref,
} from '../../../tools/block-editor/rich-html.js';
import { describeBlock } from '../../../tools/block-editor/document.js';
import { richSchema, serializeRich } from '../../../tools/block-editor/rich-text-schema.js';
import { resolveFieldSchema } from '../../../tools/block-editor/schema.js';

describe('rich text cell policy', () => {
  [
    ['alias marks', '<p><b>Keep</b> <i>this</i></p>', '<p><strong>Keep</strong> <em>this</em></p>', ['strong', 'em']],
    ['bare inline text', '  Keep<br>this  ', '  Keep<br>this  ', []],
    ['empty cell', '', '', []],
    ['heading and eyebrow', '<h2>Title</h2>\n<p>[[eyebrow|Kicker]]</p>', '<h2>Title</h2><p>[[eyebrow|Kicker]]</p>',
      ['h2', 'eyebrow']],
    ['paragraph list', '<ol><li><p>One</p></li> <li>Two</li></ol>', '<ol><li><p>One</p></li><li>Two</li></ol>',
      ['lists']],
    ['linked text', '<p>See <a href="/here"><em>this</em></a></p>', '<p>See <a href="/here"><em>this</em></a></p>',
      ['link', 'em']],
    ['titled button', '<p><strong><a href="/here" title=" Go ">Go</a></strong></p>',
      '<p><strong><a href="/here" title=" Go ">Go</a></strong></p>', ['buttons']],
  ].forEach(([name, source, key, uses]) => {
    it(`keeps ${name} as clean HTML with the capabilities it needs`, () => {
      const result = inspectRichHtml(source);
      expect(result.ok, name).to.equal(true);
      expect(result.key).to.equal(key);
      expect(result.uses).to.have.members(uses);
    });
  });

  [
    '<p>Keep<img alt=""></p>', '<table><tr><td>Keep</td></tr></table>', '<p>Keep<sup>2</sup></p>', '<p><u>Keep</u></p>',
    '<p><a href="/here" target="_blank">Keep</a></p>', '<ol start="3"><li>Keep</li></ol>',
    '<ol><li value="3">Keep</li></ol>', '<p>Keep<!-- note --></p>', '<p><span>Keep</span></p>', 'Keep<h2>Title</h2>',
    '<p>[[eyebrow|<em>Keep</em>]]</p>', '<p><del><a href="/here">Keep</a></del></p>', '<script></script><p>Keep</p>',
    '<style></style><p>Keep</p>', '<iframe></iframe><p>Keep</p>', '<p onclick="">Keep</p>',
    '<svg><title>Keep</title></svg>', '<author-marker>Keep</author-marker>', '<p>Keep [[marker]]</p>',
    '<p><a href="javascript&#58;">Keep</a></p>',
  ].forEach((source) => {
    it(`refuses ${source} instead of stripping it`, () => {
      expect(inspectRichHtml(source).ok).to.equal(false);
    });
  });

  it('allows only web, mail and phone links and same-site relative links', () => {
    ['http://example.invalid/path', 'https://example.invalid/path', 'mailto:a@example.invalid', 'tel:+12025550100',
      './relative', '../relative', '/relative', '#details', '?mode=short'].forEach((href) => {
      expect(safeHref(href), href).to.equal(true);
    });
    ['javascript:', 'JavaScript:alert(1)', '/fi\tle', 'data:,marker', 'vbscript:', 'ftp://example.invalid/',
      '//example.invalid/', 'https://writer@example.invalid/', 'https://[', '', ' ', null].forEach((href) => {
      expect(safeHref(href), href).to.equal(false);
    });
  });

  it('cleans clipboard HTML, or pastes unsupported markup as escaped text', () => {
    expect(pastedHtml(' <meta charset="utf-8"><p data-pm-slice="1 1 []"><b>Bold</b></p>'))
      .to.equal('<p><strong>Bold</strong></p>');
    expect(pastedHtml('<meta charset="utf-8"><p><u>A &lt;b&gt; tag</u></p>')).to.equal('A &lt;b&gt; tag');
  });

  it('reads the allowed capabilities from the marks and styles lists', () => {
    const all = richCapabilities();
    expect([...all.allowed]).to.include.members(['strong', 'em', 'link', 'lists', 'buttons', 'h1', 'eyebrow', 'body']);
    const limited = richCapabilities({ marks: ['accent'], styles: ['h2'] });
    expect([...limited.allowed]).to.have.members(['em', 'h2', 'body']);
    expect(limited.error).to.equal('');
    expect(richCapabilities({ marks: ['bold'], styles: ['h7'] }).error)
      .to.equal('Unknown rich text settings: bold, h7');
  });

  it('reads marks and styles columns as unique lowercase lists', () => {
    const schema = resolveFieldSchema([{
      block: 'Hero', field: 'Body', type: 'RichText', marks: 'Strong, em, STRONG', styles: ' ',
    }], 'Hero', '');
    expect(schema.get('body')).to.include({ type: 'richtext' });
    expect(schema.get('body').marks).to.deep.equal(['strong', 'em']);
    expect(schema.get('body')).not.to.have.property('styles');
  });

  it('lets a more specific comma-only marks cell clear an inherited restriction', () => {
    const schema = resolveFieldSchema([
      { block: 'all', field: 'Body', type: 'RichText', marks: 'strong' },
      { block: 'Hero', field: 'Body', marks: ',' },
    ], 'Hero', '');
    expect(schema.get('body').marks).to.deep.equal([]);
  });

  it('writes marks and list items the way DA serializes them', () => {
    const { nodes, marks } = richSchema;
    const text = (value, ...types) => richSchema.text(value, types.map((type) => type.create({ href: '/go' })));
    const doc = nodes.doc.create(null, [
      nodes.paragraph.create(null, [text('a', marks.strong, marks.em), text('Go', marks.link, marks.strong)]),
      nodes.bullet_list.create(null, nodes.list_item.create(null, nodes.paragraph.create(null, text('b')))),
    ]);
    expect(serializeRich(doc)).to.equal('<p><em><strong>a</strong></em><strong><a href="/go">Go</a></strong></p><ul><li>b</li></ul>');
  });

  it('describes each cell as rich text, read-only when it is outside the policy', () => {
    const { rows } = describeBlock({
      html: '<table><tr><td>Hero</td></tr><tr><td><p><b>Keep</b></p></td><td><p><u>Keep</u></p></td></tr></table>',
      index: 2,
    });
    const [clean, other] = rows[0].cells;
    expect(clean).to.include({ html: '<p><strong>Keep</strong></p>', richReadOnly: false });
    expect(clean.richUses).to.deep.equal(['strong']);
    expect(clean.richTarget).to.deep.equal({ attribute: 'source-block', index: 2, rowIndex: 0, cellIndex: 0 });
    expect(other).to.include({ html: '<p><u>Keep</u></p>', richReadOnly: true });
    expect(other.richUses).to.deep.equal([]);
  });
});
