import { expect } from '@esm-bundle/chai';
import {
  richCapabilities, richConfig, richtextSettings, withLinkTypes, withPreview,
} from '../../../tools/block-editor/rich-config.js';

const SOURCE = 'https://main--site--org.aem.live/tools/block-editor/settings.json';

describe('rich text site settings', () => {
  it('reads styles, buttons, mark labels and a same-origin preview stylesheet', () => {
    const config = richConfig([
      { kind: ' Style ', name: 'Eyebrow', label: '', value: '[[eyebrow|{text}]]' },
      { kind: 'button', name: 'glass', label: 'Glass', value: 'strong  em' },
      { kind: 'mark', name: 'em', label: 'Accent', value: '' },
      { kind: 'preview', name: '', value: '../../styles/preview.css', source: SOURCE },
    ]);
    expect(config).to.deep.equal({
      styles: [{
        name: 'eyebrow', label: 'eyebrow', prefix: '[[eyebrow|', suffix: ']]',
      }],
      buttons: [{ name: 'glass', label: 'Glass', marks: 'em strong' }],
      labels: { strong: 'Bold', em: 'Accent' },
      preview: 'https://main--site--org.aem.live/styles/preview.css',
      error: '',
      linkTypes: [],
      linkTypesError: '',
    });
  });

  [
    [{ kind: 'colour', name: 'x' }, 'unknown kind "colour"'],
    [{ kind: 'style', name: 'h2', value: '<{text}>' }, '"h2" cannot be a style name'],
    [{ kind: 'style', name: 'buttons', value: '<{text}>' }, '"buttons" cannot be a style name'],
    [{ kind: 'style', name: 'two words', value: '<{text}>' }, '"two words" cannot be a style name'],
    [{ kind: 'style', name: 'tag', value: 'tag' }, 'style "tag" needs {text} exactly once'],
    [{ kind: 'style', name: 'tag', value: '{text}{text}' }, 'style "tag" needs {text} exactly once'],
    [{ kind: 'style', name: 'tag', value: '{text}]' }, 'style "tag" needs text before and after {text}'],
    [{ kind: 'button', name: 'link', value: 'em link' }, 'button "link" must be strong, em or em strong'],
    [{ kind: 'button', name: 'twice', value: 'em em' }, 'button "twice" must be strong, em or em strong'],
    [{ kind: 'mark', name: 'link', label: 'Link' }, 'only strong and em can be relabelled, not "link"'],
    [{ kind: 'preview', value: 'https://elsewhere.test/p.css', source: SOURCE }, 'must be an https URL on https://main--site--org.aem.live'],
    [{ kind: 'preview', value: 'http://main--site--org.aem.live/p.css', source: SOURCE }, 'must be an https URL'],
    [{ kind: 'preview', value: 'p.css', source: 'http://localhost:3000/library.json' }, 'must be an https URL on http://localhost:3000'],
  ].forEach(([row, problem]) => {
    it(`refuses ${JSON.stringify(row)}`, () => {
      const config = richConfig([row]);
      expect(config.error).to.include('Rich text configuration: ').and.include(problem);
      expect([config.styles, config.preview]).to.deep.equal([[], '']);
    });
  });

  it('refuses a name or a button variant set twice, but keeps the first of each', () => {
    const config = richConfig([
      { kind: 'button', name: 'a', value: 'em' },
      { kind: 'button', name: 'b', value: 'em' },
      { kind: 'style', name: 'tag', value: '<{text}>' },
      { kind: 'style', name: 'tag', value: '[{text}]' },
    ]);
    expect(config.error).to.equal('Rich text configuration: button value em is set twice; style tag is set twice.');
    expect([config.buttons, config.styles]).to.deep.equal([
      [{ name: 'a', label: 'a', marks: 'em' }],
      [{
        name: 'tag', label: 'tag', prefix: '<', suffix: '>',
      }],
    ]);
    const marks = richConfig([{ kind: 'mark', name: 'em', label: 'Accent' }, { kind: 'mark', name: 'em', label: 'Slant' }]);
    expect(marks.labels.em).to.equal('Accent');
  });

  it('skips empty rows, but not a row with a missing kind', () => {
    const blank = { kind: ' ', name: '', label: '', value: '', source: SOURCE };
    const config = richConfig([blank, { kind: 'button', name: 'glass', value: 'em strong' }, {}]);
    expect([config.error, config.buttons.length]).to.deep.equal(['', 1]);
    expect(richConfig([{ name: 'glass', value: 'em strong' }]).error).to.include('unknown kind ""');
  });

  it('adds the preview stylesheet as a promise', () => {
    const config = richConfig([{ kind: 'preview', value: '/p.css', source: SOURCE }]);
    const sheet = Promise.resolve(null);
    expect(withPreview(config, (href) => href === 'https://main--site--org.aem.live/p.css' && sheet).sheet).to.equal(sheet);
    expect(withPreview(richConfig(), () => sheet).sheet).to.equal(undefined);
  });

  it('grants a field the site styles and button variants it lists', () => {
    const config = richConfig([
      { kind: 'style', name: 'eyebrow', value: '[[eyebrow|{text}]]' },
      { kind: 'button', name: 'glass', value: 'em strong' },
    ]);
    expect([...richCapabilities(undefined, config).allowed]).to.have.members([
      'strong', 'em', 'link', 'lists', 'buttons', 'buttons em strong', 'body', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'eyebrow',
    ]);
    expect([...richCapabilities({ marks: ['em', 'link'], styles: ['eyebrow'] }, config).allowed])
      .to.have.members(['em', 'link', 'eyebrow', 'body']);
    expect(richCapabilities({ marks: ['accent', 'bold'], styles: ['h7', 'eyebrow'] }, richConfig()).error)
      .to.equal('Unknown rich text settings: accent, bold, h7, eyebrow');
    expect(richCapabilities({}, richConfig([{ kind: 'mark', name: 'x' }])).error)
      .to.equal('Rich text configuration: only strong and em can be relabelled, not "x".');
  });
});

describe('rich text settings from the settings file', () => {
  const settings = (richtext) => ({ href: SOURCE, json: { richtext } });
  const at = `Block Editor settings: ${SOURCE}`;

  it('reads styles, buttons, marks and a preview resolved against the settings file', () => {
    expect(richtextSettings(settings({
      styles: [{ name: 'eyebrow', label: 'Eyebrow', value: '[[eyebrow|{text}]]' }],
      buttons: [
        { name: 'primary', label: 'Primary', marks: 'strong' },
        { name: 'glass', label: 'Glass', marks: 'em strong' },
      ],
      marks: [{ name: 'em', label: 'Accent' }],
      preview: '/styles/editor-preview.css',
    }))).to.deep.equal({
      styles: [{
        name: 'eyebrow', label: 'Eyebrow', prefix: '[[eyebrow|', suffix: ']]',
      }],
      buttons: [{ name: 'primary', label: 'Primary', marks: 'strong' }, { name: 'glass', label: 'Glass', marks: 'em strong' }],
      labels: { strong: 'Bold', em: 'Accent' },
      preview: 'https://main--site--org.aem.live/styles/editor-preview.css',
      error: '',
      linkTypes: [],
      linkTypesError: '',
    });
  });

  it('uses the defaults without a settings file or without richtext in it', () => {
    [{}, { href: SOURCE }, { href: SOURCE, json: { options: {} } }, settings({})].forEach((value) => {
      expect(richtextSettings(value), JSON.stringify(value)).to.deep.equal(richConfig());
    });
  });

  [
    [settings('eyebrow'), `${at}: richtext must be an object.`],
    [settings([]), `${at}: richtext must be an object.`],
    [settings({ styles: { name: 'eyebrow' } }), `${at}: richtext.styles must be a list of objects.`],
    [settings({ buttons: ['strong'] }), `${at}: richtext.buttons must be a list of objects.`],
    [settings({ preview: 5 }), `${at}: richtext.preview must be text.`],
    [{ href: SOURCE, json: [] }, `${at} must hold an object.`],
    [{ href: SOURCE, failed: true }, `${at} could not be loaded.`],
  ].forEach(([value, error]) => {
    it(`refuses ${JSON.stringify(value.json ?? value)} with an error naming the file`, () => {
      expect(richtextSettings(value)).to.deep.equal({ ...richConfig(), error });
    });
  });

  it('names the settings file in entry errors and keeps the preview on its origin', () => {
    expect(richtextSettings(settings({
      buttons: [{ name: 'link', marks: 'link' }], preview: 'https://elsewhere.test/p.css',
    })).error).to.equal(`${at}: richtext: button "link" must be strong, em or em strong; `
      + 'the preview stylesheet must be an https URL on https://main--site--org.aem.live.');
  });
});

// The `links` key of the site's Block Editor settings file. Any problem with it leaves links in plain mode with its
// own diagnostic, never the rich text error.
describe('rich text site settings: link types from the settings file', () => {
  const FILE = 'https://main--site--org.aem.live/tools/block-editor/settings.json';
  const TYPES = [{ name: 'internal', label: 'Internal', prefix: '/' }];
  const STYLE = { kind: 'style', name: 'eyebrow', value: '[[eyebrow|{text}]]' };

  it('reads link types from links, ignoring keys it does not know, and names skipped entries', () => {
    const json = { future: { anything: 1 }, links: [...TYPES, { name: 'Bad' }] };
    const loaded = withLinkTypes(richConfig([STYLE]), { href: FILE, json });
    expect([loaded.linkTypes.map(({ name }) => name), loaded.styles.length, loaded.error]).to.deep.equal([['internal'], 1, '']);
    expect(loaded.linkTypesError).to.include('entry 2');
  });

  it('uses plain links without an error when there is no file, no URL or no links', () => {
    [undefined, {}, { href: FILE }, { href: FILE, json: {} }].forEach((settings) => {
      expect(withLinkTypes(richConfig(), settings), JSON.stringify(settings)).to.deep.equal(richConfig());
    });
  });

  it('uses plain links with an error for a malformed file or one that cannot be read', () => {
    [[TYPES, 'object'], [null, 'object'], [{ links: TYPES[0] }, 'list']].forEach(([json, problem]) => {
      const { linkTypes, linkTypesError } = withLinkTypes(richConfig(), { href: FILE, json });
      expect([linkTypes, linkTypesError.includes(problem)], JSON.stringify(json)).to.deep.equal([[], true]);
    });
    const failed = withLinkTypes(richConfig(), { href: FILE, failed: true });
    expect([failed.linkTypes, failed.linkTypesError.includes(FILE), failed.error]).to.deep.equal([[], true, '']);
  });
});
