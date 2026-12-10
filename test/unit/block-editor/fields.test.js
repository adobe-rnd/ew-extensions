import { expect } from '@esm-bundle/chai';
import {
  buildBlockFieldDefinitions, resolveBlockFields, matchFieldCount, isMultiBlockConfigured,
  processBlockOptions, EditorSession, sameTarget, blockFieldStructure,
  isSameUrl, urlName,
} from '../../../tools/block-editor/fields.js';
import { describeBlock } from '../../../tools/block-editor/document.js';

const blockTarget = { attribute: 'data-block-index', index: 10 };
const target = { ...blockTarget, rowIndex: 0, cellIndex: 0, fieldIndex: 0 };
const text = (value = 'Hello', extra = {}) => ({ type: 'text', value, readOnly: false, multiline: false, target, ...extra });
const row = (...fields) => ({ cells: [{ fields, colspan: 1, rowspan: 1 }] });
function metadata(html) {
  const table = document.createElement('table');
  table.innerHTML = html;
  return table;
}
const match = (rows, html) => ({
  template: { name: 'Cards', variant: '', rows },
  item: { fields: metadata(html) },
});
const schema = '<tr><td>Fields</td></tr><tr><td><p>Title</p></td></tr>';

describe('block editor metadata and source-faithful sidecars', () => {
  it('maps metadata labels and opaque targets without calculating offsets', () => {
    const definitions = buildBlockFieldDefinitions(match([row(text())], schema));
    const [field] = resolveBlockFields({ rows: [row(text())] }, definitions);
    expect(field.label).to.equal('Title');
    expect(field.target).to.equal(target);
    expect(field.value).to.equal('Hello');
  });
  it('keeps IGNORE positions and allows trailing current-page content', () => {
    const definitions = buildBlockFieldDefinitions(match([row(text('Key'), text('Value'))],
      '<tr><td>Fields</td></tr><tr><td><p>IGNORE</p><p>Value</p></td></tr>'));
    const [field] = resolveBlockFields({ rows: [row(text('Key'), text('Value'), text('Extra'))] }, definitions);
    expect(definitions).to.have.length(1);
    expect(field.fieldIndex).to.equal(1);
    expect(field.value).to.equal('Value');
    expect(field.error).to.equal('');
  });
  it('omits only redundant empty spacer fields around image-only content', () => {
    const image = { type: 'image', value: '/image.png', target, alt: 'Alt' };
    expect(matchFieldCount([text(''), image, text('')], 1)).to.deep.equal([image]);
    expect(matchFieldCount([text(''), text('content')], 1)).to.have.length(2);
  });
  it('rejects malformed metadata headers and label counts', () => {
    expect(() => buildBlockFieldDefinitions(match([row(text())], '<tr><td>Wrong</td></tr>'))).to.throw('Fields header');
    expect(() => buildBlockFieldDefinitions(match([row(text())],
      '<tr><td>Fields</td></tr><tr><td><p>One</p><p>Two</p></td></tr>'))).to.throw('names');
  });
  it('requires all rows for ordinary blocks', () => {
    expect(() => buildBlockFieldDefinitions(match([row(text()), row(text())], schema))).to.throw('rows');
  });
  it('requires exactly one shared schema row for configured multi blocks', () => {
    const definitions = buildBlockFieldDefinitions(match([row(text()), row(text())], schema), { multi: true });
    const secondTarget = { ...target, rowIndex: 1 };
    const [field] = resolveBlockFields({ rows: [row(text()), row(text('Second', { target: secondTarget }))] },
      definitions, { itemIndex: 1 });
    expect(field.value).to.equal('Second');
    expect(field.target).to.equal(secondTarget);
    expect(field.itemIndex).to.equal(1);
    expect(() => buildBlockFieldDefinitions(match([row(text()), row(text())],
      `${schema}<tr><td>Second</td></tr>`), { multi: true })).to.throw('exactly two rows');
  });
  it('disables shape mismatches instead of guessing another target', () => {
    const definitions = buildBlockFieldDefinitions(match([row(text())], schema));
    const [field] = resolveBlockFields({ rows: [row({ ...text(), type: 'image' })] }, definitions);
    expect(field.target).to.equal(null);
    expect(field.readOnly).to.equal(true);
    expect(field.error).to.include('structure');
  });
  it('preserves read-only, link, list item and multiline flags from the host', () => {
    const list = {
      type: 'list', value: 'Item', target, items: [
        text('Item', { readOnly: true, href: '/item', multiline: true }),
      ],
    };
    const definitions = buildBlockFieldDefinitions(match([row(list)], schema));
    const [field] = resolveBlockFields({ rows: [row(list)] }, definitions);
    expect(field.items[0]).to.include({ readOnly: true, href: '/item', multiline: true, label: 'Item 1' });
    expect(field.items[0].target).to.equal(target);
  });
  it('does not infer multi blocks from names or row counts', () => {
    expect(isMultiBlockConfigured([], 'cards')).to.equal(false);
    expect(isMultiBlockConfigured([{ block: 'CARDS', property: ' Multi ' }], 'cards')).to.equal(true);
  });
  it('merges All options without overwriting block-specific choices', () => {
    const options = processBlockOptions([
      { blocks: 'all', key: 'Color', values: 'Red=red|Blue=blue' },
      { blocks: 'cards, hero', key: 'Size', values: 'Large=lg' },
      { blocks: 'cards', key: 'Color', values: 'Green=green' },
    ]);
    expect(options.get('Cards').get('color')).to.deep.equal([{ title: 'Green', value: 'green' }]);
    expect(options.get('hero').get('color')).to.have.length(2);
    expect(options.get('unknown').get('color')).to.have.length(2);
  });
  it('matches selected blocks only by existing attribute and index', () => {
    expect(sameTarget(blockTarget, { ...blockTarget })).to.equal(true);
    expect(sameTarget(blockTarget, { ...blockTarget, index: 11 })).to.equal(false);
    expect(sameTarget(blockTarget, null)).to.equal(false);
  });
});

describe('block template matching structure', () => {
  const image = { type: 'image', value: '/image.png', target };
  const list = { type: 'list', items: [text('Item')], target };
  const original = () => ({ rows: [row(text(), image), row(text('Second'))] });

  for (const [name, change] of [
    ['row count', (block) => block.rows.pop()],
    ['cell count', (block) => block.rows[0].cells.push({ fields: [text()] })],
    ['field count', (block) => block.rows[0].cells[0].fields.push(text('Extra'))],
    ['field order', (block) => block.rows[0].cells[0].fields.reverse()],
    ['field type', (block) => { block.rows[0].cells[0].fields[1] = list; }],
    ['text to link', (block) => { block.rows[0].cells[0].fields[0].href = '/new'; }],
    ['text to heading', (block) => { block.rows[0].cells[0].fields[0].tagName = 'H2'; }],
    ['text in another row to link', (block) => { block.rows[1].cells[0].fields[0].href = '/x'; }],
  ]) {
    it(`detects changes to ${name}`, () => {
      const before = original();
      const after = structuredClone(before);
      change(after);
      expect(blockFieldStructure(after)).not.to.equal(blockFieldStructure(before));
    });
  }

  it('ignores values, link URLs, heading levels, field targets, formatting, lists, and read-only state', () => {
    const before = { rows: [row({ ...text(), tagName: 'H2', href: '/old' }, image, list)] };
    const after = structuredClone(before);
    Object.assign(after.rows[0].cells[0].fields[0], {
      value: '', href: '/new', tagName: 'H3', multiline: true, readOnly: true, target: { index: 99 },
    });
    after.rows[0].cells[0].fields[1].value = '/other.png';
    after.rows[0].cells[0].fields[2].items.push(text('Another item'));
    after.rows[0].cells[0].colspan = 2;
    expect(blockFieldStructure(after)).to.equal(blockFieldStructure(before));
  });

  it('tracks text emptiness only when it changes image-spacer matching', () => {
    const empty = { rows: [row(text(''), image, text(''))] };
    const filled = { rows: [row(text('Caption'), image, text(''))] };
    expect(blockFieldStructure(empty)).not.to.equal(blockFieldStructure(filled));
    expect(blockFieldStructure({ rows: [row(text(''))] }))
      .to.equal(blockFieldStructure({ rows: [row(text('Content'))] }));
    expect(blockFieldStructure({ rows: [row(text(''), image, list)] }))
      .to.equal(blockFieldStructure({ rows: [row(text('Content'), image, list)] }));
  });

  it('tracks only the first item for multi blocks', () => {
    const before = original();
    const after = original();
    after.rows[1] = row(image);
    after.rows.push(row(list));
    expect(blockFieldStructure(after, { multi: true })).to.equal(blockFieldStructure(before, { multi: true }));
    after.rows.reverse();
    expect(blockFieldStructure(after, { multi: true })).not.to.equal(blockFieldStructure(before, { multi: true }));
  });

  it('handles empty blocks and removed selections', () => {
    expect(blockFieldStructure(null)).to.equal(blockFieldStructure({ rows: [] }));
    expect(blockFieldStructure(null)).not.to.equal(blockFieldStructure(original()));
  });
});

describe('revision-bound draft lifecycle', () => {
  let session;
  beforeEach(() => {
    session = new EditorSession();
    session.receive({ documentId: 'doc', revision: 1 });
  });

  describe('field-aware draft rebasing', () => {
    const state = (revision = 1, values = [['Title', 'Caption']]) => ({
      documentId: 'doc',
      revision,
      liveBlockSignature: `block-${revision}`,
      editable: true,
      selectedBlock: blockTarget,
      blocks: [{
        name: 'Cards',
        variant: '',
        target: blockTarget,
        rows: values.map((entries, rowIndex) => row(...entries.map((value, fieldIndex) => text(value, {
          tagName: 'P', target: { ...target, rowIndex, fieldIndex },
        })))),
      }],
    });
    const at = (snapshot, rowIndex = 0, fieldIndex = 0) => (
      snapshot.blocks[0].rows[rowIndex].cells[0].fields[fieldIndex]
    );
    let session;
    let original;
    let field;
    beforeEach(() => {
      session = new EditorSession();
      original = state();
      session.receive(original);
      field = at(original);
      session.draft(field, 'value', 'Typing');
    });

    it('rebases an unchanged field onto the latest document and block revision', () => {
      session.receive(state(2, [['Title', 'Remote caption']]));
      const edit = session.edit(field, 'value', 'Typing');
      expect(edit.conflict).to.equal(false);
      expect(edit.request.revision).to.equal(2);
      expect(edit.request.liveBlockSignature).to.equal('block-2');
      expect(edit.request).not.to.have.property('snapshot');
      expect(session.value(field, 'value')).to.equal('Typing');
    });

    it('keeps link and label baselines independent', () => {
      field.href = '/old';
      session.drafts.clear();
      session.draft(field, 'value', 'Typing');
      session.draft(field, 'href', '/mine');
      const next = state(2);
      at(next).href = '/remote';
      session.receive(next);
      expect(session.edit(field, 'value', 'Typing').conflict).to.equal(false);
      expect(session.edit(field, 'href', '/mine').conflict).to.equal(true);
    });

    it('does not rebase a genuine same-field conflict', () => {
      session.receive(state(2, [['Remote title', 'Caption']]));
      const edit = session.edit(field, 'value', 'Typing');
      expect(edit.conflict).to.equal(true);
      expect(edit.request.revision).to.equal(1);
      expect(session.value(at(session.snapshot), 'value')).to.equal('Typing');
    });

    it('rejects a stale field descriptor even if its value still matches', () => {
      session.drafts.clear();
      const next = state(2);
      at(next).tagName = 'H2';
      session.receive(next);
      session.draft(field, 'value', 'Typing');
      expect(session.edit(field, 'value', 'Typing').conflict).to.equal(true);
    });

    for (const [name, change] of [
      ['removed fields', (next) => next.blocks[0].rows[0].cells[0].fields.shift()],
      ['inserted rows', (next) => next.blocks[0].rows.push(row(text('Added')))],
      ['changed markup', (next) => { at(next).tagName = 'H2'; }],
      ['changed variants', (next) => { next.blocks[0].variant = 'compact'; }],
      ['changed selection', (next) => { next.selectedBlock = null; }],
      ['read-only documents', (next) => { next.editable = false; }],
      ['read-only fields', (next) => { at(next).readOnly = true; }],
      ['changed cell spans', (next) => { next.blocks[0].rows[0].cells[0].colspan = 2; }],
    ]) {
      it(`preserves drafts instead of rebasing across ${name}`, () => {
        const next = state(2);
        change(next);
        session.receive(next);
        expect(session.edit(field, 'value', 'Typing').conflict).to.equal(true);
        expect(session.value(field, 'value')).to.equal('Typing');
      });
    }

    it('rejects reordered rows even when the focused values are identical', () => {
      original = state(1, [['Shared', 'First'], ['Shared', 'Second']]);
      session.receive(original);
      session.drafts.clear();
      field = at(original);
      session.draft(field, 'value', 'Typing');
      session.receive(state(2, [['Shared', 'Second'], ['Shared', 'First']]));
      expect(session.edit(field, 'value', 'Typing').conflict).to.equal(true);
    });

    it('rejects swapped links with identical labels', () => {
      original = state(1, [['Shared', 'Shared']]);
      at(original).href = '/first';
      at(original, 0, 1).href = '/second';
      session.receive(original);
      session.drafts.clear();
      field = at(original);
      session.draft(field, 'value', 'Typing');
      const next = state(2, [['Shared', 'Shared']]);
      at(next).href = '/second';
      at(next, 0, 1).href = '/first';
      session.receive(next);
      expect(session.edit(field, 'value', 'Typing').conflict).to.equal(true);
    });

    it('rejects ambiguous changes to several unkeyed rows of the same shape', () => {
      original = state(1, [['Shared', 'First'], ['Shared', 'Second']]);
      session.receive(original);
      session.drafts.clear();
      field = at(original);
      session.draft(field, 'value', 'Typing');
      session.receive(state(2, [['Shared', 'Changed first'], ['Shared', 'Changed second']]));
      expect(session.edit(field, 'value', 'Typing').conflict).to.equal(true);
    });

    it('preserves newer typing in the same field across its own acknowledgement', () => {
      const edit = session.edit(field, 'value', 'Typing');
      session.draft(field, 'value', 'More typing');
      session.receive(state(2, [['Typing', 'Caption']]));
      expect(session.acknowledge(edit, 'value', 'Typing')).to.equal(true);
      expect(session.value(at(session.snapshot), 'value')).to.equal('More typing');
      const next = session.edit(field, 'value', 'More typing');
      expect(next.conflict).to.equal(false);
      expect(next.request.revision).to.equal(2);
      session.receive(state(3, [['More typing', 'Caption']]));
      session.acknowledge(next, 'value', 'More typing');
      expect(session.drafts.size).to.equal(0);
    });

    it('can restore the original value after an acknowledged intermediate edit', () => {
      const edit = session.edit(field, 'value', 'Typing');
      session.draft(field, 'value', 'Title');
      session.receive(state(2, [['Typing', 'Caption']]));
      session.acknowledge(edit, 'value', 'Typing');
      expect(session.edit(field, 'value', 'Title').request.revision).to.equal(2);
    });

    it('advances other pending drafts after each own edit, including across several similar rows', () => {
      original = state(1, [['Title', 'Caption'], ['Second title', 'Second caption']]);
      session.receive(original);
      session.drafts.clear();
      const title = at(original);
      const caption = at(original, 0, 1);
      const secondTitle = at(original, 1);
      session.draft(title, 'value', 'New title');
      const first = session.edit(title, 'value', 'New title');
      const captionKey = session.draft(caption, 'value', 'Typing caption');
      session.draft(secondTitle, 'value', 'New second title');
      session.receive(state(2, [['New title', 'Caption'], ['Second title', 'Second caption']]));
      session.acknowledge(first, 'value', 'New title');
      expect(session.drafts.get(captionKey).revision).to.equal(2);
      const second = session.edit(secondTitle, 'value', 'New second title');
      session.receive(state(3, [['New title', 'Caption'], ['New second title', 'Second caption']]));
      session.acknowledge(second, 'value', 'New second title');
      expect(session.drafts.get(captionKey).revision).to.equal(3);
      expect(session.edit(caption, 'value', 'Typing caption').conflict).to.equal(false);
    });

    it('uses the known own edit when a label becomes identical to a neighbouring link', () => {
      original = state(1, [['First', 'Second']]);
      at(original).href = '/same';
      at(original, 0, 1).href = '/same';
      session.receive(original);
      session.drafts.clear();
      field = at(original);
      session.draft(field, 'value', 'Second');
      const edit = session.edit(field, 'value', 'Second');
      session.draft(field, 'href', '/new');
      const next = state(2, [['Second', 'Second']]);
      at(next).href = '/same';
      at(next, 0, 1).href = '/same';
      session.receive(next);
      expect(session.acknowledge(edit, 'value', 'Second')).to.equal(true);
      const link = session.edit(field, 'href', '/new');
      expect(link.conflict).to.equal(false);
      expect(link.request.revision).to.equal(2);
    });

    it('does not treat an unrelated list insertion as a change to a text field', () => {
      const list = {
        type: 'list', tagName: 'UL', target: { ...target, fieldIndex: 1 },
        items: [text('Item', { target: { ...target, fieldIndex: 1, itemIndex: 0 } })],
      };
      original.blocks[0].rows[0].cells[0].fields[1] = list;
      const next = structuredClone(original);
      next.revision = 2;
      next.liveBlockSignature = 'block-2';
      next.blocks[0].rows[0].cells[0].fields[1].items.push(
        text('Added', { target: { ...target, fieldIndex: 1, itemIndex: 1 } }),
      );
      session.receive(next);
      expect(session.edit(field, 'value', 'Typing').conflict).to.equal(false);
    });

    it('does not mistake a newer conflicting snapshot for its own acknowledgement', () => {
      const edit = session.edit(field, 'value', 'Typing');
      session.draft(field, 'value', 'More typing');
      session.receive(state(2, [['Remote title', 'Caption']]));
      expect(session.acknowledge(edit, 'value', 'Typing')).to.equal(false);
      expect(session.edit(field, 'value', 'More typing').conflict).to.equal(true);
      expect(session.value(field, 'value')).to.equal('More typing');
    });

    it('does not let an older no-op blur delete newer queued typing', () => {
      expect(session.edit(field, 'value', 'Title')).to.equal(null);
      expect(session.value(field, 'value')).to.equal('Typing');
    });
  });
  it('retains draft value and original revision across incoming transactions', () => {
    const field = text();
    session.draft(field, 'value', 'Typing');
    session.receive({ documentId: 'doc', revision: 2 });
    expect(session.value(text('Remote'), 'value')).to.equal('Typing');
    expect(session.edit(field, 'value', 'Typing').request.revision).to.equal(1);
  });
  it('keeps the original live block identity when the canvas changes during a draft', () => {
    const field = text();
    session.receive({ documentId: 'doc', revision: 1, liveBlockSignature: 'before' });
    session.draft(field, 'value', 'Typing');
    session.receive({ documentId: 'doc', revision: 1, liveBlockSignature: 'after' });
    expect(session.edit(field, 'value', 'Typing').request.liveBlockSignature).to.equal('before');
    expect(session.capture(target).liveBlockSignature).to.equal('after');
  });
  it('preserves typed link drafts independently from text drafts', () => {
    const field = text('Label', { href: '/old' });
    session.draft(field, 'href', '/new');
    expect(session.value(field, 'value')).to.equal('Label');
    expect(session.value(field, 'href')).to.equal('/new');
  });
  it('does not apply serialized identical blur values', () => {
    const field = text();
    session.draft(field, 'value', 'Hello');
    expect(session.edit(field, 'value', 'Hello')).to.equal(null);
    expect(session.drafts.size).to.equal(0);
  });
  it('does not carry targets or drafts into a different document', () => {
    session.draft(text(), 'value', 'Typing');
    session.receive({ documentId: 'other', revision: 1 });
    expect(session.drafts.size).to.equal(0);
    expect(session.capture(target).documentId).to.equal('other');
  });
});

describe('optional fields and link-images', () => {
  const ASSET = 'https://delivery-p156958-e1665107.adobeaemcloud.com/adobe/assets/urn:aaid:aem:1/as/x.jpeg';
  const linkImage = `<p><a href="${ASSET}" data-edit-as="image">${ASSET}</a></p>`;
  const cta = (label) => `<p><strong><a href="/${label.toLowerCase().replace(/\s/g, '-')}">${label}</a></strong></p>`;
  const heroTemplate = describeBlock({
    html: `<table><tr><td colspan="2">slideshow hero</td></tr><tr><td><picture><img src="https://example.com/t.png"></picture></td><td><h1>Heading</h1><p>Subheading</p>${cta('CTA')}</td></tr></table>`,
  });
  const heroFields = '<tr><td colspan="2">Fields</td></tr><tr><td><p>Image</p></td><td><p>Heading</p><p>Subheading</p><p>CTA</p></td></tr>';
  const heroMatch = { template: heroTemplate, item: { fields: metadata(heroFields) } };
  const homepage = describeBlock({
    html: `<table><tr><td colspan="2">slideshow hero</td></tr>
      <tr><td>${linkImage}</td><td>${cta('READ MORE')}</td></tr>
      <tr><td>${linkImage}</td><td><h1>TOYOTA RACING</h1><p>Honeycutt title</p>${cta('RACE RECAP')}</td></tr>
      <tr><td>${linkImage}</td><td><h1>CHRISTOPHER BELL</h1>${cta('FEATURED DRIVER')}</td></tr></table>`,
  });
  const definitions = buildBlockFieldDefinitions(heroMatch, { multi: true });
  const resolve = (itemIndex) => resolveBlockFields(homepage, definitions, { itemIndex });
  const summary = (fields) => fields.map((field) => [field.label, field.absent ? 'absent' : field.value]);

  it('stores template field signatures on definitions', () => {
    expect(definitions.map((definition) => definition.signature))
      .to.deep.equal(['image', 'text:heading', 'text', 'text:link']);
    expect(definitions[1].cellSignatures).to.deep.equal(['text:heading', 'text', 'text:link']);
    expect(definitions[3].templateTarget).to.include({ rowIndex: 0, cellIndex: 1, fieldIndex: 2 });
  });
  it('aligns a link-image and a lone CTA, leaving heading and subheading absent', () => {
    const fields = resolve(0);
    expect(summary(fields)).to.deep.equal([
      ['Image', ASSET], ['Heading', 'absent'], ['Subheading', 'absent'], ['CTA', 'READ MORE'],
    ]);
    expect(fields.every((field) => !field.error)).to.equal(true);
    expect(fields[0]).to.include({ type: 'image', linkImage: true, readOnly: false });
    expect(fields[3]).to.include({ href: '/read-more', readOnly: false });
    expect(fields[3].target).to.include({ rowIndex: 0, cellIndex: 1, fieldIndex: 0 });
    expect(fields[1]).to.include({ absent: true, readOnly: false, target: null, value: '', error: '' });
    expect(fields[1].href).to.equal(undefined);
    expect(fields[1].insert).to.deep.equal({ rowIndex: 0, cellIndex: 1, fieldIndex: 0, position: 'before' });
    expect(fields[2].insert).to.deep.equal({ rowIndex: 0, cellIndex: 1, fieldIndex: 0, position: 'before' });
    expect(fields[1].templateTarget).to.include({ rowIndex: 0, cellIndex: 1, fieldIndex: 0 });
    expect(fields[1].key).not.to.equal(resolve(2)[2].key);
  });
  it('resolves an item with every template field exactly as before', () => {
    const fields = resolve(1);
    expect(summary(fields)).to.deep.equal([
      ['Image', ASSET], ['Heading', 'TOYOTA RACING'], ['Subheading', 'Honeycutt title'], ['CTA', 'RACE RECAP'],
    ]);
    expect(fields.every((field) => !field.error && !field.absent)).to.equal(true);
  });
  it('aligns a heading and CTA, leaving the subheading absent after the heading', () => {
    const fields = resolve(2);
    expect(summary(fields)).to.deep.equal([
      ['Image', ASSET], ['Heading', 'CHRISTOPHER BELL'], ['Subheading', 'absent'], ['CTA', 'FEATURED DRIVER'],
    ]);
    expect(fields[2].insert).to.deep.equal({ rowIndex: 2, cellIndex: 1, fieldIndex: 0, position: 'after' });
    expect(fields.every((field) => !field.error)).to.equal(true);
  });
  it('marks a field removable only when the remaining fields keep their template positions', () => {
    const removable = (fields) => fields.map((field) => !!field.removable);
    expect(removable(resolve(0))).to.deep.equal([false, false, false, true]);
    expect(removable(resolve(1))).to.deep.equal([false, true, true, true]);
    expect(removable(resolve(2))).to.deep.equal([false, true, false, true]);
    const shifted = describeBlock({
      html: `<table><tr><td colspan="2">slideshow hero</td></tr><tr><td>${linkImage}</td><td><p>A</p><h2>B</h2><p>C</p></td></tr></table>`,
    });
    expect(removable(resolveBlockFields(shifted, definitions))).to.deep.equal([false, false, false, false]);
    const two = describeBlock({ html: '<table><tr><td>text</td></tr><tr><td><p>One</p><p>Two</p></td></tr></table>' });
    const twoFields = buildBlockFieldDefinitions({ template: two, item: { fields: metadata('<tr><td>Fields</td></tr><tr><td><p>First</p><p>Second</p></td></tr>') } });
    expect(removable(resolveBlockFields(two, twoFields))).to.deep.equal([false, true]);
    const extra = describeBlock({ html: '<table><tr><td>text</td></tr><tr><td><p>One</p><p>Two</p><p>Three</p></td></tr></table>' });
    expect(removable(resolveBlockFields(extra, twoFields))).to.deep.equal([false, false]);
    const bare = describeBlock({ html: '<table><tr><td>hero</td></tr><tr><td>Green</td></tr></table>' });
    const bareFields = buildBlockFieldDefinitions({ template: bare, item: { fields: metadata('<tr><td>Fields</td></tr><tr><td>Color</td></tr>') } });
    expect(removable(resolveBlockFields(bare, bareFields))).to.deep.equal([false]);
    const paragraph = describeBlock({ html: '<table><tr><td>hero</td></tr><tr><td><p>Green</p></td></tr></table>' });
    expect(removable(resolveBlockFields(paragraph, bareFields))).to.deep.equal([false]);
  });
  it('treats every field of an empty cell as absent', () => {
    const block = describeBlock({ html: `<table><tr><td colspan="2">slideshow hero</td></tr><tr><td>${linkImage}</td><td></td></tr></table>` });
    const fields = resolveBlockFields(block, definitions);
    expect(fields.slice(1).map((field) => [field.absent, field.insert?.position])).to.deep.equal([
      [true, 'append'], [true, 'append'], [true, 'append'],
    ]);
  });
  describe('single-field templates with an empty live cell', () => {
    const kinds = {
      image: '<picture><img src="/t.png"></picture>',
      heading: '<h2>Heading</h2>',
      list: '<ul><li>One</li></ul>',
      link: '<p><a href="/cta">CTA</a></p>',
    };
    Object.entries(kinds).forEach(([kind, content]) => it(`shows a ${kind} as absent with an Add insertion point`, () => {
      const template = describeBlock({ html: `<table><tr><td>hero</td></tr><tr><td>${content}</td></tr></table>` });
      const single = buildBlockFieldDefinitions({ template, item: { fields: metadata('<tr><td>Fields</td></tr><tr><td><p>Field</p></td></tr>') } });
      [' ', ''].forEach((cell) => {
        const [field] = resolveBlockFields(describeBlock({ html: `<table><tr><td>hero</td></tr><tr><td>${cell}</td></tr></table>` }), single);
        expect(field).to.include({ absent: true, error: '', readOnly: false, target: null, value: '' });
        expect(field.href).to.equal(kind === 'link' ? '' : undefined);
        expect(field.items).to.deep.equal([]);
        expect(field.insert).to.deep.equal({ rowIndex: 0, cellIndex: 0, fieldIndex: 0, position: 'append' });
      });
    }));
    it('keeps a bare-cell template field editable in an empty cell', () => {
      const template = describeBlock({ html: '<table><tr><td>hero</td></tr><tr><td>Green</td></tr></table>' });
      const single = buildBlockFieldDefinitions({ template, item: { fields: metadata('<tr><td>Fields</td></tr><tr><td>Color</td></tr>') } });
      const [field] = resolveBlockFields(describeBlock({ html: '<table><tr><td>hero</td></tr><tr><td></td></tr></table>' }), single);
      expect(field).to.include({ error: '', readOnly: false, value: '' });
      expect(field.absent).to.equal(undefined);
    });
  });
  it('keeps the mismatch error when actual fields cannot be aligned in order', () => {
    const block = describeBlock({
      html: `<table><tr><td colspan="2">slideshow hero</td></tr><tr><td>${linkImage}</td><td>${cta('First')}<h1>Late heading</h1></td></tr></table>`,
    });
    const fields = resolveBlockFields(block, definitions);
    expect(fields.slice(1).some((field) => field.absent)).to.equal(false);
    expect(fields.slice(1).map((field) => !!field.error)).to.deep.equal([true, true, true]);
  });
  it('keeps exact-count positional matching even when signatures differ', () => {
    const block = describeBlock({
      html: `<table><tr><td colspan="2">slideshow hero</td></tr><tr><td>${linkImage}</td><td><p>A</p><h2>B</h2><p>C</p></td></tr></table>`,
    });
    const fields = resolveBlockFields(block, definitions);
    expect(summary(fields)).to.deep.equal([['Image', ASSET], ['Heading', 'A'], ['Subheading', 'B'], ['CTA', 'C']]);
    expect(fields.every((field) => !field.error && !field.absent)).to.equal(true);
  });
  it('aligns optional fields per cell in ordinary blocks', () => {
    const ordinary = buildBlockFieldDefinitions(heroMatch);
    const block = describeBlock({
      html: `<table><tr><td colspan="2">slideshow hero</td></tr><tr><td><picture><img src="/a.png"></picture></td><td><h1>Only heading</h1></td></tr></table>`,
    });
    const fields = resolveBlockFields(block, ordinary);
    expect(summary(fields)).to.deep.equal([
      ['Image', '/a.png'], ['Heading', 'Only heading'], ['Subheading', 'absent'], ['CTA', 'absent'],
    ]);
    expect(fields[3].insert).to.deep.equal({ rowIndex: 0, cellIndex: 1, fieldIndex: 0, position: 'after' });
  });
  describe('image spacers in a cell with optional images', () => {
    const twoImages = describeBlock({ html: '<table><tr><td>gallery</td></tr><tr><td><picture><img src="/a.png"></picture><picture><img src="/b.png"></picture></td></tr></table>' });
    const imageFields = buildBlockFieldDefinitions({ template: twoImages, item: { fields: metadata('<tr><td>Fields</td></tr><tr><td><p>Image 1</p><p>Image 2</p></td></tr>') } });
    const live = (cell) => resolveBlockFields(describeBlock({ html: `<table><tr><td>gallery</td></tr><tr><td>${cell}</td></tr></table>` }), imageFields);
    const picture = (src) => `<picture><img src="${src}"></picture>`;
    it('aligns a remaining image surrounded by spacers and adds after it', () => {
      const plain = live(picture('/live.png'));
      const spaced = live(`<p></p>${picture('/live.png')}<p></p>`);
      expect(summary(spaced)).to.deep.equal(summary(plain));
      expect(summary(spaced)).to.deep.equal([['Image 1', '/live.png'], ['Image 2', 'absent']]);
      expect(spaced.every((field) => !field.error)).to.equal(true);
      expect(spaced[0]).to.include({ readOnly: false });
      expect(spaced[0].target).to.include({ rowIndex: 0, cellIndex: 0, fieldIndex: 1 });
      expect(spaced[1].insert).to.deep.equal({ rowIndex: 0, cellIndex: 0, fieldIndex: 1, position: 'after' });
    });
    it('keeps spacers around the full image count unchanged', () => {
      const fields = live(`<p></p>${picture('/one.png')}${picture('/two.png')}<p></p>`);
      expect(summary(fields)).to.deep.equal([['Image 1', '/one.png'], ['Image 2', '/two.png']]);
      expect(fields.map((field) => field.target.fieldIndex)).to.deep.equal([1, 2]);
      expect(fields.every((field) => !field.error && !field.absent)).to.equal(true);
    });
    ['<p></p>{img}', '{img}<p></p>'].forEach((layout) => {
      it(`aligns a remaining image with a one-sided spacer: ${layout}`, () => {
        const fields = live(layout.replace('{img}', picture('/live.png')));
        expect(summary(fields)).to.deep.equal([['Image 1', '/live.png'], ['Image 2', 'absent']]);
        expect(fields[0].error).to.equal('');
        expect(fields[1].insert).to.include({ position: 'after', fieldIndex: fields[0].target.fieldIndex });
      });
    });
    it('does not strip empty paragraphs from a cell with real text', () => {
      const fields = live(`<p></p><p>Caption</p>${picture('/live.png')}`);
      expect(fields.some((field) => field.absent)).to.equal(false);
      expect(fields.every((field) => field.error)).to.equal(true);
    });
  });
  it('treats link-images as images when matching template structure', () => {
    const picture = describeBlock({ html: '<table><tr><td>hero</td></tr><tr><td><p></p><picture><img src="/a.png"></picture></td></tr></table>' });
    const linked = describeBlock({ html: `<table><tr><td>hero</td></tr><tr><td><p></p>${linkImage}</td></tr></table>` });
    expect(blockFieldStructure(linked)).to.equal(blockFieldStructure(picture));
    expect(matchFieldCount(linked.rows[0].cells[0].fields, 1).map((field) => field.type)).to.deep.equal(['image']);
  });
});

describe('bare URL links', () => {
  const page = 'https://main--aemeds-toyota-racing--toyota-motor-north-america.aem.page';
  const live = 'https://main--aemeds-toyota-racing--toyota-motor-north-america.aem.live';
  const path = '/racing/fragments/vehicles/camry-xse';
  it('treats equal text and href as the same URL', () => {
    expect(isSameUrl(`${page}${path}`, `${page}${path}`)).to.equal(true);
    expect(isSameUrl(path, path)).to.equal(true);
    expect(isSameUrl(` ${path} `, path)).to.equal(true);
  });
  it('treats an absolute text and the root-relative href of the canvas as the same URL', () => {
    expect(isSameUrl(`${page}${path}`, path)).to.equal(true);
    expect(isSameUrl(`${page}${path}?a=1#top`, `${path}?a=1#top`)).to.equal(true);
    expect(isSameUrl(`${page}${path}?a=1`, path)).to.equal(false);
    expect(isSameUrl(`${page}${path}#top`, `${path}#other`)).to.equal(false);
    expect(isSameUrl(`${page}${path}`, '/racing/fragments/vehicles/other')).to.equal(false);
  });
  it('treats aem.page and aem.live URLs of the same site as the same URL', () => {
    expect(isSameUrl(`${page}${path}`, `${live}${path}`)).to.equal(true);
    expect(isSameUrl(`${live}${path}?x=1#y`, `${page}${path}?x=1#y`)).to.equal(true);
    expect(isSameUrl(`${live}${path}?x=1`, `${page}${path}?x=2`)).to.equal(false);
  });
  it('does not treat other sites, branches, hosts or plain text as the same URL', () => {
    expect(isSameUrl(`https://main--other--toyota-motor-north-america.aem.page${path}`, `${page}${path}`)).to.equal(false);
    expect(isSameUrl(`https://feature--aemeds-toyota-racing--toyota-motor-north-america.aem.page${path}`, `${page}${path}`)).to.equal(false);
    expect(isSameUrl(`https://example.com${path}`, `https://example.org${path}`)).to.equal(false);
    expect(isSameUrl('Camry XSE', path)).to.equal(false);
    expect(isSameUrl('', '')).to.equal(false);
    expect(isSameUrl('Camry', undefined)).to.equal(false);
  });
  it('names a URL by its last non-empty path segment', () => {
    expect(urlName(`${page}${path}`)).to.equal('camry-xse');
    expect(urlName(`${path}/?a=1#b`)).to.equal('camry-xse');
    expect(urlName('/racing/caf%C3%A9')).to.equal('café');
    expect(urlName('https://example.com/')).to.equal('');
  });
});

describe('optional field removal acknowledgement', () => {
  const item = (heading, sub) => `<tr><td><h2>${heading}</h2>${sub ? '<h3>Sub</h3>' : ''}<p><a href="/go">Go</a></p></td></tr>`;
  const state = (revision, rows) => {
    const block = describeBlock({ html: `<table><tr><td>cards</td></tr>${rows.join('')}</table>`, index: 0 });
    return {
      documentId: 'doc', revision, selectedBlock: block.target, blocks: [block],
    };
  };
  const cell = (snapshot, rowIndex) => snapshot.blocks[0].rows[rowIndex].cells[0].fields;

  it('keeps an item draft bound when its row swaps with an identical-looking row during the removal', () => {
    const session = new EditorSession();
    const before = state(1, [item('A', true), item('B')]);
    session.receive(before);
    const [, sub, link] = cell(before, 0);
    const removal = session.draft(sub, 'value', '');
    session.draft(link, 'value', 'Went');
    session.receive(state(2, [item('B'), item('A')]));
    session.acknowledgeRemoval(removal, { slot: 'slot', rowIndex: 0 });
    const linkKey = (fieldIndex) => `${JSON.stringify({ ...link.target, fieldIndex })}:value`;
    expect(session.drafts.has(linkKey(1))).to.equal(false);
    expect(session.drafts.get(linkKey(2))).to.include({ value: 'Went', snapshot: before });
  });
});
