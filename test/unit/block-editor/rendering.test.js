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

  it('keeps an absent draft as a conflict when a collaborator swaps same-name blocks', async () => {
    const pair = '<table><tr><td>hero</td></tr><tr><td><h2>Heading</h2><p>Body</p></td></tr></table>';
    const fields = document.createElement('table');
    fields.innerHTML = '<tr><td>Fields</td></tr><tr><td><p>Heading</p><p>Body</p></td></tr>';
    element._fieldDefinitions = buildBlockFieldDefinitions({ template: describeBlock({ html: pair }), item: { fields } });
    element._templateTable = pair;
    const hero = (text) => `<div class="hero"><div><div><p>${text}</p></div></div></div>`;
    live = `<main><div>${hero('A')}${hero('B')}</div></main>`;
    await publish();
    type(control('Heading'), 'Mine');
    live = `<main><div>${hero('B')}${hero('A')}</div></main>`;
    await publish();
    blur(control('Heading'));
    await settle();
    expect(sent).to.deep.equal([]);
    expect(live).to.equal(`<main><div>${hero('B')}${hero('A')}</div></main>`);
    expect(control('Heading').value).to.equal('Mine');
    expect(element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]').textContent).to.include('STALE_LIVE');
  });

  it('writes newer text typed before a queued removal starts instead of removing the field', async () => {
    await publish('<h2>Title</h2><h3>Sub</h3><p><a href="/go">Go</a></p>');
    type(control('Subheading'), '');
    blur(control('Subheading'));
    type(control('Subheading'), 'Newer');
    await settle();
    expect(live).to.include('<h2>Title</h2><h3>Newer</h3><p><a href="/go">Go</a></p>');
    expect(control('Subheading').value).to.equal('Newer');
    expect(element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]')).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  it('keeps newer text typed during a removal as an absent draft and inserts it on blur', async () => {
    await publish('<h2>Title</h2><h3>Sub</h3><p><a href="/go">Go</a></p>');
    const { sendHTML } = sdk.actions;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sdk.actions.sendHTML = async (...args) => {
      await gate;
      return sendHTML(...args);
    };
    try {
      type(control('Subheading'), '');
      blur(control('Subheading'));
      await flush();
      expect(sent).to.deep.equal([]);
      type(control('Subheading'), 'Newer');
      release();
      await settle();
    } finally {
      sdk.actions.sendHTML = sendHTML;
    }
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Go</a></p>');
    expect(element._fields[1].absent).to.equal(true);
    expect(element._session.value(element._fields[1], 'value')).to.equal('Newer');
    expect(control('Subheading').value).to.equal('Newer');
    expect(element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]')).to.equal(null);
    blur(control('Subheading'));
    await settle();
    expect(live).to.include('<h2>Title</h2><h3>Newer</h3><p><a href="/go">Go</a></p>');
    expect(element._session.drafts.size).to.equal(0);
  });

  const holdWrites = () => {
    const { sendHTML } = sdk.actions;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sdk.actions.sendHTML = async (...args) => {
      await gate;
      return sendHTML(...args);
    };
    return () => {
      release();
      sdk.actions.sendHTML = sendHTML;
    };
  };

  it('commits text typed in the next field during a removal to that field', async () => {
    await publish('<h2>Title</h2><h3>Sub</h3><p><a href="/go">Go</a></p>');
    const release = holdWrites();
    type(control('Subheading'), '');
    blur(control('Subheading'));
    await flush();
    type(control('CTA'), 'Went');
    blur(control('CTA'));
    release();
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Went</a></p>');
    expect(control('CTA').value).to.equal('Went');
    expect(element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]')).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  it('keeps link text typed while its removal is saved and inserts it on blur', async () => {
    await publish('<h2>Title</h2><h3>Sub</h3><p><a href="/go">Go</a></p>');
    type(control('CTA', 'input[type="url"]'), '');
    blur(control('CTA', 'input[type="url"]'));
    await settle();
    expect(live).to.include('<p><a href="">Go</a></p>');
    const release = holdWrites();
    type(control('CTA'), '');
    blur(control('CTA'));
    await flush();
    type(control('CTA'), 'New');
    release();
    await settle();
    expect(live).to.include('<h2>Title</h2><h3>Sub</h3></div>');
    expect(element._fields[2].absent).to.equal(true);
    expect(element._session.value(element._fields[2], 'value')).to.equal('New');
    expect(control('CTA').value).to.equal('New');
    blur(control('CTA'));
    await settle();
    expect(live).to.include('<h2>Title</h2><h3>Sub</h3><p><a href="');
    expect(live).to.include('">New</a></p>');
    expect(element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]')).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  const enter = (input, value) => {
    input.value = value;
    input.dispatchEvent(new InputEvent('input'));
  };
  const alert = () => element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]');

  it('keeps the next field on its own text when Tab follows an absent-field insertion', async () => {
    control('Heading').focus();
    enter(control('Heading'), 'Title');
    control('CTA').focus();
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Go</a></p>');
    expect(labels()).to.deep.equal([['Heading', 'Title', false], ['Subheading', '', false], ['CTA', 'Go', false]]);
    expect(element._session.drafts.size).to.equal(0);
    control('Heading').focus();
    enter(control('Heading'), 'Title 2');
    control('Heading').blur();
    await settle();
    expect(live).to.include('<h2>Title 2</h2><p><a href="/go">Go</a></p>');
    expect(labels()).to.deep.equal([['Heading', 'Title 2', false], ['Subheading', '', false], ['CTA', 'Go', false]]);
    expect(alert()).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  it('keeps the previous field editable when Shift+Tab follows an optional-field removal', async () => {
    await publish('<h2>Title</h2><h3>Sub</h3><p><a href="/go">Go</a></p>');
    control('Subheading').focus();
    enter(control('Subheading'), '');
    control('Heading').focus();
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Go</a></p>');
    expect(labels()).to.deep.equal([['Heading', 'Title', false], ['Subheading', '', false], ['CTA', 'Go', false]]);
    expect(element._session.drafts.size).to.equal(0);
    enter(control('Heading'), 'Title 2');
    control('Heading').blur();
    await settle();
    expect(live).to.include('<h2>Title 2</h2><p><a href="/go">Go</a></p>');
    expect(alert()).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  it('commits an earlier field typed while an optional-field removal is saved', async () => {
    await publish('<h2>Title</h2><h3>Sub</h3><p><a href="/go">Go</a></p>');
    control('Subheading').focus();
    enter(control('Subheading'), '');
    control('Heading').focus();
    enter(control('Heading'), 'Title 2');
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Go</a></p>');
    expect(control('Heading').value).to.equal('Title 2');
    control('Heading').blur();
    await settle();
    expect(live).to.include('<h2>Title 2</h2><p><a href="/go">Go</a></p>');
    expect(alert()).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  const useTwoCells = async (cell) => {
    const pair = `<table><tr><td>hero</td></tr><tr><td>${template.match(/<td><h2>.*?<\/td>/)[0].slice(4, -5)}</td><td><p>Body</p></td></tr></table>`;
    const fields = document.createElement('table');
    fields.innerHTML = '<tr><td>Fields</td></tr><tr><td><p>Heading</p><p>Subheading</p><p>CTA</p></td><td><p>Body</p></td></tr>';
    element._fieldDefinitions = buildBlockFieldDefinitions({ template: describeBlock({ html: pair }), item: { fields } });
    element._templateTable = pair;
    live = `<main><div><div class="hero"><div><div>${cell}</div><div><p>Text</p></div></div></div></div></main>`;
    await publish();
  };

  it('commits text typed in another cell while an absent field is inserted', async () => {
    await useTwoCells('<p><a href="/go">Go</a></p>');
    control('Heading').focus();
    enter(control('Heading'), 'Title');
    control('Body').focus();
    enter(control('Body'), 'Changed');
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Go</a></p></div><div><p>Text</p>');
    expect(control('Body').value).to.equal('Changed');
    expect(element._session.drafts.size).to.equal(1);
    control('Body').blur();
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Go</a></p></div><div><p>Changed</p>');
    expect(alert()).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  it('commits text typed in another cell while an optional field is removed', async () => {
    await useTwoCells('<h2>Title</h2><h3>Sub</h3><p><a href="/go">Go</a></p>');
    control('Subheading').focus();
    enter(control('Subheading'), '');
    control('Body').focus();
    enter(control('Body'), 'Changed');
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Go</a></p></div><div><p>Text</p>');
    expect(control('Body').value).to.equal('Changed');
    control('Body').blur();
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Go</a></p></div><div><p>Changed</p>');
    expect(alert()).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  it('keeps a later field draft on its field after an image is uploaded into an absent slot', async () => {
    const pictured = '<table><tr><td>hero</td></tr><tr><td><p><picture><img src="/img.png"></picture></p><h2>Heading</h2><p><a href="/cta">CTA</a></p></td></tr></table>';
    const fields = document.createElement('table');
    fields.innerHTML = '<tr><td>Fields</td></tr><tr><td><p>Image</p><p>Heading</p><p>CTA</p></td></tr>';
    element._fieldDefinitions = buildBlockFieldDefinitions({ template: describeBlock({ html: pictured }), item: { fields } });
    element._templateTable = pictured;
    await publish('<h2>Title</h2><p><a href="/go">Go</a></p>');
    const { daFetch } = sdk.actions;
    sdk.actions.daFetch = async (url, options) => (options?.method === 'POST'
      ? new Response(JSON.stringify({ source: { contentUrl: 'https://content.da.live/org/site/.page/up.png' } }))
      : new Response(new Blob(['x'], { type: 'image/png' })));
    sdk.token = 'token';
    try {
      type(control('CTA'), 'Went');
      const image = element.shadowRoot.querySelector('[data-field="Image"]');
      image.querySelector('button').click();
      const input = image.querySelector('input[type="file"]');
      const files = new DataTransfer();
      files.items.add(new File(['x'], 'up.png', { type: 'image/png' }));
      input.files = files.files;
      input.dispatchEvent(new Event('change'));
      await element._documentOperation;
      await settle();
    } finally {
      sdk.actions.daFetch = daFetch;
      delete sdk.token;
    }
    expect(live).to.include('up.png" alt=""></picture></p><h2>Title</h2><p><a href="/go">Go</a></p>');
    expect(control('Heading').value).to.equal('Title');
    expect(control('CTA').value).to.equal('Went');
    blur(control('CTA'));
    await settle();
    expect(live).to.include('<h2>Title</h2><p><a href="/go">Went</a></p>');
    expect(element._fieldErrorCode).to.equal('');
    expect(element._session.drafts.size).to.equal(0);
  });

  it('keeps an absent-field draft on its own block when another same-name block is selected', async () => {
    const hero = (cell) => `<div class="hero"><div><div>${cell}</div></div></div>`;
    live = `<main><div>${hero('<p><a href="/go">Go</a></p>')}${hero('<p><a href="/go">Go</a></p>')}</div></main>`;
    await publish();
    type(control('Heading'), 'Mine');
    listener({ html: live, selection: { blockIndex: 1 }, editable: true });
    await element.updateComplete;
    expect(element._session.value(element._fields[0], 'value')).to.equal('');
    type(control('Heading'), 'Other');
    listener({ html: live, selection: { blockIndex: 0 }, editable: true });
    await element.updateComplete;
    expect(control('Heading').value).to.equal('Mine');
  });

  it('shows each block its own absent-field text when the selection switches before blur', async () => {
    const hero = (cell) => `<div class="hero"><div><div>${cell}</div></div></div>`;
    live = `<main><div>${hero('<p><a href="/go">Go</a></p>')}${hero('<p><a href="/go">Go</a></p>')}</div></main>`;
    await publish();
    type(control('Heading'), 'Mine');
    listener({ html: live, selection: { blockIndex: 1 }, editable: true });
    await element.updateComplete;
    expect(control('Heading').value).to.equal('');
    listener({ html: live, selection: { blockIndex: 0 }, editable: true });
    await element.updateComplete;
    expect(control('Heading').value).to.equal('Mine');
  });

  it('shows each block its own present-field text when the selection switches before blur', async () => {
    const hero = (cell) => `<div class="hero"><div><div>${cell}</div></div></div>`;
    live = `<main><div>${hero('<h2>Title</h2><p><a href="/go">Go</a></p>')}${hero('<h2>Title</h2><p><a href="/go">Go</a></p>')}</div></main>`;
    await publish();
    type(control('Heading'), 'Mine');
    type(control('CTA', 'input[type="url"]'), '/mine');
    listener({ html: live, selection: { blockIndex: 1 }, editable: true });
    await element.updateComplete;
    expect(control('Heading').value).to.equal('Title');
    expect(control('CTA', 'input[type="url"]').value).to.equal('/go');
    listener({ html: live, selection: { blockIndex: 0 }, editable: true });
    await element.updateComplete;
    expect(control('Heading').value).to.equal('Mine');
    expect(control('CTA', 'input[type="url"]').value).to.equal('/mine');
  });

  it('commits text typed in another cell after removing the last field of a cell', async () => {
    const pair = '<table><tr><td>hero</td></tr><tr><td><h2>Heading</h2></td><td><p>Body</p></td></tr></table>';
    const fields = document.createElement('table');
    fields.innerHTML = '<tr><td>Fields</td></tr><tr><td><p>Heading</p></td><td><p>Body</p></td></tr>';
    element._fieldDefinitions = buildBlockFieldDefinitions({ template: describeBlock({ html: pair }), item: { fields } });
    element._templateTable = pair;
    live = '<main><div><div class="hero"><div><div><h2>Title</h2></div><div><p>Text</p></div></div></div></div></main>';
    await publish();
    const release = holdWrites();
    control('Heading').focus();
    enter(control('Heading'), '');
    control('Body').focus();
    release();
    await settle();
    expect(live).to.include('<div><div></div><div><p>Text</p></div></div>');
    enter(control('Body'), 'Edited');
    control('Body').blur();
    await settle();
    expect(live).to.include('<p>Edited</p>');
    expect(alert()).to.equal(null);
    expect(element._session.drafts.size).to.equal(0);
  });

  it('keeps an inserted draft unacknowledged when a same-name block already holding the value replaces its block', async () => {
    const hero = (cell) => `<div class="hero"><div><div>${cell}</div></div></div>`;
    const other = hero('<h2>Title</h2><p><a href="/go">Go</a></p>');
    live = `<main><div>${hero('<p><a href="/go">Go</a></p>')}${other}</div></main>`;
    await publish();
    const { sendHTML } = sdk.actions;
    sdk.actions.sendHTML = async (...args) => {
      sdk.actions.sendHTML = sendHTML;
      const result = await sendHTML(...args);
      live = `<main><div>${other}${hero('<h2>Title</h2><p><a href="/go">Go</a></p>')}</div></main>`;
      return { ...result, html: live };
    };
    try {
      type(control('Heading'), 'Title');
      type(control('CTA'), 'Went');
      blur(control('Heading'));
      await settle();
    } finally {
      sdk.actions.sendHTML = sendHTML;
    }
    expect(alert().textContent).to.include('STALE_LIVE');
    expect([...element._session.drafts.values()].map((draft) => draft.value)).to.have.members(['Title', 'Went']);
    expect([...element._session.drafts.values()].every((draft) => draft.revision !== element._session.snapshot.revision)).to.equal(true);
  });

  it('keeps next-field text bound to its block when a collaborator swaps same-name blocks during a removal', async () => {
    const hero = (cell) => `<div class="hero"><div><div>${cell}</div></div></div>`;
    const other = hero('<h2>Other</h2><p><a href="/go">Go</a></p>');
    live = `<main><div>${hero('<h2>Title</h2><h3>Sub</h3><p><a href="/go">Go</a></p>')}${other}</div></main>`;
    await publish();
    const { sendHTML } = sdk.actions;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sdk.actions.sendHTML = async (...args) => {
      await gate;
      sdk.actions.sendHTML = sendHTML;
      const result = await sendHTML(...args);
      live = `<main><div>${other}${hero('<h2>Title</h2><p><a href="/go">Go</a></p>')}</div></main>`;
      return { ...result, html: live };
    };
    try {
      type(control('Subheading'), '');
      blur(control('Subheading'));
      await flush();
      type(control('CTA'), 'Went');
      blur(control('CTA'));
      release();
      await settle();
    } finally {
      sdk.actions.sendHTML = sendHTML;
    }
    expect(live).to.not.include('Went');
    expect(element.shadowRoot.querySelector('.nx-input-error-msg[role="alert"]').textContent).to.include('STALE_LIVE');
    expect(element._session.drafts.size).to.equal(1);
  });

  it('does not restore a link whose display text is only focused while its removal is saved', async () => {
    await publish('<h2>Title</h2><h3>Sub</h3><p><a href="">Go</a></p>');
    const release = holdWrites();
    type(control('CTA'), '');
    blur(control('CTA'));
    await flush();
    control('CTA').dispatchEvent(new FocusEvent('focus'));
    release();
    await settle();
    expect(live).to.include('<h2>Title</h2><h3>Sub</h3></div>');
    expect(element._fields[2].absent).to.equal(true);
    expect(element._session.value(element._fields[2], 'value')).to.equal('');
    expect(element._session.drafts.size).to.equal(0);
  });
});
