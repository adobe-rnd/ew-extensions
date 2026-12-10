import { expect } from '@esm-bundle/chai';
import { describeBlock } from '../../../tools/block-editor/document.js';
import { buildBlockFieldDefinitions } from '../../../tools/block-editor/fields.js';

describe('block editor rendered optional fields', () => {
  const template = '<table><tr><td>hero</td></tr><tr><td><h2>Heading</h2><h3>Subheading</h3><p><a href="/cta">CTA</a></p></td></tr></table>';
  const page = (cell) => `<main><div><div class="hero"><div><div>${cell}</div></div></div></div></main>`;
  const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  let live;
  let listener;
  let sent;
  let element;
  const sdk = {
    context: { org: 'org', site: 'site', path: '/page' },
    capabilities: { liveDocument: 1, sendHTMLReplace: 1 },
    actions: {
      subscribeLiveDocument: (callback) => {
        listener = callback;
        return () => { listener = null; };
      },
      daFetch: async () => new Response('{}'),
      sendHTML: async (html, options) => {
        sent.push(html);
        if (options.expected.html !== live) return { ok: false, error: 'STALE_LIVE' };
        const doc = new DOMParser().parseFromString(live, 'text/html');
        const replacement = new DOMParser().parseFromString(html, 'text/html').body.firstElementChild;
        doc.querySelector('.hero').replaceWith(replacement);
        live = doc.querySelector('main').outerHTML;
        return { ok: true, html: live, selection: { blockIndex: 0 }, editable: true };
      },
    },
  };
  const publish = async (cell) => {
    if (cell !== undefined) live = page(cell);
    listener({ html: live, selection: { blockIndex: 0 }, editable: true });
    await element.updateComplete;
  };
  const settle = async () => {
    for (let pass = 0; pass < 5; pass += 1) {
      await element._fieldWriteQueue;
      await flush();
    }
    await element.updateComplete;
  };
  const control = (label, selector = 'input[type="text"]') => element.shadowRoot
    .querySelector(`[data-field="${label}"] ${selector}`);
  const type = (input, value) => {
    input.dispatchEvent(new FocusEvent('focus'));
    input.value = value;
    input.dispatchEvent(new InputEvent('input'));
  };
  const blur = (input) => input.dispatchEvent(new FocusEvent('blur'));
  const labels = () => [...element.shadowRoot.querySelectorAll('[data-field]')].map((entry) => [
    entry.dataset.field, entry.querySelector('input[type="text"]').value,
    entry.querySelector('input[type="text"]').readOnly,
  ]);

  before(async () => {
    window.blockEditorTestSdk = sdk;
    const originalFetch = window.fetch;
    window.fetch = (resource, options) => (String(resource).endsWith('.css')
      ? Promise.resolve(new Response('')) : originalFetch(resource, options));
    try {
      await import('../../../tools/block-editor/block-editor.js?lit/');
    } finally {
      window.fetch = originalFetch;
    }
  });

  beforeEach(async () => {
    sent = [];
    element = document.createElement('ew-block-properties');
    element._reloadLibrary = async () => {};
    document.body.append(element);
    while (!listener) await flush();
    await publish('<p><a href="/go">Go</a></p>');
    const fields = document.createElement('table');
    fields.innerHTML = '<tr><td>Fields</td></tr><tr><td><p>Heading</p><p>Subheading</p><p>CTA</p></td></tr>';
    element._fieldDefinitions = buildBlockFieldDefinitions({ template: describeBlock({ html: template }), item: { fields } });
    element._templateTable = template;
    await element.updateComplete;
  });
  afterEach(() => element.remove());

  it('keeps typing in an absent field when a collaborator inserts it before blur', async () => {
    type(control('Heading'), 'Mine');
    await publish('<h2>Remote</h2><p><a href="/go">Go</a></p>');
    expect(control('Heading').value).to.equal('Mine');
    expect(element._fields[0]).to.include({ value: 'Remote' });
    blur(control('Heading'));
    await settle();
    expect(sent).to.deep.equal([]);
    expect(live).to.include('<h2>Remote</h2>');
    expect(control('Heading').value).to.equal('Mine');
    const alert = element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]');
    expect(alert.textContent).to.include('STALE_LIVE');
    const discard = [...element.shadowRoot.querySelectorAll('button')]
      .find((button) => button.textContent.trim() === 'Discard changes');
    discard.click();
    await element.updateComplete;
    expect(control('Heading').value).to.equal('Remote');
    expect(element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]')).to.equal(null);
  });

  it('inserts typed absent text and keeps newer typing as a draft after its own insertion', async () => {
    type(control('Heading'), 'Title');
    blur(control('Heading'));
    type(control('Heading'), 'Title more');
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Go</a></p>');
    expect(control('Heading').value).to.equal('Title more');
    blur(control('Heading'));
    await settle();
    expect(live).to.include('<h2>Title more</h2><p><a href="/go">Go</a></p>');
    expect(element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]')).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  it('shows an absent field that cannot be inserted with its label but disabled until it can', async () => {
    expect(labels()).to.deep.equal([['Heading', '', false], ['Subheading', '', true], ['CTA', 'Go', false]]);
    expect(element.shadowRoot.querySelector('[data-field="Subheading"]').getAttribute('aria-disabled')).to.equal('true');
    expect(element.shadowRoot.querySelector('[data-field="Subheading"] label').textContent).to.equal('Subheading');
    type(control('Heading'), 'Title');
    blur(control('Heading'));
    await settle();
    expect(labels()).to.deep.equal([['Heading', 'Title', false], ['Subheading', '', false], ['CTA', 'Go', false]]);
    type(control('Subheading'), 'Sub');
    blur(control('Subheading'));
    await settle();
    expect(live).to.include('<h2>Title</h2><h3>Sub</h3><p><a href="/go">Go</a></p>');
    expect(labels()).to.deep.equal([['Heading', 'Title', false], ['Subheading', 'Sub', false], ['CTA', 'Go', false]]);
  });
});
