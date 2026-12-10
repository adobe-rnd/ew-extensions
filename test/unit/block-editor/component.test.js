import { expect } from '@esm-bundle/chai';
import { nothing } from 'da-lit';

describe('block editor sidebar workflow', () => {
  let Component;
  let sdk;
  let element;
  let calls;
  let library;
  let unsubscribeCount = 0;
  const liveHtml = '<main><div><div class="cards"><div><div><p>Hello</p></div></div></div></div></main>';
  const blockTarget = { attribute: 'data-block-index', index: 10 };
  const fieldTarget = { ...blockTarget, rowIndex: 0, cellIndex: 0, fieldIndex: 0 };
  const field = { type: 'text', value: 'Hello', target: fieldTarget, readOnly: false };
  const block = { target: blockTarget, name: 'Cards', variant: '', rows: [{ cells: [{ fields: [field] }] }] };
  const snapshot = (revision = 1) => ({
    documentId: 'doc', revision, html: '<main>Preview</main>', editable: true, blocks: [block], selectedBlock: blockTarget,
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const showTextFields = (values = ['Hello', 'Second'], revision = 1) => {
    const next = structuredClone(snapshot(revision));
    next.blocks[0].rows[0].cells[0].fields = values.map((value, fieldIndex) => ({
      ...field, value, target: { ...fieldTarget, fieldIndex },
    }));
    sdk.callback(next);
    element._fieldDefinitions = values.map((value, fieldIndex) => ({
      key: `field-${fieldIndex}`, label: `Field ${fieldIndex}`, rowIndex: 0, cellIndex: 0,
      fieldIndex, type: 'text', rowCount: 1, cellCount: 1, fieldCount: values.length,
    }));
    return element._fields;
  };

  before(async () => {
    calls = [];
    sdk = {
      token: 'test-token',
      context: { org: 'org', site: 'site', path: '/page' },
      capabilities: { liveDocument: 1, sendHTMLReplace: 1 },
      listeners: new Set(),
      actions: {
        subscribeLiveDocument: (callback) => {
          sdk.lastSubscriber = callback;
          sdk.listeners.add(callback);
          return () => { sdk.listeners.delete(callback); unsubscribeCount += 1; };
        },
        daFetch: async () => new Response(liveHtml),
        sendHTML: async () => ({ ok: true, html: liveHtml, selection: { blockIndex: 0 }, editable: true }),
        applyChanges: async (request) => {
          calls.push(['applyChanges', request]);
          if (request.changes.every((change) => ['setText', 'setLink'].includes(change.type))) {
            const next = structuredClone(element._session.snapshot);
            next.revision = request.revision + 1;
            request.changes.forEach((change) => {
              const current = next.blocks.find((entry) => entry.target.index === change.target.index)
                .rows[change.target.rowIndex].cells[change.target.cellIndex].fields[change.target.fieldIndex];
              const value = change.target.itemIndex === undefined
                ? current : current.items[change.target.itemIndex];
              value[change.type === 'setText' ? 'value' : 'href'] = change.type === 'setText'
                ? change.value : change.href;
            });
            sdk.callback(next);
            return next;
          }
          if (request.changes.every((change) => change.type === 'insertField')) {
            const next = structuredClone(element._session.snapshot);
            next.revision = request.revision + 1;
            request.changes.forEach(({
              target, source, property, value,
            }) => {
              const definition = element._fieldDefinitions
                .find((entry) => JSON.stringify(entry.templateTarget) === JSON.stringify(source));
              const [type, ...kinds] = definition.signature.split(':');
              const link = kinds.includes('link');
              const added = {
                type,
                tagName: kinds.includes('heading') ? 'H2' : 'P',
                value: type === 'list' ? '' : value,
                readOnly: false,
                ...(link ? { href: property === 'href' ? value : '' } : {}),
                ...(type === 'list' ? { items: [{ type: 'text', value, readOnly: false }] } : {}),
              };
              const cell = next.blocks.find((entry) => entry.target.index === target.index)
                .rows[target.rowIndex].cells[target.cellIndex];
              const at = cell.fields.findIndex((entry) => entry.target.fieldIndex === target.fieldIndex);
              if (target.position === 'append') cell.fields.push(added);
              else cell.fields.splice(at + (target.position === 'after' ? 1 : 0), 0, added);
              cell.fields.forEach((entry, fieldIndex) => {
                Object.assign(entry, {
                  target: {
                    attribute: target.attribute, index: target.index, rowIndex: target.rowIndex, cellIndex: target.cellIndex, fieldIndex,
                  },
                });
              });
            });
            sdk.callback(next);
            return next;
          }
          return { documentId: request.documentId, revision: request.revision + 1 };
        },
        uploadImage: async (request, file) => {
          calls.push(['uploadImage', request, file]);
          return { src: 'https://content.da.live/org/site/.page/uploaded.png' };
        },
        setPrompt: async (...args) => { calls.push(['setPrompt', ...args]); },
        showPanel: (name) => { calls.push(['showPanel', name]); },
      },
    };
    sdk.emit = (value) => [...sdk.listeners].forEach((callback) => callback(value));
    window.blockEditorTestSdk = sdk;
    const url = window.location.href;
    const indexUrl = `${window.location.origin}/fixture/library.json`;
    window.history.replaceState(null, '',
      `?live=${encodeURIComponent(window.location.origin)}&library=${encodeURIComponent(indexUrl)}`);
    const originalFetch = window.fetch;
    window.fetch = (resource, options) => (String(resource).endsWith('.css')
      ? Promise.resolve(new Response('')) : originalFetch(resource, options));
    try {
      ({ EwBlockProperties: Component } = await import('../../../tools/block-editor/block-editor.js'));
      library = await import('../../../tools/block-editor/library.js');
    } finally {
      window.fetch = originalFetch;
      window.history.replaceState(null, '', url);
    }
  });

  beforeEach(async () => {
    calls.length = 0;
    element = new Component();
    element.attachShadow({ mode: 'open' });
    document.body.append(element);
    await flush();
    element._sourceActions = element._actions;
    // Isolate UI workflows from the source adapter, which has its own integration tests.
    element._actions = sdk.actions;
    element._hashState = {};
    sdk.callback = (value) => {
      if (!element.isConnected) return;
      element._session.receive(value);
      element._refresh();
    };
    sdk.callback(snapshot());
    element._fieldDefinitions = [{
      key: 'title', label: 'Title', rowIndex: 0, cellIndex: 0, fieldIndex: 0,
      type: 'text', rowCount: 1, cellCount: 1, fieldCount: 1,
    }];
  });
  afterEach(() => element.remove());

  it('downloads content image bytes once for fields and repeating-item thumbnails', async () => {
    const fetch = sdk.actions.daFetch;
    const requests = [];
    sdk.actions.daFetch = async (url, options) => {
      requests.push({ url, options });
      return new Response(new Blob(['image bytes'], { type: 'image/jpeg' }));
    };
    const image = {
      type: 'image', label: 'Image', value: 'https://content.da.live/org/site/.page/photo.jpg',
      target: fieldTarget,
    };
    element._itemTable = { rows: [{ cells: [{ fields: [image] }] }] };
    const loaded = new Promise((resolve) => { element.requestUpdate = resolve; });
    try {
      expect(JSON.stringify(element._renderField(image))).not.to.include(image.value);
      expect(JSON.stringify(element._renderItemPreview(0))).not.to.include(image.value);
      await loaded;
      expect(requests).to.have.length(1);
      expect(requests[0].url).to.equal(image.value);
      expect(requests[0].options.credentials).to.equal('omit');
      const preview = element._imagePreviews.get(image.value);
      expect(preview).to.match(/^blob:/);
      expect(JSON.stringify(element._renderField(image))).to.include(preview);
      expect(JSON.stringify(element._renderItemPreview(0))).to.include(preview);
      expect(image.value).to.equal('https://content.da.live/org/site/.page/photo.jpg');
    } finally {
      sdk.actions.daFetch = fetch;
    }
  });

  it('styles global and inline errors as padded pale-red panels', async () => {
    const response = await fetch('/tools/block-editor/block-editor.css');
    expect(response.ok).to.equal(true);
    const sheet = new CSSStyleSheet();
    await sheet.replace(await response.text());
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [sheet];
    root.innerHTML = `<p class="nx-input-error-msg" role="alert">Preview failed</p>
      <div class="ew-pm-fields"><span class="nx-input-error-msg" role="alert">Invalid field</span></div>`;
    document.body.append(host);
    try {
      const alerts = root.querySelectorAll('[role="alert"]');
      for (const alert of alerts) {
        const style = getComputedStyle(alert);
        expect(style.display).to.equal('block');
        expect(style.backgroundColor).to.equal('rgb(255, 241, 240)');
        expect(style.color).to.equal('rgb(163, 33, 25)');
        expect(style.borderTopWidth).to.equal('1px');
        expect(style.borderRadius).to.equal('8px');
        expect(style.paddingTop).to.equal('12px');
        expect(style.overflowWrap).to.equal('anywhere');
      }
      expect(getComputedStyle(alerts[0]).marginLeft).to.equal('16px');
      expect(getComputedStyle(alerts[1]).marginLeft).to.equal('0px');
    } finally {
      host.remove();
    }
  });

  it('reports image download failures without blocking the editor or falling back', async () => {
    const fetch = sdk.actions.daFetch;
    sdk.actions.daFetch = async () => new Response('', { status: 403 });
    const image = { type: 'image', label: 'Image', value: 'https://content.da.live/org/site/image.jpg' };
    try {
      element._renderField(image);
      await flush();
      expect(element._imagePreviewError).to.include('Image download failed: 403');
      expect(JSON.stringify(element.render())).to.include(element._imagePreviewError);
      expect(JSON.stringify(element._renderField(image))).not.to.include(image.value);
      expect(element._hostError).to.equal('');
    } finally {
      sdk.actions.daFetch = fetch;
    }
  });

  it('ignores late image download callbacks after disconnect', async () => {
    const fetch = sdk.actions.daFetch;
    let finish;
    sdk.actions.daFetch = () => new Promise((resolve) => { finish = resolve; });
    try {
      element._renderField({ type: 'image', value: 'https://content.da.live/org/site/image.jpg' });
      await flush();
      element.remove();
      finish(new Response('', { status: 403 }));
      await flush();
      expect(element._imagePreviewError).to.equal('');
      expect(element._imagePreviews).to.equal(null);
    } finally {
      sdk.actions.daFetch = fetch;
    }
  });

  it('shows the local admin selector above connection and document states', () => {
    for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
      const selector = JSON.stringify(element._renderAdminSelector(hostname));
      expect(selector).to.include('Admin environment');
      expect(selector).to.include('https://stage-admin.da.live');
      expect(selector).to.include('https://admin.da.live');
      expect(selector).to.include('Stage');
      expect(selector).to.include('Prod');
    }
    expect(element._renderAdminSelector('extension.example')).to.equal(nothing);
    element._hostError = 'Connecting to editor…';
    let rendered = JSON.stringify(element.render());
    expect(rendered.indexOf('Admin environment')).to.be.lessThan(rendered.indexOf('Connecting to editor'));
    element._hostError = '';
    element._session.snapshot = null;
    rendered = JSON.stringify(element.render());
    expect(rendered.indexOf('Admin environment')).to.be.lessThan(rendered.indexOf('Waiting for a live canvas'));
  });

  it('receives live caret updates and unsubscribes on removal', async () => {
    element._actions = element._sourceActions;
    sdk.emit({ html: liveHtml, selection: { blockIndex: 0 } });
    await flush();
    expect(element._name).to.equal('cards');
    expect(element._session.snapshot.html).to.equal(liveHtml);
    const selected = element._session.snapshot.liveBlockSignature;
    sdk.emit({ html: liveHtml, selection: { blockIndex: null } });
    expect(element._hasBlock).to.equal(false);
    sdk.emit({ html: liveHtml, selection: { blockIndex: 0 } });
    expect(element._session.snapshot.liveBlockSignature).to.equal(selected);
    const callback = sdk.lastSubscriber;
    const previous = unsubscribeCount;
    element.remove();
    expect(unsubscribeCount).to.equal(previous + 1);
    callback({ html: liveHtml.replace('Hello', 'Late'), selection: { blockIndex: 0 } });
    expect(element._session.snapshot.html).to.equal(liveHtml);
  });
  it('shows the no-selection illustration only when no block is selected', async () => {
    element._actions = element._sourceActions;
    sdk.emit({ html: liveHtml, selection: { blockIndex: null } });
    await flush();
    const rendered = JSON.stringify(element.render());
    const illustration = `${window.location.origin}/tools/block-editor/img/no-block-selected.svg`;
    expect(rendered).to.include('No block selected');
    expect(rendered).to.include(`${illustration}#icon`);
    expect(rendered).not.to.include('Place the caret inside a canvas block');
    const response = await fetch(illustration);
    expect(response.ok).to.equal(true);
    const doc = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
    expect(doc.querySelector('parsererror')).to.equal(null);
    expect(doc.documentElement.getAttribute('width')).to.equal('48');
    expect(doc.documentElement.getAttribute('height')).to.equal('48');
    expect(doc.documentElement.getAttribute('viewBox')).to.equal('0 0 48 48');
    expect(doc.documentElement.id).to.equal('icon');
    expect(doc.querySelector('path').getAttribute('fill')).to.equal('currentColor');
    sdk.emit({ html: liveHtml, selection: { blockIndex: 0 } });
    await flush();
    expect(JSON.stringify(element.render())).not.to.include('No block selected');
    expect(JSON.stringify(element.render())).not.to.include(illustration);
  });
  it('uses extension-local icons for sidebar controls and shared component configuration', async () => {
    const codeBase = `${window.location.origin}/tools/block-editor`;
    expect(window.blockEditorTestNxConfig.codeBase).to.equal(codeBase);
    const markup = (value) => {
      if (Array.isArray(value)) return value.map(markup).join('');
      if (value?.strings) return value.strings.map((text, index) => text + markup(value.values[index])).join('');
      return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    };
    const rendered = markup([
      element.render(),
      element._renderListField({
        key: 'items', label: 'Items',
        items: [{ label: 'Item', value: 'Text', key: 'item', target: fieldTarget }],
      }, false),
    ]);
    for (const name of ['switch', 'addcircle', 'delete']) {
      expect(rendered).to.include(`${codeBase}/img/icons/s2-icon-${name}-20-n.svg#icon`);
    }
    for (const icon of ['switch-20', 'addcircle-20', 'delete-20', 'chevronleft-10']) {
      const url = `${codeBase}/img/icons/s2-icon-${icon}-n.svg`;
      const response = await fetch(url);
      expect(response.ok, url).to.equal(true);
      const doc = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
      expect(doc.querySelector('parsererror'), url).to.equal(null);
      expect(doc.querySelector('svg#icon path'), url).not.to.equal(null);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      use.setAttribute('href', `${url}#icon`);
      svg.append(use);
      document.body.append(svg);
      try {
        for (let attempt = 0; attempt < 40 && !svg.getBBox().width; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        expect(svg.getBBox().width, url).to.be.greaterThan(0);
        expect(svg.getBBox().height, url).to.be.greaterThan(0);
      } finally {
        svg.remove();
      }
    }
  });
  it('renders an explicit unsupported-host state', async () => {
    element.remove();
    const original = sdk.capabilities.liveDocument;
    delete sdk.capabilities.liveDocument;
    try {
      document.body.append(element);
      await flush();
      expect(element._hostError).to.include('does not support live document subscriptions');
      expect(JSON.stringify(element.render())).to.include('does not support live document subscriptions');
    } finally { sdk.capabilities.liveDocument = original; }
  });
  it('connects via live subscription and displays live values without getSelection', async () => {
    element.remove();
    document.body.append(element);
    await flush();
    sdk.emit({ html: liveHtml, selection: { blockIndex: 0 } });
    await flush();
    expect(element._hostError).to.equal('');
    expect(element._name).to.equal('cards');
    expect(element._session.snapshot.documentId).to.equal('/org/site/page.html');
    expect(element._actions.describeBlock).to.be.a('function');
    expect(element._itemTable.rows[0].cells[0].fields[0].value).to.equal('Hello');
    expect(JSON.stringify(element.render())).not.to.include('Block values follow the live canvas');
    expect(JSON.stringify(element.render())).not.to.include('Sidebar edits save through');
    expect(JSON.stringify(element.render())).not.to.include('Reload saved document / discard drafts');
    expect(JSON.stringify(element.render())).not.to.include('Reload the canvas');
    sdk.emit({ html: liveHtml.replace('Hello', 'Caret update'), selection: { blockIndex: 0 } });
    expect(element._itemTable.rows[0].cells[0].fields[0].value).to.equal('Caret update');
  });
  it('does not carry sidebar state or pending callbacks to a new iframe document', async () => {
    element.remove();
    document.body.append(element);
    await flush();
    sdk.emit({ html: liveHtml, selection: { blockIndex: 0 } });
    await flush();
    const oldCallback = sdk.lastSubscriber;
    element.remove();
    sdk.context.path = '/next';
    try {
      document.body.append(element);
      await flush();
      sdk.emit({ html: liveHtml.replace('Hello', 'Next page'), selection: { blockIndex: 0 } });
      await flush();
      expect(element._session.snapshot.documentId).to.equal('/org/site/next.html');
      expect(element._itemTable.rows[0].cells[0].fields[0].value).to.equal('Next page');
      oldCallback({ html: liveHtml, selection: { blockIndex: 0 } });
      expect(element._session.snapshot.html).to.include('Next page');
    } finally { sdk.context.path = '/page'; }
  });
  it('commits text and link changes using opaque field targets', async () => {
    const linked = structuredClone(snapshot());
    linked.blocks[0].rows[0].cells[0].fields[0].href = '/old';
    sdk.callback(linked);
    const current = element._fields[0];
    await element._commitText(current, 'Updated');
    await element._commitLink({ ...current, href: '/old' }, '/new');
    expect(calls[0][1].changes[0]).to.deep.equal({ type: 'setText', target: fieldTarget, value: 'Updated' });
    expect(calls[1][1].changes[0]).to.deep.equal({ type: 'setLink', target: fieldTarget, href: '/new' });
    expect(JSON.stringify(element.render())).not.to.include('Saved to DA');
  });
  it('does not render saving text while a document operation is pending', () => {
    element._documentBusy = true;
    expect(JSON.stringify(element.render())).not.to.include('Reading or saving document');
  });
  it('makes identical blur a no-op and read-only fields non-editable', async () => {
    await element._commitText(element._fields[0], 'Hello');
    await element._commitText({ ...element._fields[0], readOnly: true }, 'No');
    expect(calls).to.have.length(0);
  });
  it('queues a second field focused before the first acknowledgement and rebases it', async () => {
    const [first, second] = showTextFields();
    const apply = sdk.actions.applyChanges;
    const started = [];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sdk.actions.applyChanges = async (request) => {
      started.push(request);
      if (started.length === 1) await gate;
      return apply(request);
    };
    try {
      const savingFirst = element._commitText(first, 'First edit');
      await flush();
      expect(element._documentBusy).to.equal(true);
      element._session.draft(second, 'value', 'Second');
      const savingSecond = element._commitText(second, 'Second edit');
      await flush();
      expect(started).to.have.length(1);
      release();
      await Promise.all([savingFirst, savingSecond]);
      expect(started.map((request) => request.revision)).to.deep.equal([1, 2]);
      expect(element._fields.map((entry) => entry.value)).to.deep.equal(['First edit', 'Second edit']);
      expect(element._session.drafts.size).to.equal(0);
      expect(element._fieldError).to.equal('');
      expect(element._documentBusy).to.equal(false);
    } finally {
      release();
      sdk.actions.applyChanges = apply;
    }
  });
  it('keeps newer typing in a saving field and commits it against the acknowledged value', async () => {
    const current = element._fields[0];
    const apply = sdk.actions.applyChanges;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sdk.actions.applyChanges = async (request) => { await gate; return apply(request); };
    try {
      const saving = element._commitText(current, 'First edit');
      await flush();
      element._session.draft(current, 'value', 'More typing');
      release();
      await saving;
      expect(element._session.value(element._fields[0], 'value')).to.equal('More typing');
      await element._commitText(element._fields[0], 'More typing');
      expect(calls.map((call) => call[1].revision)).to.deep.equal([1, 2]);
      expect(element._fields[0].value).to.equal('More typing');
      expect(element._session.drafts.size).to.equal(0);
      expect(element._fieldError).to.equal('');
    } finally {
      release();
      sdk.actions.applyChanges = apply;
    }
  });
  it('queues another blur from the same field without losing its newer value', async () => {
    const current = element._fields[0];
    const apply = sdk.actions.applyChanges;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sdk.actions.applyChanges = async (request) => { await gate; return apply(request); };
    try {
      const first = element._commitText(current, 'First edit');
      await flush();
      const second = element._commitText(current, 'Second edit');
      release();
      await Promise.all([first, second]);
      expect(calls.map((call) => call[1].revision)).to.deep.equal([1, 2]);
      expect(element._fields[0].value).to.equal('Second edit');
      expect(element._session.drafts.size).to.equal(0);
    } finally {
      release();
      sdk.actions.applyChanges = apply;
    }
  });
  it('does not let a no-op blur cancel a newer queued edit', async () => {
    const current = element._fields[0];
    const first = element._commitText(current, 'Hello');
    const second = element._commitText(current, 'Typed');
    await Promise.all([first, second]);
    expect(calls).to.have.length(1);
    expect(element._fields[0].value).to.equal('Typed');
    expect(element._session.drafts.size).to.equal(0);
  });
  it('rejects real same-field changes before sending and keeps the draft', async () => {
    const [current] = showTextFields();
    element._session.draft(current, 'value', 'Typing');
    const [latest] = showTextFields(['Remote title', 'Second'], 2);
    await element._commitText(latest, 'Typing');
    expect(calls).to.have.length(0);
    expect(element._fieldErrorCode).to.equal('STALE_LIVE');
    expect(element._session.value(latest, 'value')).to.equal('Typing');
    element._discardDrafts();
    expect(element._session.value(latest, 'value')).to.equal('Remote title');
  });
  it('discards queued edits without replaying them after the pending write finishes', async () => {
    const [first, second] = showTextFields();
    const apply = sdk.actions.applyChanges;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sdk.actions.applyChanges = async (request) => { await gate; return apply(request); };
    try {
      const saving = element._commitText(first, 'First edit');
      await flush();
      const queued = element._commitText(second, 'Second edit');
      element._discardDrafts();
      release();
      await Promise.all([saving, queued]);
      expect(calls).to.have.length(1);
      expect(element._fields.map((entry) => entry.value)).to.deep.equal(['First edit', 'Second']);
      expect(element._session.drafts.size).to.equal(0);
      expect(element._fieldError).to.equal('');
    } finally {
      release();
      sdk.actions.applyChanges = apply;
    }
  });
  it('keeps a failed save visible and stops already queued writes without losing their drafts', async () => {
    const [first, second] = showTextFields();
    const apply = sdk.actions.applyChanges;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sdk.actions.applyChanges = async (request) => {
      calls.push(['applyChanges', request]);
      await gate;
      throw Object.assign(new Error('Denied'), { code: 'PERMISSION_DENIED' });
    };
    try {
      const saving = element._commitText(first, 'First edit');
      await flush();
      const queued = element._commitText(second, 'Second edit');
      release();
      await Promise.all([saving, queued]);
      expect(calls).to.have.length(1);
      expect(element._fieldErrorCode).to.equal('PERMISSION_DENIED');
      expect(element._session.value(first, 'value')).to.equal('First edit');
      expect(element._session.value(second, 'value')).to.equal('Second edit');
      sdk.actions.applyChanges = apply;
      await element._commitText(element._fields[1], 'Second edit');
      expect(calls).to.have.length(2);
      expect(element._fields[1].value).to.equal('Second edit');
      expect(element._fieldError).to.equal('');
    } finally {
      release();
      sdk.actions.applyChanges = apply;
    }
  });
  it('waits for an existing document operation before committing a queued field', async () => {
    const [first, second] = showTextFields();
    const apply = sdk.actions.applyChanges;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sdk.actions.applyChanges = async (request) => { await gate; return apply(request); };
    try {
      const saving = element._apply(element._session.capture(first.target), {
        type: 'setText', target: first.target, value: 'First edit',
      });
      const queued = element._commitText(second, 'Second edit');
      await flush();
      expect(calls).to.have.length(0);
      release();
      await Promise.all([saving, queued]);
      expect(calls.map((call) => call[1].revision)).to.deep.equal([1, 2]);
      expect(element._fields.map((entry) => entry.value)).to.deep.equal(['First edit', 'Second edit']);
      expect(element._fieldError).to.equal('');
    } finally {
      release();
      sdk.actions.applyChanges = apply;
    }
  });
  for (const transition of ['document change', 'disconnect']) {
    it(`cancels queued writes on ${transition}`, async () => {
      const [first, second] = showTextFields();
      const apply = sdk.actions.applyChanges;
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      sdk.actions.applyChanges = async (request) => {
        calls.push(['applyChanges', request]);
        await gate;
        return { documentId: request.documentId, revision: 2 };
      };
      try {
        const saving = element._commitText(first, 'First edit');
        await flush();
        const queued = element._commitText(second, 'Second edit');
        if (transition === 'document change') sdk.callback({ ...snapshot(2), documentId: 'other' });
        else element.remove();
        release();
        await Promise.all([saving, queued]);
        expect(calls).to.have.length(1);
        expect(element._fieldError).to.equal('');
      } finally {
        release();
        sdk.actions.applyChanges = apply;
      }
    });
  }
  it('does not treat a newer conflicting snapshot as its own successful edit', async () => {
    const [current] = showTextFields();
    const apply = sdk.actions.applyChanges;
    sdk.actions.applyChanges = async () => {
      showTextFields(['Remote title', 'Second'], 3);
      return element._session.snapshot;
    };
    try {
      await element._commitText(current, 'Typing');
      expect(element._fields[0].value).to.equal('Remote title');
      expect(element._session.value(element._fields[0], 'value')).to.equal('Typing');
      expect(element._fieldErrorCode).to.equal('STALE_LIVE');
    } finally { sdk.actions.applyChanges = apply; }
  });
  it('surfaces host-side stale failures after rebasing while preserving drafts', async () => {
    const current = element._fields[0];
    element._session.draft(current, 'value', 'Typing');
    sdk.callback(snapshot(2));
    const original = sdk.actions.applyChanges;
    sdk.actions.applyChanges = async (request) => {
      calls.push(['applyChanges', request]);
      throw Object.assign(new Error('Stale'), { code: 'STALE_REVISION' });
    };
    try {
      await element._commitText(element._fields[0], 'Typing');
      expect(calls[0][1].revision).to.equal(2);
      expect(element._fieldError).to.include('STALE_REVISION');
      expect(element._session.value(element._fields[0], 'value')).to.equal('Typing');
      const rendered = JSON.stringify(element.render());
      expect(rendered).to.include('>Discard changes</button>');
      expect(rendered).not.to.include('Retry loading library');
      element._discardDrafts();
      expect(element._session.drafts.size).to.equal(0);
      expect(element._fieldError).to.equal('');
      expect(element._session.value(element._fields[0], 'value')).to.equal('Hello');
    } finally { sdk.actions.applyChanges = original; }
  });
  it('offers only discard for out-of-sync errors even without a text draft', async () => {
    const applyChanges = sdk.actions.applyChanges;
    element._libraryError = 'Unable to load block library';
    try {
      for (const code of ['STALE_REVISION', 'STALE_LIVE', 'WRONG_DOCUMENT', 'WRONG_SELECTION']) {
        sdk.actions.applyChanges = async () => { throw Object.assign(new Error('Out of sync'), { code }); };
        await element._run('applyChanges', {});
        expect(element._session.drafts.size).to.equal(0);
        const rendered = JSON.stringify(element.render());
        expect(rendered).to.include('>Discard changes</button>');
        expect(rendered).not.to.include('Retry loading library');
        element._discardDrafts();
        expect(element._fieldError).to.equal('');
        expect(element._fieldErrorCode).to.equal('');
      }
    } finally {
      sdk.actions.applyChanges = applyChanges;
    }
  });
  it('keeps the discard action available if the selection disappears', async () => {
    const applyChanges = sdk.actions.applyChanges;
    sdk.actions.applyChanges = async () => {
      sdk.callback({ ...snapshot(), selectedBlock: null });
      throw Object.assign(new Error('Selection changed'), { code: 'WRONG_SELECTION' });
    };
    try {
      await element._run('applyChanges', {});
      const rendered = JSON.stringify(element.render());
      expect(element._hasBlock).to.equal(false);
      expect(rendered).to.include('>Discard changes</button>');
      expect(rendered).not.to.include('Retry loading library');
      element._discardDrafts();
      expect(element._fieldError).to.equal('');
    } finally {
      sdk.actions.applyChanges = applyChanges;
    }
  });
  it('does not treat operation errors as library failures or clear real library failures', async () => {
    const applyChanges = sdk.actions.applyChanges;
    sdk.actions.applyChanges = async () => {
      throw Object.assign(new Error('Denied'), { code: 'PERMISSION_DENIED' });
    };
    try {
      await element._run('applyChanges', {});
      expect(JSON.stringify(element.render())).not.to.include('Retry loading library');
      element._libraryError = 'Unable to load block library';
      await element._run('applyChanges', {});
      const rendered = JSON.stringify(element.render());
      expect(rendered).to.include('Unable to load block library');
      expect(rendered).to.include('Retry loading library');
      expect(element._libraryError).to.equal('Unable to load block library');
    } finally {
      sdk.actions.applyChanges = applyChanges;
    }
  });
  it('enforces minimum one list item and final-index reorder bounds', async () => {
    const list = { ...element._fields[0], type: 'list', items: [field] };
    element._changeList(list, 0, null);
    element._changeList(list, 0, -1);
    expect(calls).to.have.length(0);
    element._changeList(list, null);
    await flush();
    expect(calls[0][1].changes[0]).to.include({ type: 'changeList', from: null, to: null });
  });
  it('expands rows without attempting canvas navigation', () => {
    element._isMulti = true;
    element._scrollToItem(0);
    expect(calls).to.have.length(0);
    expect(element._expandedItems.has(0)).to.equal(true);
  });
  it('appends original template rows and deletes content rows zero-based', async () => {
    element._isMulti = true;
    const table = document.createElement('table');
    table.innerHTML = '<tr><td><p>Original</p></td></tr>';
    element._multiTemplateRow = table.rows[0];
    element._onAddItem();
    await flush();
    element._onDeleteItem(0);
    await flush();
    expect(calls[0][1].changes[0]).to.include({ type: 'appendBlockRow', html: '<tr><td><p>Original</p></td></tr>' });
    expect(calls[1][1].changes[0]).to.include({ type: 'deleteBlockRow', rowIndex: 0 });
  });
  it('moves multi rows to final content indexes for both keyboard and drag actions', async () => {
    sdk.callback({ ...snapshot(), blocks: [{ ...block, rows: [...block.rows, ...block.rows] }] });
    element._isMulti = true;
    element.updateComplete = Promise.resolve();
    const request = element._session.capture(blockTarget);
    await element._moveItem(request, 0, 1);
    element._dragSource = { ...request, index: 0 };
    element._dropIndex = 2;
    element._onItemDrop({ preventDefault() {}, stopPropagation() {} }, 2);
    expect(calls.map(([, payload]) => payload.changes[0])).to.deep.equal([
      { type: 'moveBlockRow', target: blockTarget, from: 0, to: 1 },
      { type: 'moveBlockRow', target: blockTarget, from: 0, to: 1 },
    ]);
  });
  it('opens the host block library for live replacement even when source editing is disabled', async () => {
    const rendered = JSON.stringify(element._renderField({
      type: 'image', value: '/image.png', label: 'Image', readOnly: true,
    }));
    expect(rendered).to.include('Replace image').and.not.to.include('Image editing is unavailable');
    element._disabled = true;
    await element._openBlockLibrary();
    expect(calls).to.deep.equal([['showPanel', 'blocks']]);
    element._documentBusy = true;
    await element._openBlockLibrary();
    expect(calls).to.have.length(1);
  });
  const chooseImage = () => {
    const image = { ...field, type: 'image', value: '/old.png' };
    sdk.callback({ ...snapshot(), blocks: [{ ...block, rows: [{ cells: [{ fields: [image] }] }] }] });
    element._fieldDefinitions = [{ ...element._fieldDefinitions[0], type: 'image' }];
    let clicked = false;
    const input = { value: 'previous', click: () => { clicked = true; } };
    element._chooseImage(element._fields[0], {
      currentTarget: { closest: () => ({ querySelector: () => input }) },
    });
    expect(clicked).to.equal(true);
    expect(input.value).to.equal('');
    return element._imageUploadTarget;
  };
  const imageEvent = (file = new File(['image'], 'image.png', { type: 'image/png' })) => ({
    target: { files: file ? [file] : [], value: 'selected' },
  });
  it('captures the image target before the picker and replaces it with the uploaded URL', async () => {
    const request = chooseImage();
    const event = imageEvent();
    const file = event.target.files[0];
    await element._uploadImage(event);
    expect(event.target.value).to.equal('');
    expect(element._imageUploadTarget).to.equal(null);
    expect(calls[0]).to.deep.equal(['uploadImage', request, file]);
    expect(calls[1]).to.deep.equal(['applyChanges', {
      ...request, changes: [{
        type: 'setImage', target: request.target, src: 'https://content.da.live/org/site/.page/uploaded.png',
      }],
    }]);
    expect(element._documentBusy).to.equal(false);
  });
  const templateOf = (result, text) => {
    if (!result || typeof result !== 'object') return null;
    if (Array.isArray(result)) return result.map((entry) => templateOf(entry, text)).find(Boolean) || null;
    if (result.strings?.join('').includes(text)) return result;
    return templateOf(result.values, text);
  };
  const attributeValues = (template, name) => template.strings
    .flatMap((part, index) => (part.trimEnd().endsWith(`${name}=`) ? [template.values[index]] : []));
  it('offers Replace image for link-images like other images, without a canvas-only hint', async () => {
    const asset = 'https://delivery-p1-e1.adobeaemcloud.com/adobe/assets/urn:aaid:aem:1/as/x.jpeg';
    const image = {
      ...field, type: 'image', value: asset, linkImage: true, readOnly: false, label: 'Image', key: 'image',
    };
    sdk.callback({ ...snapshot(), blocks: [{ ...block, rows: [{ cells: [{ fields: [image] }] }] }] });
    element._fieldDefinitions = [{ ...element._fieldDefinitions[0], type: 'image', label: 'Image' }];
    const [resolved] = element._fields;
    const rendered = element._renderField(resolved);
    expect(JSON.stringify(rendered)).not.to.include('canvas');
    expect(attributeValues(templateOf(rendered, 'Replace image'), '?disabled')).to.deep.equal([false, false]);
    expect(JSON.stringify(rendered)).to.include(asset);
    let clicked = false;
    element._chooseImage(resolved, {
      currentTarget: { closest: () => ({ querySelector: () => ({ click: () => { clicked = true; } }) }) },
    });
    expect(clicked).to.equal(true);
    const request = element._imageUploadTarget;
    const file = new File(['image'], 'image.png', { type: 'image/png' });
    await element._uploadImage({ target: { files: [file], value: 'selected' } });
    expect(calls[0]).to.deep.equal(['uploadImage', request, file]);
    expect(calls[1][1].changes).to.deep.equal([{
      type: 'setImage', target: request.target, src: 'https://content.da.live/org/site/.page/uploaded.png',
    }]);
  });
  const templateTable = '<table><tr><td>cards</td></tr><tr><td><h2>Heading</h2><p>Body</p></td></tr></table>';
  const showOptional = (definitions, fields, { rows, revision } = {}) => {
    const cellFields = fields.map((entry, fieldIndex) => ({ ...field, ...entry, target: { ...fieldTarget, fieldIndex } }));
    element._reloadLibrary = async () => {};
    sdk.callback({
      ...snapshot(revision),
      blocks: [{ ...block, rows: rows || [{ cells: [{ fields: cellFields }] }] }],
    });
    element._templateTable = templateTable;
    element._fieldDefinitions = definitions.map(([label, signature, type = 'text'], fieldIndex) => ({
      key: `0-0-${fieldIndex}`, label, rowIndex: 0, cellIndex: 0, fieldIndex, type, rowCount: 1, cellCount: 1,
      fieldCount: definitions.length, signature, cellSignatures: definitions.map(([, entry]) => entry),
      templateTarget: { ...fieldTarget, fieldIndex },
    }));
    return element._fields;
  };
  const insertion = (fieldIndex, position, extra) => ({
    type: 'insertField',
    target: { ...blockTarget, rowIndex: 0, cellIndex: 0, fieldIndex: 0, position },
    template: templateTable,
    source: { ...fieldTarget, fieldIndex },
    ...extra,
  });
  it('renders absent optional text and link fields as ordinary empty fields', async () => {
    const [heading, body, link] = showOptional(
      [['Heading', 'text:heading'], ['Body', 'text'], ['Link', 'text:link']],
      [{ tagName: 'P', value: 'Body' }],
    );
    expect(heading).to.include({ absent: true, error: '', readOnly: false, value: '' });
    expect(body).to.include({ value: 'Body', error: '' });
    expect(link).to.include({ absent: true, href: '', value: '' });
    const rendered = JSON.stringify(element._renderFields());
    expect(rendered).not.to.include('Not in this item').and.not.to.include('does not match')
      .and.not.to.include('role=\\"alert\\"');
    const headingInput = templateOf(element._renderField(heading), '<input');
    expect(headingInput.values).to.include('');
    expect(attributeValues(headingInput, '?readonly')).to.deep.equal([false]);
    expect(JSON.stringify(element._renderField(heading))).to.include('Heading');
    expect(JSON.stringify(element._renderField(link))).to.include('type=\\"url\\"');
    expect(templateOf(element._renderField(heading), '>Add<')).to.equal(null);
    element._templateTable = null;
    expect(attributeValues(templateOf(element._renderField(heading), '<input'), '?readonly')).to.deep.equal([true]);
    await element._commitText(heading, 'Typed');
    expect(calls).to.have.length(0);
  });
  it('inserts an absent field with the committed value in one live update', async () => {
    const [heading, , link] = showOptional(
      [['Heading', 'text:heading'], ['Body', 'text'], ['Link', 'text:link']],
      [{ tagName: 'P', value: 'Body' }],
    );
    await element._commitText(heading, 'Typed heading');
    expect(calls).to.have.length(1);
    expect(calls[0][1]).to.include({ documentId: 'doc', revision: 1 });
    expect(calls[0][1].changes).to.deep.equal([insertion(0, 'before', { property: 'value', value: 'Typed heading' })]);
    await element._commitLink(link, '/go');
    expect(calls[1][1].changes).to.deep.equal([{
      ...insertion(2, 'after', { property: 'href', value: '/go' }),
      target: { ...blockTarget, rowIndex: 0, cellIndex: 0, fieldIndex: 1, position: 'after' },
    }]);
    expect(element._session.drafts.size).to.equal(0);
    expect(element._fieldError).to.equal('');
  });
  it('treats an empty commit to an absent field as a no-op', async () => {
    const [heading, , link] = showOptional(
      [['Heading', 'text:heading'], ['Body', 'text'], ['Link', 'text:link']],
      [{ tagName: 'P', value: 'Body' }],
    );
    await element._commitText(heading, '');
    await element._commitText(heading, '  ');
    await element._commitLink(link, '');
    expect(calls).to.have.length(0);
    expect(element._fieldError).to.equal('');
  });
  it('keeps a queued absent draft as a conflict when a collaborator fills its slot', async () => {
    const optional = [['Heading', 'text:heading'], ['Body', 'text']];
    const [heading] = showOptional(optional, [{ tagName: 'P', value: 'Body' }]);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    element._documentOperation = gate.then(() => { element._documentOperation = null; });
    element._session.draft(heading, 'value', 'Mine');
    const saving = element._commitText(heading, 'Mine');
    showOptional(optional, [{ tagName: 'H2', value: 'Remote' }, { tagName: 'P', value: 'Body' }], { revision: 2 });
    release();
    await saving;
    await flush();
    expect(calls).to.have.length(0);
    expect(element._fieldErrorCode).to.equal('STALE_LIVE');
    const [present] = element._fields;
    expect(present).to.include({ value: 'Remote' });
    expect(present.absent).to.equal(undefined);
    expect(element._session.value(present, 'value')).to.equal('Mine');
    expect(JSON.stringify(element._renderEditError())).to.include('>Discard changes</button>');
    await element._commitText(present, 'Mine');
    expect(calls).to.have.length(0);
    element._discardDrafts();
    expect(element._session.drafts.size).to.equal(0);
    expect(element._session.value(element._fields[0], 'value')).to.equal('Remote');
  });
  it('writes queued edits of an absent slot normally after its own acknowledged insertion', async () => {
    const [heading, , link] = showOptional(
      [['Heading', 'text:heading'], ['Body', 'text'], ['Link', 'text:link']],
      [{ tagName: 'P', value: 'Body' }],
    );
    element._session.draft(link, 'value', 'Go');
    element._session.draft(link, 'href', '/go');
    await Promise.all([
      element._commitText(heading, 'Title'),
      element._commitText(link, 'Go'),
      element._commitLink(link, '/go'),
    ]);
    await element._fieldWriteQueue;
    await flush();
    expect(calls.map((call) => call[1].changes[0].type)).to.deep.equal(['insertField', 'insertField', 'setLink']);
    expect(calls[1][1].changes[0].target).to.include({ fieldIndex: 1, position: 'after' });
    expect(calls[2][1].changes[0]).to.deep.equal({ type: 'setLink', target: { ...fieldTarget, fieldIndex: 2 }, href: '/go' });
    expect(element._fields.map((entry) => [entry.value, entry.href])).to.deep.equal([
      ['Title', undefined], ['Body', undefined], ['Go', '/go'],
    ]);
    expect(element._fieldError).to.equal('');
    expect(element._session.drafts.size).to.equal(0);
  });
  it('rejects an absent commit whose field no longer resolves in the live cell', async () => {
    const [, , link] = showOptional(
      [['Heading', 'text:heading'], ['Body', 'text'], ['Link', 'text:link']],
      [{ tagName: 'P', value: 'Body' }],
    );
    showOptional(
      [['Heading', 'text:heading'], ['Body', 'text'], ['Link', 'text:link']],
      [{ tagName: 'P', value: 'Go', href: '/go' }, { tagName: 'H2', value: 'Late' }],
    );
    await element._commitText(link, 'Go');
    expect(calls).to.have.length(0);
    expect(element._fieldErrorCode).to.equal('STALE_LIVE');
  });
  it('renders an absent image as an empty slot and inserts the uploaded image', async () => {
    const [, image] = showOptional([['Body', 'text'], ['Image', 'image', 'image']], [{ tagName: 'P', value: 'Body' }]);
    const rendered = element._renderField(image);
    expect(JSON.stringify(rendered)).to.include('Replace image').and.not.to.include('ew-block-field-image');
    expect(attributeValues(templateOf(rendered, 'Replace image'), '?disabled')).to.deep.equal([false, false]);
    const input = { value: 'previous', click() {} };
    element._chooseImage(image, { currentTarget: { closest: () => ({ querySelector: () => input }) } });
    const request = element._imageUploadTarget;
    expect(request.insert).to.deep.equal({
      target: { ...blockTarget, rowIndex: 0, cellIndex: 0, fieldIndex: 0, position: 'after' },
      template: templateTable,
      source: { ...fieldTarget, fieldIndex: 1 },
    });
    await element._uploadImage(imageEvent());
    expect(calls[0][1]).to.equal(request);
    expect(calls[1][1].changes).to.deep.equal([insertion(1, 'after', {
      property: 'src', value: 'https://content.da.live/org/site/.page/uploaded.png',
    })]);
  });
  it('renders an absent list empty and inserts it with its first item', async () => {
    const [, list] = showOptional([['Body', 'text'], ['List', 'list', 'list']], [{ tagName: 'P', value: 'Body' }]);
    expect(list.items).to.deep.equal([]);
    const rendered = element._renderField(list);
    expect(attributeValues(templateOf(rendered, 'ew-block-items-header'), '?disabled')).to.deep.equal([false]);
    element._changeList(list, null);
    await flush();
    expect(calls[0][1].changes).to.deep.equal([insertion(1, 'after', { property: 'value', value: 'New item' })]);
  });
  it('removes an optional field cleared to empty instead of leaving an empty element', async () => {
    const [heading, body] = showOptional(
      [['Heading', 'text:heading'], ['Body', 'text']],
      [{ tagName: 'H2', value: 'Title' }, { tagName: 'P', value: 'Body' }],
    );
    expect([heading.removable, body.removable]).to.deep.equal([true, true]);
    await element._commitText(body, '');
    expect(calls[0][1].changes).to.deep.equal([{ type: 'removeField', target: { ...fieldTarget, fieldIndex: 1 } }]);
    expect(element._session.drafts.size).to.equal(0);
    expect(element._fieldError).to.equal('');
    const [, link] = showOptional(
      [['Heading', 'text:heading'], ['Link', 'text:link']],
      [{ tagName: 'H2', value: 'Title' }, { tagName: 'P', value: '', href: '/go' }],
    );
    await element._commitLink(link, '');
    expect(calls[1][1].changes).to.deep.equal([{ type: 'removeField', target: { ...fieldTarget, fieldIndex: 1 } }]);
    const [, linked] = showOptional(
      [['Heading', 'text:heading'], ['Link', 'text:link']],
      [{ tagName: 'H2', value: 'Title' }, { tagName: 'P', value: 'Go', href: '/go' }],
    );
    await element._commitText(linked, '');
    expect(calls[2][1].changes[0]).to.include({ type: 'setText', value: '' });
  });
  it('keeps clearing exact-count fields whose removal would shift positional matches', async () => {
    const [first] = showOptional(
      [['First', 'text'], ['Second', 'text']],
      [{ tagName: 'P', value: 'One' }, { tagName: 'P', value: 'Two' }],
    );
    expect(first.removable).to.equal(false);
    await element._commitText(first, '');
    expect(calls[0][1].changes).to.deep.equal([{ type: 'setText', target: fieldTarget, value: '' }]);
  });
  it('inserts into the right repeating item and still adds items from template rows', async () => {
    const rowFields = (values) => ({
      cells: [{
        fields: values.map(([tagName, value], fieldIndex) => ({
          ...field, tagName, value, target: { ...fieldTarget, fieldIndex },
        })),
      }],
    });
    showOptional([['Heading', 'text:heading'], ['Body', 'text']], [], {
      rows: [rowFields([['H2', 'Title'], ['P', 'Body']]), rowFields([['P', 'Only body']])],
    });
    element._isMulti = true;
    element._fieldDefinitions = element._fieldDefinitions.map((definition) => ({ ...definition, multi: true }));
    const heading = element._fields.find((entry) => entry.itemIndex === 1 && entry.label === 'Heading');
    expect(heading).to.include({ absent: true, value: '' });
    await element._commitText(heading, 'Second title');
    expect(calls[0][1].changes[0].target).to.deep.equal({
      ...blockTarget, rowIndex: 1, cellIndex: 0, fieldIndex: 0, position: 'before',
    });
    const table = document.createElement('table');
    table.innerHTML = '<tr><td><h2>Heading</h2><p>Body</p></td></tr>';
    element._multiTemplateRow = table.rows[0];
    element._onAddItem();
    await flush();
    expect(calls[1][1].changes[0]).to.include({ type: 'appendBlockRow', html: '<tr><td><h2>Heading</h2><p>Body</p></td></tr>' });
  });
  const noteText = "Uploads a copy. It won't be delivered from AEM Assets.";
  it('notes under Replace image that a link-image is replaced by an uploaded copy', () => {
    const rendered = element._renderField({
      type: 'image', value: 'https://delivery-p1-e1.adobeaemcloud.com/x.jpeg', linkImage: true, label: 'Image', key: 'image',
    });
    const button = templateOf(rendered, 'Replace image');
    const [describedBy] = attributeValues(button, 'aria-describedby');
    expect(describedBy).to.equal('ew-block-field-image-note');
    const note = templateOf(rendered, 'ew-block-field-note');
    expect(note.strings.join('')).to.include(noteText);
    expect(attributeValues(note, 'id')).to.deep.equal([describedBy]);
  });
  it('does not show the AEM Assets note for regular images', () => {
    const rendered = element._renderField({
      type: 'image', value: '/image.png', label: 'Image', key: 'image',
    });
    expect(JSON.stringify(rendered)).not.to.include('ew-block-field-note').and.not.to.include('AEM Assets');
    expect(attributeValues(templateOf(rendered, 'Replace image'), 'aria-describedby')).to.deep.equal([nothing]);
  });
  it('does nothing on picker cancellation or read-only image fields', async () => {
    chooseImage();
    await element._uploadImage(imageEvent(null));
    expect(calls).to.have.length(0);
    element._chooseImage({ ...element._fields[0], readOnly: true }, {});
    expect(element._imageUploadTarget).to.equal(null);
  });
  it('refuses an upload when the selection changed while the picker was open', async () => {
    chooseImage();
    sdk.callback({ ...snapshot(), selectedBlock: null });
    await element._uploadImage(imageEvent());
    expect(calls).to.have.length(0);
    expect(element._fieldError).to.include('selected image changed');
  });
  it('disables editing during upload and does not replace a selection changed during upload', async () => {
    chooseImage();
    const originalUpload = sdk.actions.uploadImage;
    let release;
    sdk.actions.uploadImage = () => new Promise((resolve) => { release = resolve; });
    try {
      const pending = element._uploadImage(imageEvent());
      expect(element._documentBusy).to.equal(true);
      expect(element._captureField(element._fields[0])).to.equal(null);
      sdk.callback(snapshot(2));
      release({ src: 'https://content.da.live/uploaded.png' });
      await pending;
      expect(calls).to.have.length(0);
      expect(element._fieldError).to.include('changed during upload');
      expect(element._documentBusy).to.equal(false);
    } finally { sdk.actions.uploadImage = originalUpload; }
  });
  it('shows upload errors and releases busy state without sending HTML', async () => {
    chooseImage();
    const originalUpload = sdk.actions.uploadImage;
    sdk.actions.uploadImage = async () => { throw Object.assign(new Error('Upload denied'), { code: 'UPLOAD_FAILED' }); };
    try {
      await element._uploadImage(imageEvent());
      expect(element._fieldError).to.equal('UPLOAD_FAILED: Upload denied');
      expect(element._documentBusy).to.equal(false);
      expect(calls).to.have.length(0);
    } finally { sdk.actions.uploadImage = originalUpload; }
  });
  it('ignores an upload completed after disconnect and leaves a reconnected sidebar usable', async () => {
    chooseImage();
    const originalUpload = sdk.actions.uploadImage;
    let release;
    sdk.actions.uploadImage = () => new Promise((resolve) => { release = resolve; });
    try {
      const pending = element._uploadImage(imageEvent());
      element.remove();
      document.body.append(element);
      await flush();
      release({ src: 'https://content.da.live/uploaded.png' });
      await pending;
      expect(calls).to.have.length(0);
      expect(element._documentBusy).to.equal(false);
      expect(element._imageUploadTarget).to.equal(null);
    } finally { sdk.actions.uploadImage = originalUpload; }
  });
  it('generates the complete library schema prompt through the chat SDK', () => {
    element._generateFieldsContext = {
      org: 'org', site: 'site', name: 'Cards', variant: '', multi: true,
      librarySources: ['https://library.example/index.json'], templateRowCount: 3,
      validationError: 'Invalid labels',
    };
    element._onGenerateFields();
    expect(calls[0][0]).to.equal('setPrompt');
    expect(calls[0][1]).to.include('exactly two rows').and.include('Invalid labels').and.include('IGNORE');
    expect(calls[0][2]).to.deep.equal({ autoSend: true });
  });
  it('shows a meaningful waiting state until live HTML arrives', async () => {
    element.remove();
    document.body.append(element);
    await flush();
    expect(JSON.stringify(element.render())).to.include('Waiting for a live canvas document');
  });
  it('keeps valid templates usable, logs failures only to console, and retries without changing the document', async () => {
    let recovered = false;
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args);
    const originalFetch = window.fetch;
    window.fetch = async (url) => {
      if (url.endsWith('.json')) {
        return new Response(JSON.stringify({
          data: ['cards', 'embed', 'broken'].map((name) => ({
            name, path: `${window.location.origin}/fixture/${name}.html`,
          })),
          editor: { data: [{ block: 'cards', property: 'multi' }] },
          options: { data: [{ blocks: 'cards', key: 'Color', values: 'Red=red' }] },
        }));
      }
      if (!recovered && url.endsWith('/embed.html')) return new Response('', { status: 404 });
      if (!recovered && url.endsWith('/broken.html')) throw new Error('Network unavailable');
      const name = url.endsWith('/cards.html') ? 'cards' : 'embed';
      return new Response(`<main><div><h2>${name} (Default)</h2>
          <div class="${name}"><div><div><p>Original</p></div></div></div>
          <h2>${name} (Left)</h2>
          <div class="${name} left"><div><div><p>Original</p></div></div></div>
        </div></main>`);
    };
    const actions = {
      ...sdk.actions,
      describeBlock: async ({ html }) => {
        const header = new DOMParser().parseFromString(html, 'text/html').querySelector('td').textContent;
        return { name: header.split(' (')[0], variant: header.includes('(left)') ? 'left' : '', rows: [] };
      },
    };
    library.configureLibrary(actions);
    library.resetBlockLibraryCache();
    element._hashState = { org: 'org', site: 'site' };
    element._actions = actions;
    try {
      const loaded = await library.loadBlockLibrary('org', 'site');
      expect(loaded.blocks.map((entry) => entry.name)).to.deep.equal(['cards']);
      expect(loaded.warnings.map((warning) => warning.name)).to.deep.equal(['embed', 'broken']);
      expect(loaded.warnings[0].message).to.include('404');
      expect(loaded.warnings[1].message).to.equal('Network unavailable');
      expect(warnings).to.have.length(1);
      expect(warnings[0][1]).to.deep.equal(loaded.warnings);
      await element._reloadLibrary();
      expect(element._fieldError).to.equal('');
      expect(element._variantOptions).to.deep.equal([{ value: 'left', label: 'Left' }]);
      expect(element._multiTemplateRow.textContent).to.equal('Original');
      const rendered = JSON.stringify(element.render());
      expect(rendered).not.to.include('Some block templates could not be loaded');
      expect(rendered).not.to.include('404');
      expect(rendered).not.to.include('Retry loading library');
      expect(warnings).to.have.length(1);
      expect(element._generateFieldsContext.blockPath).to.include('/cards.html');
      expect(await library.loadBlockOptions('org', 'site')).to.have.length(1);

      element._name = 'embed';
      element._itemTable = { ...block, name: 'embed' };
      await element._reloadLibrary();
      expect(element._libraryError).to.include('template for embed is unavailable');
      expect(element._fieldError).to.equal('');
      expect(element._generateFieldsContext).to.equal(null);
      expect(JSON.stringify(element.render())).to.include('Retry loading library');
      recovered = true;
      await element._onRefreshLibrary();
      expect((await library.loadBlockLibrary('org', 'site')).warnings).to.deep.equal([]);
      expect(warnings).to.have.length(1);
      expect(element._fieldError).to.equal('');
      expect(element._libraryError).to.equal('');
      expect(element._generateFieldsContext.blockPath).to.include('/embed.html');
      expect(calls.some(([action]) => action === 'applyChanges')).to.equal(false);
    } finally {
      console.warn = originalWarn;
      window.fetch = originalFetch;
      library.configureLibrary(sdk.actions);
      library.resetBlockLibraryCache();
    }
  });
  describe('template selection and reload', () => {
    const picture = '<picture><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></picture>';
    const video = '<p><a href="https://example.com/v.mp4">Video</a></p>';
    const rowHtml = (media, title = 'Page title') => `<tr><td><p>${title}</p>${media}</td></tr>`;
    const metadata = (label, title = true) => `<div class="library-metadata"><div><div>fields</div><div><table>
      <tr><td>Fields</td></tr><tr><td>${title ? '<p>Title</p>' : ''}<p>${label}</p></td></tr>
    </table></div></div></div>`;
    let describeBlock;
    let originalFetch;
    let revision;
    let fetchError;
    let multi;
    const select = (items, index = 0) => {
      const blocks = items.map((rows, blockIndex) => describeBlock({
        html: `<table><tr><td>content</td></tr>${rows}</table>`, index: blockIndex,
      }));
      revision += 1;
      sdk.callback({ ...snapshot(revision), blocks, selectedBlock: blocks[index].target });
      return blocks;
    };
    const labels = () => element._fields.filter((entry) => !entry.error).map((entry) => entry.label);
    const expectLabels = async (expected) => {
      for (let attempt = 0; attempt < 20 && JSON.stringify(labels()) !== JSON.stringify(expected); attempt += 1) await flush();
      expect(labels()).to.deep.equal(expected);
    };
    const loadImage = async () => {
      select([rowHtml(picture)]);
      await element._reloadLibrary();
      expect(labels()).to.deep.equal(['Title', 'Image']);
    };

    beforeEach(async () => {
      ({ describeBlock } = await import('../../../tools/block-editor/document.js'));
      revision = 1;
      fetchError = false;
      multi = true;
      originalFetch = window.fetch;
      window.fetch = async (url) => {
        if (fetchError) throw new Error('Library unavailable');
        return url.endsWith('.json')
          ? Response.json({
            data: [{ name: 'content', path: `${window.location.origin}/fixture/content.html` }],
            editor: { data: multi ? [{ block: 'content', property: 'multi' }] : [] },
          })
          : new Response(`<main><div>
              <div class="content"><div><div><p>Title</p>${video}</div></div></div>${metadata('Video')}
              <div class="content"><div><div><p>Title</p>${picture}</div></div></div>${metadata('Image')}
              <div class="content alt"><div><div><p>Title</p>${video}</div></div></div>${metadata('Video')}
            </div></main>`);
      };
      const actions = { ...sdk.actions, describeBlock: async (args) => describeBlock(args) };
      library.configureLibrary(actions);
      library.resetBlockLibraryCache();
      element._hashState = { org: 'org', site: 'site' };
      element._actions = actions;
    });
    afterEach(() => {
      window.fetch = originalFetch;
      library.configureLibrary(sdk.actions);
      library.resetBlockLibraryCache();
    });

    [false, true].forEach((isMulti) => it(`re-picks templates when selecting another ${isMulti ? 'multi' : 'ordinary'} block`, async () => {
      multi = isMulti;
      await loadImage();
      const blocks = select([rowHtml(picture), rowHtml(video)], 1);
      expect(element._fieldDefinitions).to.have.length(2);
      if (multi) {
        expect(element._multiTemplateRow === null).to.equal(true);
        element._onAddItem();
        expect(calls).to.have.length(0);
      }
      await expectLabels(['Title', 'Video']);
      if (multi) {
        element._onAddItem();
        const appended = calls.find(([action]) => action === 'applyChanges')[1].changes[0];
        expect(appended.type).to.equal('appendBlockRow');
        expect(appended.target).to.deep.equal(blocks[1].target);
        expect(appended.html).to.include('v.mp4').and.not.to.include('<picture>');
      }
    }));

    it('does not offer field generation for a valid empty fields table', async () => {
      multi = false;
      window.fetch = async (url) => (url.endsWith('.json')
        ? Response.json({ data: [{ name: 'content', path: `${window.location.origin}/fixture/content.html` }] })
        : new Response(`<main><div><div class="content"></div>
          <div class="library-metadata"><div><div>fields</div><div><table><tr><td>Fields</td></tr></table></div></div></div>
        </div></main>`));
      select(['']);
      await element._reloadLibrary();
      expect(element._fieldDefinitions).to.deep.equal([]);
      expect(element._libraryError).to.equal('');
      expect(element._generateFieldsContext).to.equal(null);
      expect(JSON.stringify(element.render())).not.to.include('Generate fields');
    });
    it('does not use incompatible IGNORE-only templates for fields or insertion', async () => {
      window.fetch = async (url) => {
        if (url.endsWith('.json')) {
          return Response.json({
            data: ['example', 'hidden', 'image'].map((name) => ({
              name: 'content', path: `${window.location.origin}/fixture/${name}.html`,
            })),
            editor: { data: multi ? [{ block: 'content', property: 'multi' }] : [] },
          });
        }
        const hidden = url.endsWith('/hidden.html');
        return new Response(`<main><div>
          <div class="content"><div><div>${hidden ? '<p>Hidden text</p>' : picture}</div></div></div>
          ${url.endsWith('/example.html') ? '' : metadata(hidden ? 'IGNORE' : 'Image', false)}
        </div></main>`);
      };
      select([`<tr><td>${picture}</td></tr>`]);
      await element._reloadLibrary();
      expect(labels()).to.deep.equal(['Image']);
      element._onAddItem();
      const appended = calls.find(([action]) => action === 'applyChanges')[1].changes[0];
      expect(appended.html).to.include('<picture>').and.not.to.include('Hidden text');
    });

    it('re-picks templates when a field changes kind in the same selection', async () => {
      window.fetch = async (url) => (url.endsWith('.json')
        ? Response.json({
          data: [{ name: 'content', path: `${window.location.origin}/fixture/content.html` }],
          editor: { data: [{ block: 'content', property: 'multi' }] },
        })
        : new Response(`<main><div>
            <div class="content"><div><div><p>Title</p><p><a href="/template-link">Link</a></p></div></div></div>${metadata('Link')}
            <div class="content"><div><div><p>Title</p><p>Plain template</p></div></div></div>${metadata('Text')}
          </div></main>`));
      select([rowHtml('<p>Plain</p>')]);
      await element._reloadLibrary();
      expect(labels()).to.deep.equal(['Title', 'Text']);
      const loadId = element._fieldLoadId;
      select([rowHtml('<p>Edited plain</p>', 'Edited title')]);
      await flush();
      expect(element._fieldLoadId).to.equal(loadId);
      select([rowHtml('<p><a href="/live">Edited plain</a></p>', 'Edited title')]);
      await expectLabels(['Title', 'Link']);
      element._onAddItem();
      const appended = calls.find(([action]) => action === 'applyChanges')[1].changes[0];
      expect(appended.type).to.equal('appendBlockRow');
      expect(appended.html).to.include('/template-link').and.not.to.include('Plain template');
    });

    it('re-picks after same-index content replacement', async () => {
      multi = false;
      await loadImage();
      select([rowHtml(video)]);
      await expectLabels(['Title', 'Video']);
    });

    it('keeps template loading and drafts stable for content-only edits', async () => {
      await loadImage();
      const loadId = element._fieldLoadId;
      const title = element._fields[0];
      element._session.draft(title, 'value', 'Unsaved title');
      select([rowHtml(picture, 'Remote title')]);
      await flush();
      expect(element._fieldLoadId).to.equal(loadId);
      expect(element._session.value(element._fields[0], 'value')).to.equal('Unsaved title');
      expect(labels()).to.deep.equal(['Title', 'Image']);
    });

    it('rejects late template results after same-index structure changes', async () => {
      await loadImage();
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      element._actions = {
        ...element._actions,
        describeBlock: async (args) => { await gate; return describeBlock(args); },
      };
      const reload = element._reloadLibrary.bind(element);
      const loads = [];
      element._reloadLibrary = (options) => {
        const loading = reload(options);
        loads.push(loading);
        return loading;
      };
      try {
        select([rowHtml(video)]);
        await flush();
        element._actions = { ...element._actions, describeBlock: async (args) => describeBlock(args) };
        select([rowHtml(picture)]);
        expect(loads).to.have.length(2);
        expect(element._multiTemplateRow === null).to.equal(true);
        await loads[1];
        expect(labels()).to.deep.equal(['Title', 'Image']);
        const currentRow = element._multiTemplateRow.outerHTML;
        expect(currentRow).to.include('<picture>');
        release();
        await loads[0];
        expect(labels()).to.deep.equal(['Title', 'Image']);
        expect(element._multiTemplateRow.outerHTML).to.equal(currentRow);
      } finally {
        release();
        await Promise.all(loads);
        element._reloadLibrary = reload;
      }
    });

    it('does not restore an error from a superseded library reload', async () => {
      await loadImage();
      const originalLoadVariants = element._loadVariants;
      let reject;
      element._loadVariants = () => new Promise((resolve, rejectLoad) => { reject = rejectLoad; });
      const loading = element._reloadLibrary();
      element._loadVariants = originalLoadVariants;
      try {
        await flush();
        select([rowHtml(picture), rowHtml(video)], 1);
        await expectLabels(['Title', 'Video']);
        reject(new Error('Superseded request'));
        await loading;
        expect(element._libraryError).to.equal('');
      } finally {
        reject(new Error('Superseded request'));
        await loading;
        element._loadVariants = originalLoadVariants;
      }
    });

    it('clears a recovered library error after same-name selection', async () => {
      fetchError = true;
      select([rowHtml(picture)]);
      await element._reloadLibrary();
      expect(element._libraryError).to.include('Library unavailable');
      fetchError = false;
      select([rowHtml(picture), rowHtml(video)], 1);
      await expectLabels(['Title', 'Video']);
      expect(element._libraryError).to.equal('');
      expect(element._variantOptions).to.deep.equal([{ value: 'alt', label: 'alt' }]);
    });
  });
  it('reports complete template failure and retries failed library loads', async () => {
    let fetches = 0;
    const originalFetch = window.fetch;
    window.fetch = async (url) => {
      fetches += 1;
      return url.endsWith('.json')
        ? new Response(JSON.stringify({ data: [{ name: 'Cards', path: `${window.location.origin}/fixture/cards.html` }] }))
        : new Response('', { status: 404 });
    };
    library.configureLibrary(sdk.actions);
    library.resetBlockLibraryCache();
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        let failure;
        try {
          await library.loadBlockLibrary('org', 'site');
        } catch (error) {
          failure = error;
        }
        expect(failure).to.be.instanceOf(Error);
        expect(failure.message).to.include('No block templates could be loaded');
        expect(failure.message).to.include('404');
      }
      expect(fetches).to.equal(4);
    } finally {
      window.fetch = originalFetch;
      library.configureLibrary(sdk.actions);
      library.resetBlockLibraryCache();
    }
  });
  it('loads explicit local library indexes through native fetch and resets all sheet caches', async () => {
      let fetches = 0;
      const originalFetch = window.fetch;
      window.fetch = async (url) => {
        fetches += 1;
        return new Response(url.endsWith('.json') ? JSON.stringify({
          data: { data: [{ name: 'Cards', path: `${window.location.origin}/fixture/cards.html` }] },
          ':names': ['data', 'editor', 'options'],
          editor: { data: [{ block: 'cards', property: 'multi' }] },
          options: { data: [{ blocks: 'cards', key: 'Color', values: 'Red=red' }] },
        }) : '<main><div><div class="cards"><div><div><p>Original</p></div></div></div></div></main>');
      };
      library.configureLibrary(sdk.actions);
      library.resetBlockLibraryCache();
      try {
        const loaded = await library.loadBlockLibrary('org', 'site');
        expect(loaded.ext.sources[0]).to.equal(`${window.location.origin}/fixture/library.json`);
        expect(loaded.blocks).to.have.length(1);
        expect(await library.isMultiBlock('org', 'site', 'cards')).to.equal(true);
        expect(await library.loadBlockOptions('org', 'site')).to.have.length(1);
        expect(fetches).to.equal(2);
        library.resetBlockOptionsCache();
        await library.loadBlockLibrary('org', 'site');
        expect(fetches).to.equal(4);
      } catch (error) {
        console.error(error.stack);
        throw error;
      } finally {
        window.fetch = originalFetch;
        library.configureLibrary(sdk.actions);
        library.resetBlockLibraryCache();
      }
  });

  describe('link fields', () => {
    const site = 'https://main--aemeds-toyota-racing--toyota-motor-north-america.aem.page';
    const path = '/racing/fragments/vehicles/camry-xse';
    const escape = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const renderTemplate = (template) => {
      const bindings = [];
      const build = (value) => {
        if (value === nothing || value === null || value === undefined || value === false) return '';
        if (Array.isArray(value)) return value.map(build).join('');
        if (!value.strings) return escape(value);
        return value.strings.reduce((out, part, index) => {
          let next = out + part;
          if (index >= value.values.length) return next;
          const binding = next.lastIndexOf('<') > next.lastIndexOf('>') && next.match(/([.?@])([\w-]+)=$/);
          if (binding) {
            bindings.push({ kind: binding[1], name: binding[2], value: value.values[index] });
            return `${next.slice(0, -binding[0].length)}data-binding-${bindings.length - 1}`;
          }
          const bare = next.lastIndexOf('<') > next.lastIndexOf('>') && next.endsWith('=');
          next += bare ? `"${escape(value.values[index] === nothing ? '' : value.values[index])}"` : build(value.values[index]);
          return next;
        }, '');
      };
      const container = document.createElement('div');
      container.innerHTML = build(template);
      bindings.forEach(({ kind, name, value }, index) => {
        const node = container.querySelector(`[data-binding-${index}]`);
        if (kind === '.') node[name] = value;
        else if (kind === '?') node.toggleAttribute(name, !!value);
        else if (typeof value === 'function') node.addEventListener(name, value);
      });
      return container;
    };
    const showLink = (value, href = path) => {
      const next = structuredClone(snapshot());
      next.blocks[0].rows[0].cells[0].fields = [{ ...field, value, href }];
      sdk.callback(next);
      element._fieldDefinitions = [{
        key: 'vehicle', label: 'Vehicle fragment', rowIndex: 0, cellIndex: 0, fieldIndex: 0,
        type: 'text', rowCount: 1, cellCount: 1, fieldCount: 1,
      }];
      return renderTemplate(element._renderField(element._fields[0]));
    };
    const inputs = (container) => {
      const [url, text] = ['URL', 'Display text'].map((label) => {
        const node = [...container.querySelectorAll('label')].find((entry) => entry.textContent.trim() === label);
        return container.querySelector(`#${CSS.escape(node.htmlFor)}`);
      });
      return { url, text };
    };
    const rerender = () => inputs(renderTemplate(element._renderField(element._fields[0])));
    const type = async (input, value) => {
      input.dispatchEvent(new Event('focus'));
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('blur'));
      await element._fieldWriteQueue;
    };

    it('groups URL then Display text under the field label like the Edit link dialog', () => {
      const container = showLink('Camry XSE');
      const group = container.querySelector('[role="group"]');
      expect(group.querySelector(`#${CSS.escape(group.getAttribute('aria-labelledby'))}`).textContent.trim())
        .to.equal('Vehicle fragment');
      expect([...group.querySelectorAll('label')].map((label) => label.textContent.trim()))
        .to.deep.equal(['URL', 'Display text']);
      const { url, text } = inputs(container);
      expect(url.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).to.not.equal(0);
      expect(url.placeholder).to.equal('https://…');
      expect(text.placeholder).to.equal('Link text');
      expect(text.value).to.equal('Camry XSE');
      expect(url.value).to.equal(path);
    });
    it('shows the link text and href exactly as delivered when the text is the URL', () => {
      const absolute = inputs(showLink(`${site}${path}`));
      expect(absolute.text.value).to.equal(`${site}${path}`);
      expect(absolute.url.value).to.equal(path);
      const relative = inputs(showLink(path));
      expect(relative.text.value).to.equal(path);
      expect(relative.url.value).to.equal(path);
    });
    it('changes only the text when the display text is edited', async () => {
      await type(inputs(showLink(`${site}${path}`)).text, 'Camry XSE');
      expect(calls).to.have.length(1);
      expect(calls[0][1].changes).to.deep.equal([{ type: 'setText', target: fieldTarget, value: 'Camry XSE' }]);
      const { url, text } = rerender();
      expect(text.value).to.equal('Camry XSE');
      expect(url.value).to.equal(path);
    });
    it('changes only the href when the URL is edited, even when the text is the URL', async () => {
      await type(inputs(showLink(`${site}${path}`)).url, '/racing/gr86');
      expect(calls).to.have.length(1);
      expect(calls[0][1].changes).to.deep.equal([{ type: 'setLink', target: fieldTarget, href: '/racing/gr86' }]);
      expect(element._fieldError).to.equal('');
      expect(element._session.drafts.size).to.equal(0);
      const { url, text } = rerender();
      expect(text.value).to.equal(`${site}${path}`);
      expect(url.value).to.equal('/racing/gr86');
    });
    it('sets cleared display text to the URL like the Edit link dialog', async () => {
      await type(inputs(showLink('Camry XSE')).text, '');
      expect(calls[0][1].changes).to.deep.equal([{ type: 'setText', target: fieldTarget, value: path }]);
      expect(rerender().text.value).to.equal(path);
      await type(rerender().text, '   ');
      expect(calls).to.have.length(1);
      expect(element._session.drafts.size).to.equal(0);
    });
    it('sets cleared display text to the URL just typed, not the saved one', async () => {
      const { url, text } = inputs(showLink('Camry XSE'));
      url.dispatchEvent(new Event('focus'));
      url.value = '/racing/gr86';
      url.dispatchEvent(new Event('input'));
      url.dispatchEvent(new Event('blur'));
      await type(text, '');
      expect(calls.map(([, request]) => request.changes[0])).to.deep.equal([
        { type: 'setLink', target: fieldTarget, href: '/racing/gr86' },
        { type: 'setText', target: fieldTarget, value: '/racing/gr86' },
      ]);
    });
    it('keeps the display text empty while the author is typing', () => {
      const { text } = inputs(showLink('Camry XSE'));
      text.dispatchEvent(new Event('focus'));
      text.value = '';
      text.dispatchEvent(new Event('input'));
      expect(rerender().text.value).to.equal('');
      expect(calls).to.have.length(0);
    });
    it('renders list items with links as URL and Display text inputs', async () => {
      const item = {
        ...field, key: 'item', label: 'Item 1', value: `${site}${path}`, href: path,
        target: { ...fieldTarget, itemIndex: 0 },
      };
      const list = { ...element._fields[0], type: 'list', label: 'Vehicles', items: [item] };
      element._fields[0].type = 'list';
      const container = renderTemplate(element._renderListField(list, false));
      const { url, text } = inputs(container);
      expect(text.value).to.equal(`${site}${path}`);
      expect(text.placeholder).to.equal('Link text');
      expect(url.value).to.equal(path);
    });
    it('names repeating items by joining their texts with bare URLs shown by their last path segment', () => {
      const list = { ...field, type: 'list', items: [{ ...field, value: `${site}/racing/gr86/`, href: '/racing/gr86/' }, { ...field, value: 'Two' }] };
      element._itemTable = { rows: [
        { cells: [{ fields: [{ ...field, value: '' }, { ...field, value: `${site}${path}`, href: path }] }] },
        { cells: [{ fields: [{ ...field, value: 'Title' }, { ...field, value: 'Description' }] }, { fields: [list] }] },
        { cells: [{ fields: [{ ...field, value: 'Camry XSE', href: path }, { ...field, value: `${site}/`, href: '/' }] }] },
      ] };
      const texts = (index) => [...renderTemplate(element._renderItemPreview(index)).querySelectorAll('.ew-block-item-text')]
        .map((node) => node.textContent);
      expect(texts(0)).to.deep.equal(['camry-xse']);
      expect(texts(1)).to.deep.equal(['Title', 'Description', 'gr86', 'Two']);
      expect(texts(2)).to.deep.equal(['Camry XSE', site.slice(0, 30)]);
    });
    describe('optional link fields', () => {
      const optionalLink = (fields) => showOptional([['Heading', 'text:heading'], ['Link', 'text:link']], fields)[1];
      const absentLink = () => optionalLink([{ tagName: 'H2', value: 'Title' }]);
      const linkInputs = (link) => inputs(renderTemplate(element._renderField(link)));

      it('renders an absent link as empty URL and Display text inputs in the link group', () => {
        const link = absentLink();
        expect(link).to.include({ absent: true, value: '', href: '' });
        const container = renderTemplate(element._renderField(link));
        const group = container.querySelector('[role="group"]');
        expect(group.querySelector(`#${CSS.escape(group.getAttribute('aria-labelledby'))}`).textContent.trim())
          .to.equal('Link');
        const { text, url } = inputs(container);
        expect([url.value, text.value]).to.deep.equal(['', '']);
        expect([url.placeholder, text.placeholder]).to.deep.equal(['https://…', 'Link text']);
        expect([text.readOnly, url.readOnly]).to.deep.equal([false, false]);
      });
      it('inserts an absent link by URL only with the URL as its text', async () => {
        await type(linkInputs(absentLink()).url, '/shop');
        expect(calls).to.have.length(1);
        expect(calls[0][1].changes).to.deep.equal([insertion(1, 'after', { property: 'href', value: '/shop' })]);
        const inserted = optionalLink([{ tagName: 'H2', value: 'Title' }, { tagName: 'P', value: '/shop', href: '/shop' }]);
        expect(inserted.absent).to.equal(undefined);
        const { text, url } = linkInputs(inserted);
        expect([url.value, text.value]).to.deep.equal(['/shop', '/shop']);
      });
      it('inserts an absent link by text only', async () => {
        await type(linkInputs(absentLink()).text, 'Shop now');
        expect(calls).to.have.length(1);
        expect(calls[0][1].changes).to.deep.equal([insertion(1, 'after', { property: 'value', value: 'Shop now' })]);
      });
      it('leaves an absent link absent when both inputs stay empty', async () => {
        const { text, url } = linkInputs(absentLink());
        await type(text, '');
        await type(url, '');
        expect(calls).to.have.length(0);
        expect(element._fieldError).to.equal('');
      });
      it('removes an optional link only when both its text and URL are empty', async () => {
        await type(linkInputs(optionalLink([{ tagName: 'H2', value: 'Title' }, { tagName: 'P', value: 'Go', href: '/go' }])).text, '');
        expect(calls[0][1].changes).to.deep.equal([{ type: 'setText', target: { ...fieldTarget, fieldIndex: 1 }, value: '/go' }]);
        await type(linkInputs(optionalLink([{ tagName: 'H2', value: 'Title' }, { tagName: 'P', value: 'Go', href: '/go' }])).url, '');
        expect(calls[1][1].changes).to.deep.equal([{ type: 'setLink', target: { ...fieldTarget, fieldIndex: 1 }, href: '' }]);
        await type(linkInputs(optionalLink([{ tagName: 'H2', value: 'Title' }, { tagName: 'P', value: `${site}${path}`, href: path }])).url, '');
        expect(calls[2][1].changes).to.deep.equal([{ type: 'setLink', target: { ...fieldTarget, fieldIndex: 1 }, href: '' }]);
        await type(linkInputs(optionalLink([{ tagName: 'H2', value: 'Title' }, { tagName: 'P', value: 'Go', href: '' }])).text, '');
        expect(calls[3][1].changes).to.deep.equal([{ type: 'removeField', target: { ...fieldTarget, fieldIndex: 1 } }]);
        expect(element._fieldError).to.equal('');
      });
    });
  });
});
