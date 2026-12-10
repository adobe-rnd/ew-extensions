import { expect } from '@esm-bundle/chai';
import { createDocumentActions, describeBlock, MAX_IMAGE_BYTES } from '../../../tools/block-editor/document.js';
import { EditorSession, buildBlockFieldDefinitions, resolveBlockFields } from '../../../tools/block-editor/fields.js';
import { configureLibrary, loadBlockLibrary, resetBlockLibraryCache } from '../../../tools/block-editor/library.js';
import { config as libraryConfig } from '../../../tools/block-editor/config.js';

describe('block editor live HTML replacement adapter', () => {
  const original = `<main><div><p>Keep outside content</p><div class="cards compact">
    <div><div><h3>Unique title</h3><p><a href="/old">Link label</a></p><ul><li>One</li><li>Two</li></ul><picture><img src="/media.png"></picture></div></div>
    <div><div><h3>Second title</h3></div></div></div>
    <div class="metadata"><div><div>Key</div><div>Value</div></div></div></div></main>`;
  let live;
  let sdk;
  let actions;
  let snapshots;
  let calls;
  let resultError;

  beforeEach(() => {
    live = original;
    snapshots = [];
    calls = [];
    resultError = null;
    sdk = {
      project: { org: 'org', repo: 'site', path: '/page' },
      capabilities: { sendHTMLReplace: 1 },
      actions: {
        daFetch: async (url) => {
          calls.push(['daFetch', url]);
          return new Response(JSON.stringify({ library: { data: [] } }));
        },
        sendHTML: async (html, options) => {
          calls.push(['sendHTML', html, options]);
          if (resultError) return { ok: false, error: resultError };
          if (options.expected.html !== live) return { ok: false, error: 'STALE_LIVE' };
          const doc = new DOMParser().parseFromString(live, 'text/html');
          const blocks = [...doc.querySelectorAll('main > div > div[class], main > div > table')]
            .filter((element) => !element.matches('.metadata'));
          const replacement = new DOMParser().parseFromString(html, 'text/html').body.firstElementChild;
          blocks[options.expected.blockIndex].replaceWith(replacement);
          live = doc.querySelector('main').outerHTML;
          return { ok: true, html: live, selection: { blockIndex: options.expected.blockIndex }, editable: true };
        },
      },
    };
    actions = createDocumentActions(sdk, { onSnapshot: (snapshot) => snapshots.push(snapshot) });
  });
  afterEach(() => actions.dispose());
  const latest = () => snapshots[snapshots.length - 1];
  const select = (blockIndex = 0, html = live, editable = true) => (
    actions.receiveLiveDocument({ html, selection: { blockIndex }, editable })
  );
  const apply = (change, snapshot = latest()) => actions.applyChanges({
    documentId: snapshot.documentId, revision: snapshot.revision,
    liveBlockSignature: snapshot.liveBlockSignature, changes: [change],
  });
  const target = (extra = {}) => ({ ...latest().selectedBlock, rowIndex: 0, cellIndex: 0, fieldIndex: 0, ...extra });
  const imageFile = () => new File(['image'], 'photo.png', { type: 'image/png' });
  const imageRequest = () => ({
    documentId: latest().documentId, revision: latest().revision,
    liveBlockSignature: latest().liveBlockSignature, target: target({ fieldIndex: 3 }),
  });
  const serveUpload = (payload = { source: { contentUrl: 'https://content.da.live/org/site/.page/new.png' } }, status = 200) => {
    sdk.actions.daFetch = async (url, options) => {
      calls.push(['daFetch', url, options]);
      return new Response(JSON.stringify(payload), { status });
    };
  };
  const expectError = async (promise, code) => {
    let error;
    try { await promise; } catch (caught) { error = caught; }
    expect(error?.code).to.equal(code);
  };

  it('uses live selection immediately without reading saved source or requiring a saved/live match', () => {
    select();
    expect(calls).to.have.length(0);
    expect(latest().editable).to.equal(true);
    expect(latest().documentId).to.equal('/org/site/page.html');
    expect(latest().blocks[0].rows[0].cells[0].fields[3].previewSrc)
      .to.equal('https://main--site--org.aem.live/media.png');
    const edited = original.replace('Unique title', 'Unsaved canvas title');
    select(0, edited);
    expect(latest().editable).to.equal(true);
    expect(latest().revision).to.equal(edited);
  });
  it('reads library configuration through authenticated fetching, not document source', async () => {
    const config = await actions.getEditorConfig();
    expect(config.configs).to.have.length(2);
    expect(calls).to.deep.equal([
      ['daFetch', 'https://admin.hlx.page/ping/org/site'],
      ['daFetch', 'https://admin.da.live/config/org'],
      ['daFetch', 'https://admin.da.live/config/org/site'],
    ]);
  });
  it('loads Helix 6 library templates without requesting legacy org or site configs', async () => {
    const library = [{ title: 'Blocks', path: '/library.json' }];
    sdk.actions.daFetch = async (url) => {
      calls.push(['daFetch', url]);
      if (url === 'https://admin.hlx.page/ping/org/site') {
        return new Response(null, { headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (url === 'https://api.aem.live/org/sites/site/config.json') {
        return Response.json({ editor: { da: { library } } });
      }
      if (url === 'https://admin.da.live/source/org/site/library.json') {
        return Response.json({ data: [{ name: 'Cards', path: 'https://main--site--org.aem.live/library/cards' }] });
      }
      if (url === 'https://admin.da.live/source/org/site/library/cards.html') return new Response('', { status: 404 });
      throw new Error(`Unexpected fetch: ${url}`);
    };
    actions.dispose();
    actions = createDocumentActions(sdk);
    expect(await actions.getEditorConfig()).to.deep.equal({
      configs: [{ library: { data: library } }], hasAemAssets: false,
    });
    expect(calls).to.deep.equal([
      ['daFetch', 'https://admin.hlx.page/ping/org/site'],
      ['daFetch', 'https://api.aem.live/org/sites/site/config.json'],
    ]);
    const originalFetch = window.fetch;
    window.fetch = async (url, options) => {
      calls.push(['fetch', url, options]);
      if (url === 'https://main--site--org.aem.live/library/cards.plain.html') {
        return new Response('<main><div><div class="cards compact"><div><div>Template</div></div></div></div></main>');
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };
    configureLibrary(actions);
    resetBlockLibraryCache();
    const { admin } = libraryConfig;
    libraryConfig.admin = 'https://admin.da.live';
    try {
      const loaded = await loadBlockLibrary('org', 'site');
      expect(loaded.ext.sources).to.deep.equal(['https://content.da.live/org/site/library.json']);
      expect(loaded.blocks).to.have.length(1);
      const [variant] = await loaded.blocks[0].loadVariants;
      expect(variant.dom.rows[0].textContent).to.equal('cards (compact)');
      expect(variant.dom.rows[1].textContent).to.equal('Template');
      expect(calls.slice(2).filter(([, url]) => !url.startsWith('https://api.aem.live/'))).to.deep.equal([
        ['daFetch', 'https://admin.da.live/source/org/site/library.json'],
        ['daFetch', 'https://admin.da.live/source/org/site/library/cards.html'],
        ['fetch', 'https://main--site--org.aem.live/library/cards.plain.html', undefined],
      ]);
    } finally {
      libraryConfig.admin = admin;
      window.fetch = originalFetch;
      resetBlockLibraryCache();
    }
  });
  it('uses the context site for Helix 6 detection and config loading', async () => {
    sdk.context = { site: 'helix6' };
    actions.dispose();
    actions = createDocumentActions(sdk);
    sdk.actions.daFetch = async (url) => {
      calls.push(['daFetch', url]);
      if (url === 'https://admin.hlx.page/ping/org/helix6') {
        return new Response(null, { headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (url === 'https://api.aem.live/org/sites/helix6/config.json') {
        return Response.json({ editor: { da: { library: [{ title: 'Blocks', path: '/blocks.json' }] } } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };
    expect((await actions.getEditorConfig()).configs[0].library.data[0].path).to.equal('/blocks.json');
    expect(calls).to.deep.equal([
      ['daFetch', 'https://admin.hlx.page/ping/org/helix6'],
      ['daFetch', 'https://api.aem.live/org/sites/helix6/config.json'],
    ]);
  });
  it('treats a Helix 6 site without editor library config as an empty library', async () => {
    sdk.actions.daFetch = async (url) => (
      url.startsWith('https://api.aem.live/')
        ? Response.json({ editor: {} })
        : new Response(null, { headers: { 'x-api-upgrade-available': 'true' } })
    );
    expect(await actions.getEditorConfig()).to.deep.equal({
      configs: [{ library: { data: [] } }], hasAemAssets: false,
    });
  });
  it('keeps the legacy org config when the legacy site config is missing', async () => {
    const orgConfig = { library: { data: [{ title: 'Blocks', path: '/org-library.json' }] } };
    sdk.actions.daFetch = async (url) => {
      if (url === 'https://admin.hlx.page/ping/org/site') return new Response(null);
      return url === 'https://admin.da.live/config/org'
        ? Response.json(orgConfig) : new Response(null, { status: 404 });
    };
    expect(await actions.getEditorConfig()).to.deep.equal({ configs: [orgConfig], hasAemAssets: false });
  });
  it('skips a forbidden legacy org config and keeps the site config', async () => {
    const siteConfig = { library: { data: [{ title: 'Blocks', path: '/site-library.json' }] } };
    sdk.actions.daFetch = async (url) => {
      if (url === 'https://admin.hlx.page/ping/org/site') return new Response(null);
      return url === 'https://admin.da.live/config/org/site'
        ? Response.json(siteConfig) : new Response(null, { status: 403 });
    };
    expect(await actions.getEditorConfig()).to.deep.equal({ configs: [siteConfig], hasAemAssets: false });
  });
  it('requires read access to the legacy site config', async () => {
    sdk.actions.daFetch = async (url) => {
      if (url === 'https://admin.hlx.page/ping/org/site') return new Response(null);
      return url === 'https://admin.da.live/config/org'
        ? Response.json({}) : new Response(null, { status: 403 });
    };
    await expectError(actions.getEditorConfig(), 'CONFIG_FAILED');
  });
  it('surfaces missing config, authorization and server errors on Helix 6', async () => {
    for (const status of [401, 403, 404, 500]) {
      sdk.actions.daFetch = async (url) => (
        url === 'https://admin.hlx.page/ping/org/site'
          ? new Response(null, { headers: { 'x-api-upgrade-available': 'true' } })
          : new Response(null, { status })
      );
      await expectError(actions.getEditorConfig(), 'CONFIG_FAILED');
    }
  });
  it('does not treat legacy config failures as evidence of Helix 6', async () => {
    for (const [orgStatus, siteStatus] of [[500, 200], [200, 500], [401, 404]]) {
      calls = [];
      sdk.actions.daFetch = async (url) => {
        calls.push(['daFetch', url]);
        if (url === 'https://admin.hlx.page/ping/org/site') return new Response(null);
        return new Response('{}', { status: url.endsWith('/site') ? siteStatus : orgStatus });
      };
      await expectError(actions.getEditorConfig(), 'CONFIG_FAILED');
      expect(calls.filter(([, url]) => !url.includes('/ping/'))).to.deep.equal([
        ['daFetch', 'https://admin.da.live/config/org'],
        ['daFetch', 'https://admin.da.live/config/org/site'],
      ]);
    }
  });
  it('shares the pending site-type probe across concurrent config loads', async () => {
    await Promise.all([actions.getEditorConfig(), actions.getEditorConfig()]);
    expect(calls.filter(([, url]) => url.includes('/ping/'))).to.have.length(1);
  });
  it('retries failed site-type detection without requesting either config backend', async () => {
    let probeStatus = 500;
    sdk.actions.daFetch = async (url) => {
      calls.push(['daFetch', url]);
      return url === 'https://admin.hlx.page/ping/org/site'
        ? new Response(null, { status: probeStatus }) : Response.json({});
    };
    await expectError(actions.getEditorConfig(), 'CONFIG_FAILED');
    expect(calls).to.deep.equal([['daFetch', 'https://admin.hlx.page/ping/org/site']]);
    probeStatus = 200;
    expect((await actions.getEditorConfig()).configs).to.have.length(2);
    expect(calls.filter(([, url]) => url.includes('/ping/'))).to.have.length(2);
  });
  it('sends only the full changed block with a host-side document and selection precondition', async () => {
    select();
    const signature = latest().liveBlockSignature;
    await apply({ type: 'setText', target: target(), value: '<script>literal</script>\nNext' });
    expect(calls).to.have.length(1);
    const [action, html, options] = calls[0];
    expect(action).to.equal('sendHTML');
    expect(options).to.deep.equal({ replace: true, expected: { html: original, blockIndex: 0 } });
    expect(html).not.to.include('<main>').and.not.to.include('Keep outside content');
    expect(html).to.include('&lt;script&gt;literal&lt;/script&gt;<br>Next');
    expect(live).to.include('Keep outside content').and.include('Key').and.include('/media.png');
    expect(latest().revision).to.equal(live);
    expect(latest().liveBlockSignature).not.to.equal(signature);
    expect(latest().editable).to.equal(true);
  });
  it('supports consecutive text and link edits without source reloads', async () => {
    select();
    await apply({ type: 'setText', target: target({ fieldIndex: 1 }), value: 'New label' });
    await apply({ type: 'setLink', target: target({ fieldIndex: 1 }), href: '/new' });
    expect(live).to.include('<a href="/new">New label</a>');
    await expectError(apply({ type: 'setLink', target: target({ fieldIndex: 1 }), href: 'javascript:alert(1)' }), 'INVALID_CHANGE');
    expect(calls).to.have.length(2);
  });
  it('changes only the href of a link whose text is its URL', async () => {
    const site = 'https://main--site--org.aem.page';
    live = original.replace('<a href="/old">Link label</a>', `<a href="/racing/camry">${site}/racing/camry</a>`);
    select();
    await apply({ type: 'setLink', target: target({ fieldIndex: 1 }), href: '/racing/gr86' });
    expect(live).to.include(`<a href="/racing/gr86">${site}/racing/camry</a>`);
  });
  it('edits uniformly formatted fields without removing headings or inline wrappers', async () => {
    live = original.replace('<h3>Unique title</h3>',
      '<h3 class="title"> <em><strong>Uniform heading</strong></em> </h3><p><strong>Display feature</strong></p>');
    select();
    const fields = latest().blocks[0].rows[0].cells[0].fields;
    expect(fields.slice(0, 2).map((field) => field.readOnly)).to.deep.equal([false, false]);
    await apply({ type: 'setText', target: target(), value: 'New <heading>\nNext line' });
    await apply({ type: 'setText', target: target({ fieldIndex: 1 }), value: 'New feature' });
    const doc = new DOMParser().parseFromString(live, 'text/html');
    expect(doc.querySelector('h3').outerHTML)
      .to.equal('<h3 class="title"> <em><strong>New &lt;heading&gt;<br>Next line</strong></em> </h3>');
    expect(doc.querySelector('.cards p strong').outerHTML).to.equal('<strong>New feature</strong>');
    expect(latest().blocks[0].rows[0].cells[0].fields[0].value).to.equal('New <heading>\nNext line');
  });
  it('preserves uniform formatting around and inside links and list items', async () => {
    live = original.replace('<h3>Unique title</h3>',
      '<h3><strong><a href="/old"><em>Uniform link</em></a></strong></h3>')
      .replace('<li>One</li>', '<li><p><strong>One</strong></p></li>');
    select();
    expect(latest().blocks[0].rows[0].cells[0].fields[0].readOnly).to.equal(false);
    expect(latest().blocks[0].rows[0].cells[0].fields[2].items[0].readOnly).to.equal(false);
    await apply({ type: 'setText', target: target(), value: 'New link' });
    await apply({ type: 'setLink', target: target(), href: '/new' });
    await apply({ type: 'setText', target: target({ fieldIndex: 2, itemIndex: 0 }), value: 'New item' });
    expect(live).to.include('<h3><strong><a href="/new"><em>New link</em></a></strong></h3>');
    expect(live).to.include('<li><p><strong>New item</strong></p></li>');
  });
  it('keeps partially formatted text and ambiguous links read-only without posting changes', async () => {
    const cases = [
      '<h3>Plain <strong>bold</strong></h3>',
      '<h3><strong>Bold <em>partially italic</em></strong></h3>',
      '<p><strong>$99.99 </strong><s><strong>$349.99</strong></s></p>',
      '<p>Prefix <a href="/old">link</a></p>',
      '<p><a href="/one">One</a><a href="/two">Two</a></p>',
    ];
    for (const html of cases) {
      live = original.replace('<h3>Unique title</h3>', html);
      select();
      expect(latest().blocks[0].rows[0].cells[0].fields[0].readOnly).to.equal(true);
      const before = live;
      await expectError(apply({ type: 'setText', target: target(), value: 'No' }), 'READ_ONLY');
      expect(live).to.equal(before);
    }
    expect(calls).to.have.length(0);
  });
  it('rebases a second focused field onto an acknowledged HTML replacement', async () => {
    select();
    const session = new EditorSession();
    session.receive(latest());
    const [title, link] = latest().blocks[0].rows[0].cells[0].fields;
    session.draft(title, 'value', 'New title');
    const first = session.edit(title, 'value', 'New title');
    const saving = apply({ type: 'setText', target: title.target, value: 'New title' }, first.request);
    session.draft(link, 'value', 'New label');
    await saving;
    session.receive(latest());
    expect(session.acknowledge(first, 'value', 'New title')).to.equal(true);
    const second = session.edit(link, 'value', 'New label');
    expect(second.conflict).to.equal(false);
    expect(second.request.revision).to.equal(latest().html);
    expect(second.request.liveBlockSignature).to.equal(latest().liveBlockSignature);
    await apply({ type: 'setText', target: link.target, value: 'New label' }, second.request);
    expect(live).to.include('<h3>New title</h3>').and.include('<a href="/old">New label</a>');
    expect(calls).to.have.length(2);
  });
  it('rebases newer typing in the same field without losing acknowledged intermediate text', async () => {
    select();
    const session = new EditorSession();
    session.receive(latest());
    const title = latest().blocks[0].rows[0].cells[0].fields[0];
    session.draft(title, 'value', 'First edit');
    const first = session.edit(title, 'value', 'First edit');
    const saving = apply({ type: 'setText', target: title.target, value: 'First edit' }, first.request);
    session.draft(title, 'value', 'Second edit');
    await saving;
    session.receive(latest());
    expect(session.acknowledge(first, 'value', 'First edit')).to.equal(true);
    const second = session.edit(title, 'value', 'Second edit');
    expect(second.conflict).to.equal(false);
    await apply({ type: 'setText', target: title.target, value: 'Second edit' }, second.request);
    session.receive(latest());
    expect(session.acknowledge(second, 'value', 'Second edit')).to.equal(true);
    expect(live).to.include('<h3>Second edit</h3>');
    expect(session.drafts.size).to.equal(0);
  });
  it('sends the updated table when the host snapshot contains a raw block table', async () => {
    live = '<main><div><table><tr><td>hero</td></tr><tr><td><h1>Original</h1></td></tr></table></div></main>';
    select();
    await apply({ type: 'setText', target: target(), value: 'Updated table' });
    expect(calls[0][1]).to.include('<h1>Updated table</h1>');
    expect(latest().blocks[0].rows[0].cells[0].fields[0].value).to.equal('Updated table');
  });
  it('supports list edits, additions, reordering and deletion', async () => {
    select();
    await apply({ type: 'setText', target: target({ fieldIndex: 2, itemIndex: 0 }), value: 'Updated' });
    await apply({ type: 'changeList', target: target({ fieldIndex: 2 }), from: null, to: null });
    await apply({ type: 'changeList', target: target({ fieldIndex: 2 }), from: 0, to: 2 });
    await apply({ type: 'changeList', target: target({ fieldIndex: 2 }), from: 0, to: null });
    expect(new DOMParser().parseFromString(live, 'text/html').querySelector('ul').textContent).to.equal('New itemUpdated');
  });
  it('supports variant, append, move and delete operations through live replacement', async () => {
    select();
    await apply({ type: 'setBlockVariant', target: latest().selectedBlock, value: 'wide, dark' });
    await apply({ type: 'appendBlockRow', target: latest().selectedBlock, html: '<tr><td><p>Third</p></td></tr>' });
    await apply({ type: 'moveBlockRow', target: latest().selectedBlock, from: 2, to: 0 });
    await apply({ type: 'deleteBlockRow', target: latest().selectedBlock, rowIndex: 1 });
    expect(latest().blocks[0].variant).to.equal('wide, dark');
    expect(latest().blocks[0].rows).to.have.length(2);
    expect(latest().blocks[0].rows[0].cells[0].fields[0].value).to.equal('Third');
  });
  it('can safely target an identical block by its live ordinal', async () => {
    const doc = new DOMParser().parseFromString(live, 'text/html');
    const block = doc.querySelector('.cards');
    block.after(block.cloneNode(true));
    live = doc.querySelector('main').outerHTML;
    select(1);
    await apply({ type: 'setText', target: target(), value: 'Only second block' });
    const blocks = new DOMParser().parseFromString(live, 'text/html').querySelectorAll('.cards');
    expect(blocks[0].textContent).to.include('Unique title');
    expect(blocks[1].textContent).to.include('Only second block');
  });
  it('rejects stale drafts and wrong selections before posting', async () => {
    select();
    const captured = latest();
    const change = { type: 'setText', target: target(), value: 'No' };
    select(0, original.replace('Unique title', 'Collaborator edit'));
    await expectError(apply(change, captured), 'STALE_LIVE');
    select();
    select(null);
    await expectError(apply(change, latest()), 'WRONG_SELECTION');
    expect(calls).to.have.length(0);
  });
  it('surfaces host-side stale state, permission, unsupported and timeout failures without clearing the snapshot', async () => {
    select();
    const before = latest();
    for (const error of ['STALE_LIVE', 'READ_ONLY', 'unsupported', 'timeout']) {
      resultError = error;
      await expectError(apply({ type: 'setText', target: target(), value: 'No' }), error);
      expect(latest()).to.equal(before);
    }
  });
  it('keeps read-only live documents non-editable and refuses unsupported SDKs', async () => {
    select(0, live, false);
    expect(latest().editable).to.equal(false);
    await expectError(apply({ type: 'setText', target: target(), value: 'No' }), 'READ_ONLY');
    select();
    delete sdk.capabilities.sendHTMLReplace;
    await expectError(apply({ type: 'setText', target: target(), value: 'No' }), 'UNSUPPORTED');
    expect(calls).to.have.length(0);
  });
  it('does not overwrite a newer live update with an older acknowledgement', async () => {
    select();
    sdk.actions.sendHTML = async () => {
      actions.receiveLiveDocument({ html: original.replace('Unique title', 'Newer edit'), selection: { blockIndex: 0 } });
      return { ok: true, html: original.replace('Unique title', 'Acknowledged edit'), selection: { blockIndex: 0 } };
    };
    await apply({ type: 'setText', target: target(), value: 'Acknowledged edit' });
    expect(latest().html).to.include('Newer edit');
  });
  it('blocks overlapping replacements and ignores late replies after removal', async () => {
    select();
    let release;
    sdk.actions.sendHTML = () => new Promise((resolve) => { release = resolve; });
    const pending = apply({ type: 'setText', target: target(), value: 'Pending' });
    await expectError(apply({ type: 'setText', target: target(), value: 'Overlap' }), 'BUSY');
    actions.dispose();
    release({ ok: true, html: original, selection: { blockIndex: 0 } });
    await expectError(pending, 'WRONG_DOCUMENT');
    expect(actions.receiveLiveDocument({ html: original, selection: { blockIndex: null } })).to.equal(null);
  });
  it('rejects malformed live snapshots and acknowledgements', async () => {
    select();
    sdk.actions.sendHTML = async () => ({ ok: true });
    await expectError(apply({ type: 'setText', target: target(), value: 'No' }), 'INVALID_RESPONSE');
    expect(() => actions.receiveLiveDocument({ html: live, selection: { blockIndex: -1 } })).to.throw('valid live document');
  });
  it('allows single images but keeps partially formatted text and ambiguous image fields read-only', () => {
    const block = describeBlock({ html: '<table><tr><td>Hero (wide)</td></tr><tr><td><p>Partially <strong>rich</strong></p><picture><img src="/image.png"></picture></td></tr></table>' });
    expect(block.name).to.equal('Hero');
    expect(block.variant).to.equal('wide');
    expect(block.rows[0].cells[0].fields.map((field) => field.readOnly)).to.deep.equal([true, false]);
    const ambiguous = describeBlock({ html: '<table><tr><td>Hero</td></tr><tr><td><p>Caption<img src="/one.png"></p><p><img src="/one.png"><img src="/two.png"></p></td></tr></table>' });
    expect(ambiguous.rows[0].cells[0].fields.every((field) => field.readOnly)).to.equal(true);
  });
  const ASSET = 'https://delivery-p1-e1.adobeaemcloud.com/adobe/assets/urn:aaid:aem:1/as/x.jpeg';
  const linkImage = (title = '') => `<a href="${ASSET}"${title ? ` title="${title}"` : ''} data-edit-as="image">${ASSET}</a>`;
  const cellFields = (cell) => describeBlock({ html: `<table><tr><td>Hero</td></tr><tr><td>${cell}</td></tr></table>` }).rows[0].cells[0].fields;
  it('describes DA link-images alone in a paragraph or bare as images with their asset URL', () => {
    const [inParagraph] = cellFields(`<p>${linkImage('Race car')}</p>`);
    expect(inParagraph).to.include({
      type: 'image', tagName: 'P', value: ASSET, alt: 'Race car', linkImage: true, readOnly: false,
    });
    const [bare] = cellFields(linkImage());
    expect(bare).to.include({
      type: 'image', tagName: 'A', value: ASSET, alt: '', linkImage: true, readOnly: false,
    });
  });
  it('keeps link-images mixed with text or other images read-only', () => {
    const fields = cellFields(`<p>Caption ${linkImage()}</p><p>${linkImage()}<img src="/one.png"></p>`);
    expect(fields.map((field) => [field.type, field.readOnly])).to.deep.equal([['image', true], ['image', true]]);
    expect(fields[0]).to.include({ value: ASSET, linkImage: true });
  });
  const NEW_SRC = 'https://content.da.live/org/site/.page/new.png';
  const picture = (alt) => `<picture><source srcset="${NEW_SRC}"><source srcset="${NEW_SRC}" media="(min-width: 600px)"><img src="${NEW_SRC}"${alt === undefined ? '' : ` alt="${alt}"`}></picture>`;
  const heroWith = (cell) => `<main><div><div class="hero"><div><div>${cell}</div><div><h1>Title</h1></div></div></div></div></main>`;
  const replaceLinkImage = async (fieldIndex = 0) => {
    select();
    serveUpload();
    const request = { ...imageRequest(), target: target({ fieldIndex }) };
    const { src } = await actions.uploadImage(request, imageFile());
    await apply({ type: 'setImage', target: request.target, src });
  };
  it('previews link-images from their asset URL', () => {
    live = heroWith(`<p>${linkImage('Alt')}</p>`);
    select();
    const [image] = latest().blocks[0].rows[0].cells[0].fields;
    expect(image.previewSrc).to.equal(ASSET);
  });
  it('replaces a paragraph link-image with the regular image markup and keeps its alt text', async () => {
    live = heroWith(`<p>${linkImage('Race car')}</p>`);
    await replaceLinkImage();
    expect(live).to.include(`<div>${picture('Race car')}</div><div><h1>Title</h1></div>`);
    expect(live).not.to.include('data-edit-as').and.not.to.include(ASSET);
    const [image] = latest().blocks[0].rows[0].cells[0].fields;
    expect(image).to.include({ type: 'image', value: NEW_SRC, alt: 'Race car', readOnly: false });
    expect(image).not.to.have.property('linkImage');
  });
  it('keeps the paragraph around a replaced link-image that shares its cell, as DA does for images', async () => {
    live = heroWith(`<h2>Heading</h2><p>${linkImage('Race car')}</p>`);
    await replaceLinkImage(1);
    expect(live).to.include(`<div><h2>Heading</h2><p>${picture('Race car')}</p></div>`);
  });
  it('replaces a bare link-image in place', async () => {
    live = heroWith(linkImage());
    await replaceLinkImage();
    expect(live).to.include(`<div>${picture()}</div><div><h1>Title</h1></div>`);
    expect(latest().blocks[0].rows[0].cells[0].fields[0]).to.include({ type: 'image', value: NEW_SRC });
  });
  it('writes the same markup for a replaced link-image as for a replaced DA-inserted image', async () => {
    const OLD = 'https://content.da.live/org/site/.page/old.png';
    const daImage = (alt) => `<picture><source srcset="${OLD}"><source srcset="${OLD}" media="(min-width: 600px)"><img src="${OLD}"${alt ? ` alt="${alt}"` : ''}></picture>`;
    const replaced = async (cell, fieldIndex = 0) => {
      live = heroWith(cell);
      select();
      await apply({ type: 'setImage', target: target({ fieldIndex }), src: NEW_SRC });
      return live;
    };
    expect(await replaced(`<p>${linkImage('Race car')}</p>`)).to.equal(await replaced(daImage('Race car')));
    expect(await replaced(linkImage())).to.equal(await replaced(daImage()));
    expect(await replaced(`<h2>Heading</h2><p>${linkImage('Race car')}</p>`, 1))
      .to.equal(await replaced(`<h2>Heading</h2><p>${daImage('Race car')}</p>`, 1));
  });
  it('keeps stale, mixed and read-only guards for link-image replacement', async () => {
    live = heroWith(`<p>${linkImage('Alt')}</p>`);
    select();
    const captured = { ...imageRequest(), target: target() };
    const snapshot = latest();
    select(0, live.replace('Title', 'Changed'));
    await expectError(actions.uploadImage(captured, imageFile()), 'STALE_LIVE');
    await expectError(apply({ type: 'setImage', target: target(), src: NEW_SRC }, snapshot), 'STALE_LIVE');
    live = heroWith(`<p>Caption ${linkImage('Alt')}</p>`);
    select();
    await expectError(actions.uploadImage({ ...imageRequest(), target: target() }, imageFile()), 'READ_ONLY');
    await expectError(apply({ type: 'setImage', target: target(), src: NEW_SRC }), 'READ_ONLY');
    expect(calls).to.have.length(0);
    expect(live).to.include(`<p>Caption ${linkImage('Alt')}</p>`);
  });
  it('inserts an absent field filled with the author value before or after its aligned neighbour', async () => {
    const template = `<table><tr><td colspan="2">hero</td></tr><tr><td><picture><img src="/t.png"></picture></td><td><h1>Heading</h1><p>Subheading</p><p><strong><a href="/cta">CTA</a></strong></p></td></tr></table>`;
    live = `<main><div><div class="hero"><div><div><p>${linkImage()}</p></div><div><p><strong><a href="/more">READ MORE</a></strong></p></div></div></div></div></main>`;
    select();
    const source = (fieldIndex) => ({ rowIndex: 0, cellIndex: 1, fieldIndex });
    const insert = (position, fieldIndex, value, extra = {}) => apply({
      type: 'insertField', target: target({ cellIndex: 1, position, ...extra }), template, source: source(fieldIndex), property: 'value', value,
    });
    await insert('before', 0, 'My title');
    expect(live).to.include('<div><h1>My title</h1><p><strong><a href="/more">READ MORE</a></strong></p></div>');
    await insert('after', 1, 'Line one\nLine two');
    expect(live).to.include('<div><h1>My title</h1><p>Line one<br>Line two</p><p><strong><a href="/more">READ MORE</a></strong></p></div>');
    expect(live).not.to.include('Heading').and.not.to.include('Subheading');
    await expectError(insert('after', 1, 'X', { fieldIndex: 9 }), 'INVALID_CHANGE');
    await expectError(insert('after', 9, 'X'), 'INVALID_CHANGE');
    await expectError(insert('after', 1, ''), 'INVALID_CHANGE');
    await expectError(insert('after', 1, '  '), 'INVALID_CHANGE');
  });
  it('inserts an absent link with the author text only or with the URL as its text', async () => {
    const template = '<table><tr><td>hero</td></tr><tr><td><h1>Heading</h1><p><strong><a href="/cta" title="Sample">CTA</a></strong></p></td></tr></table>';
    const source = { rowIndex: 0, cellIndex: 0, fieldIndex: 1 };
    const insert = (property, value) => {
      live = '<main><div><div class="hero"><div><div><h1>Title</h1></div></div></div></div></main>';
      select();
      return apply({
        type: 'insertField', target: target({ position: 'after' }), template, source, property, value,
      });
    };
    await insert('value', 'Shop now');
    expect(live).to.include('<h1>Title</h1><p><strong><a href="" title="Sample">Shop now</a></strong></p>');
    await insert('href', '/shop');
    expect(live).to.include('<h1>Title</h1><p><strong><a href="/shop" title="Sample">/shop</a></strong></p>');
    await expectError(insert('href', 'javascript:alert(1)'), 'INVALID_CHANGE');
    const plain = '<table><tr><td>hero</td></tr><tr><td><h1>Heading</h1><p>Body</p></td></tr></table>';
    live = '<main><div><div class="hero"><div><div><h1>Title</h1></div></div></div></div></main>';
    select();
    await expectError(apply({
      type: 'insertField', target: target({ position: 'after' }), template: plain, source, property: 'href', value: '/x',
    }), 'INVALID_CHANGE');
  });
  it('inserts an absent field into an empty cell', async () => {
    const template = '<table><tr><td>hero</td></tr><tr><td><h1>Heading</h1><p>Body</p></td></tr></table>';
    live = '<main><div><div class="hero"><div><div></div></div></div></div></main>';
    select();
    await apply({
      type: 'insertField', target: target({ position: 'append' }), template, source: { rowIndex: 0, cellIndex: 0, fieldIndex: 1 }, property: 'value', value: 'Typed',
    });
    expect(live).to.include('<div class="hero"><div><div><p>Typed</p></div></div></div>');
  });
  it('inserts each kind of single template field into an empty live cell with the author value', async () => {
    const fields = document.createElement('table');
    fields.innerHTML = '<tr><td>Fields</td></tr><tr><td><p>Field</p></td></tr>';
    const kinds = [
      ['<picture><source srcset="/t.webp" type="image/webp"><img src="/t.png" alt="Sample" srcset="/t2.png 2x" width="10"></picture>', 'src', './media_new.png',
        '<picture><source srcset="./media_new.png"><img src="./media_new.png" alt=""></picture>'],
      ['<h2>Heading</h2>', 'value', 'Typed', '<h2>Typed</h2>'],
      ['<ul><li><strong>One</strong></li><li>Two</li></ul>', 'value', 'New item', '<ul><li>New item</li></ul>'],
      ['<p><a href="/cta">CTA</a></p>', 'value', 'Go', '<p><a href="">Go</a></p>'],
    ];
    for (const [content, property, value, expected] of kinds) {
      const template = `<table><tr><td>hero</td></tr><tr><td>${content}</td></tr></table>`;
      live = '<main><div><div class="hero"><div><div></div></div></div></div></main>';
      select();
      const [field] = resolveBlockFields(latest().blocks[0], buildBlockFieldDefinitions({ template: describeBlock({ html: template }), item: { fields } }));
      await apply({
        type: 'insertField', target: { ...latest().selectedBlock, ...field.insert }, template, source: field.templateTarget, property, value,
      });
      expect(live).to.include(`<div class="hero"><div><div>${expected}</div></div></div>`);
    }
    const template = '<table><tr><td>hero</td></tr><tr><td><h2>Heading</h2></td></tr></table>';
    await expectError(apply({
      type: 'insertField', target: target({ position: 'append' }), template, source: { rowIndex: 0, cellIndex: 0, fieldIndex: 0 }, property: 'src', value: './media_x.png',
    }), 'INVALID_CHANGE');
  });
  describe('inserting absent fields across blockquote boundaries', () => {
    const addField = async (template, labels, cell, label, value = 'New') => {
      const fields = document.createElement('table');
      fields.innerHTML = `<tr><td>Fields</td></tr><tr><td>${labels.map((entry) => `<p>${entry}</p>`).join('')}</td></tr>`;
      live = `<main><div><div class="quote"><div><div>${cell}</div></div></div></div></main>`;
      select();
      const match = { template: describeBlock({ html: template }), item: { fields } };
      const field = resolveBlockFields(latest().blocks[0], buildBlockFieldDefinitions(match))
        .find((entry) => entry.label === label);
      expect(field.absent).to.equal(true);
      await apply({
        type: 'insertField', target: { ...latest().selectedBlock, ...field.insert }, template, source: field.templateTarget, property: 'value', value,
      });
      return live.match(/<div class="quote"><div><div>(.*)<\/div><\/div><\/div><\/div><\/main>/)[1];
    };
    const quoted = '<table><tr><td>quote</td></tr><tr><td><blockquote><p>Quote</p></blockquote><h2>Heading</h2><p><a href="/cta">CTA</a></p></td></tr></table>';
    const labels = ['Quote', 'Heading', 'CTA'];

    it('inserts a field after a preceding blockquote, outside it', async () => {
      expect(await addField(quoted, labels, '<blockquote><p>Said</p></blockquote><p><a href="/go">Go</a></p>', 'Heading'))
        .to.equal('<blockquote><p>Said</p></blockquote><h2>New</h2><p><a href="/go">Go</a></p>');
    });
    it('inserts a field before a following blockquote, outside it', async () => {
      const template = '<table><tr><td>quote</td></tr><tr><td><h2>Heading</h2><blockquote><p>Quote</p></blockquote></td></tr></table>';
      expect(await addField(template, ['Heading', 'Quote'], '<blockquote><p>Said</p></blockquote>', 'Heading'))
        .to.equal('<h2>New</h2><blockquote><p>Said</p></blockquote>');
    });
    it('splits a blockquote when an unquoted field belongs between quoted fields', async () => {
      const template = '<table><tr><td>quote</td></tr><tr><td><blockquote><p>One</p></blockquote><h2>Heading</h2><blockquote><p>Two</p></blockquote></td></tr></table>';
      expect(await addField(template, ['One', 'Heading', 'Two'], '<blockquote><p>A</p><p>B</p></blockquote>', 'Heading'))
        .to.equal('<blockquote><p>A</p></blockquote><h2>New</h2><blockquote><p>B</p></blockquote>');
    });
    it('creates the blockquote wrapper for a quoted field', async () => {
      expect(await addField(quoted, labels, '<h2>Title</h2><p><a href="/go">Go</a></p>', 'Quote'))
        .to.equal('<blockquote><p>New</p></blockquote><h2>Title</h2><p><a href="/go">Go</a></p>');
      const template = '<table><tr><td>quote</td></tr><tr><td><h2>Heading</h2><blockquote><p>Quote</p></blockquote></td></tr></table>';
      expect(await addField(template, ['Heading', 'Quote'], '<h2>Title</h2>', 'Quote'))
        .to.equal('<h2>Title</h2><blockquote><p>New</p></blockquote>');
      expect(await addField(template, ['Heading', 'Quote'], '', 'Quote'))
        .to.equal('<blockquote><p>New</p></blockquote>');
    });
    it('inserts a quoted field into the adjacent or neighbouring blockquote', async () => {
      const template = '<table><tr><td>quote</td></tr><tr><td><h2>Heading</h2><blockquote><h3>Sub</h3><p>Body</p></blockquote></td></tr></table>';
      const fieldLabels = ['Heading', 'Sub', 'Body'];
      expect(await addField(template, fieldLabels, '<h2>Title</h2><blockquote><p>B</p></blockquote>', 'Sub'))
        .to.equal('<h2>Title</h2><blockquote><h3>New</h3><p>B</p></blockquote>');
      expect(await addField(template, fieldLabels, '<h2>Title</h2><blockquote><h3>S</h3></blockquote>', 'Body'))
        .to.equal('<h2>Title</h2><blockquote><h3>S</h3><p>New</p></blockquote>');
    });
  });
  describe('removing cleared optional fields', () => {
    const remove = async (cell, fieldIndex) => {
      live = `<main><div><div class="quote"><div><div>${cell}</div></div></div></div></main>`;
      select();
      await apply({ type: 'removeField', target: target({ fieldIndex }) });
      return live.match(/<div class="quote"><div><div>(.*)<\/div><\/div><\/div><\/div><\/main>/)[1];
    };
    it('removes the element so no empty paragraph or heading remains', async () => {
      expect(await remove('<h2></h2><p>Body</p>', 0)).to.equal('<p>Body</p>');
      expect(await remove('<h2>Title</h2><p></p>', 1)).to.equal('<h2>Title</h2>');
      expect(await remove('<p></p>', 0)).to.equal('');
    });
    it('removes an emptied blockquote and rejoins blockquotes split by the removed field', async () => {
      expect(await remove('<h2>Title</h2><blockquote><p></p></blockquote>', 1)).to.equal('<h2>Title</h2>');
      expect(await remove('<blockquote><h3>S</h3><p></p></blockquote>', 1)).to.equal('<blockquote><h3>S</h3></blockquote>');
      expect(await remove('<blockquote><p>A</p></blockquote><h2></h2><blockquote><p>B</p></blockquote>', 1))
        .to.equal('<blockquote><p>A</p><p>B</p></blockquote>');
    });
    it('rejects removing list items, images, bare cells and missing fields', async () => {
      await expectError(remove('<ul><li>One</li></ul>', 0), 'INVALID_CHANGE');
      await expectError(remove('<picture><img src="/a.png"></picture>', 0), 'INVALID_CHANGE');
      await expectError(remove('Bare', 0), 'INVALID_CHANGE');
      await expectError(remove('<p>One</p>', 3), 'INVALID_CHANGE');
      live = '<main><div><div class="quote"><div><div><ul><li>One</li></ul></div></div></div></div></main>';
      select();
      await expectError(apply({ type: 'removeField', target: target({ itemIndex: 0 }) }), 'INVALID_CHANGE');
    });
  });
  it('resolves an inserted field as present and as absent again after removing it', async () => {
    const template = '<table><tr><td>hero</td></tr><tr><td><h1>Heading</h1><p>Subheading</p><p><a href="/cta">CTA</a></p></td></tr></table>';
    const fields = document.createElement('table');
    fields.innerHTML = '<tr><td>Fields</td></tr><tr><td><p>Heading</p><p>Subheading</p><p>CTA</p></td></tr>';
    const definitions = buildBlockFieldDefinitions({ template: describeBlock({ html: template }), item: { fields } });
    const resolve = () => resolveBlockFields(latest().blocks[0], definitions);
    live = '<main><div><div class="hero"><div><div><h1>Title</h1><p><a href="/go">Go</a></p></div></div></div></div></main>';
    select();
    const absent = resolve()[1];
    expect(absent).to.include({ absent: true, value: '' });
    await apply({
      type: 'insertField', target: { ...latest().selectedBlock, ...absent.insert }, template, source: absent.templateTarget, property: 'value', value: 'Typed',
    });
    const present = resolve()[1];
    expect(present).to.include({ value: 'Typed', removable: true, error: '' });
    expect(present.absent).to.equal(undefined);
    await apply({ type: 'removeField', target: present.target });
    expect(live).to.include('<div><h1>Title</h1><p><a href="/go">Go</a></p></div>');
    expect(resolve().map((field) => [field.value, !!field.absent])).to.deep.equal([['Title', false], ['', true], ['Go', false]]);
  });
  describe('inserting optional fields among repeated kinds', () => {
    const state = (field) => {
      if (!field.absent) return field.href && !field.value ? field.href : field.value;
      return field.insert ? 'insertable' : 'disabled';
    };
    const cases = [
      ['headings', '<h2>Heading</h2><h3>Subheading</h3><p><a href="/cta">CTA</a></p>', '<p><a href="/go">Go</a></p>',
        [['Heading', 'value', 'Title'], ['Subheading', 'value', 'Sub']],
        [
          [['Heading', 'insertable'], ['Subheading', 'disabled'], ['CTA', 'Go']],
          [['Heading', 'Title'], ['Subheading', 'insertable'], ['CTA', 'Go']],
          [['Heading', 'Title'], ['Subheading', 'Sub'], ['CTA', 'Go']],
        ]],
      ['text', '<p>Intro</p><p>Body</p><p><a href="/cta">CTA</a></p>', '<p><a href="/go">Go</a></p>',
        [['Intro', 'value', 'First'], ['Body', 'value', 'Second']],
        [
          [['Intro', 'insertable'], ['Body', 'disabled'], ['CTA', 'Go']],
          [['Intro', 'First'], ['Body', 'insertable'], ['CTA', 'Go']],
          [['Intro', 'First'], ['Body', 'Second'], ['CTA', 'Go']],
        ]],
      ['links', '<h2>Heading</h2><p><a href="/a">Primary</a></p><p><a href="/b">Secondary</a></p>', '<h2>Hi</h2>',
        [['Primary', 'href', '/one'], ['Secondary', 'href', '/two']],
        [
          [['Heading', 'Hi'], ['Primary', 'insertable'], ['Secondary', 'disabled']],
          [['Heading', 'Hi'], ['Primary', '/one'], ['Secondary', 'insertable']],
          [['Heading', 'Hi'], ['Primary', '/one'], ['Secondary', '/two']],
        ]],
      ['images', '<picture><img src="/a.png"></picture><picture><img src="/b.png"></picture><p>Caption</p>', '<p>Cap</p>',
        [['First image', 'src', './media_one.png'], ['Second image', 'src', './media_two.png']],
        [
          [['First image', 'insertable'], ['Second image', 'disabled'], ['Caption', 'Cap']],
          [['First image', './media_one.png'], ['Second image', 'insertable'], ['Caption', 'Cap']],
          [['First image', './media_one.png'], ['Second image', './media_two.png'], ['Caption', 'Cap']],
        ]],
    ];
    cases.forEach(([kind, content, cell, steps, states]) => it(`keeps labels when filling repeated ${kind} in order`, async () => {
      const template = `<table><tr><td>hero</td></tr><tr><td>${content}</td></tr></table>`;
      const fields = document.createElement('table');
      fields.innerHTML = `<tr><td>Fields</td></tr><tr><td>${states[0].map(([label]) => `<p>${label}</p>`).join('')}</td></tr>`;
      const definitions = buildBlockFieldDefinitions({ template: describeBlock({ html: template }), item: { fields } });
      const resolve = () => resolveBlockFields(latest().blocks[0], definitions);
      live = `<main><div><div class="hero"><div><div>${cell}</div></div></div></div></main>`;
      select();
      expect(resolve().map((field) => [field.label, state(field)])).to.deep.equal(states[0]);
      for (const [index, [label, property, value]] of steps.entries()) {
        const field = resolve().find((entry) => entry.label === label);
        await apply({
          type: 'insertField', target: { ...latest().selectedBlock, ...field.insert }, template, source: field.templateTarget, property, value,
        });
        expect(resolve().map((entry) => [entry.label, state(entry)])).to.deep.equal(states[index + 1]);
        expect(resolve().every((entry) => !entry.error)).to.equal(true);
      }
    }));
  });
  it('uploads an image for an absent image slot and inserts it from the template', async () => {
    const template = '<table><tr><td>hero</td></tr><tr><td><h1>Heading</h1><picture><img src="/t.png" alt="Sample"></picture></td></tr></table>';
    live = '<main><div><div class="hero"><div><div><h1>Title</h1></div></div></div></div></main>';
    select();
    serveUpload();
    const insert = { target: target({ position: 'after' }), template, source: { rowIndex: 0, cellIndex: 0, fieldIndex: 1 } };
    const request = {
      documentId: latest().documentId, revision: latest().revision,
      liveBlockSignature: latest().liveBlockSignature, target: latest().selectedBlock, insert,
    };
    const { src } = await actions.uploadImage(request, imageFile());
    await apply({ type: 'insertField', ...insert, property: 'src', value: src });
    expect(live).to.include('<h1>Title</h1><picture><img src="https://content.da.live/org/site/.page/new.png" alt=""></picture>');
    await expectError(actions.uploadImage({
      documentId: latest().documentId, revision: latest().revision,
      liveBlockSignature: latest().liveBlockSignature, target: latest().selectedBlock,
    }, imageFile()), 'READ_ONLY');
    await expectError(actions.uploadImage({
      documentId: latest().documentId, revision: latest().revision,
      liveBlockSignature: latest().liveBlockSignature, target: latest().selectedBlock,
      insert: { ...insert, source: { rowIndex: 0, cellIndex: 0, fieldIndex: 0 } },
    }, imageFile()), 'READ_ONLY');
  });
  describe('optional fields with link fields and link-images', () => {
    const ASSET = 'https://delivery-p1-e1.adobeaemcloud.com/adobe/assets/urn:aaid:aem:1/as/x.jpeg';
    const NEW_SRC = 'https://content.da.live/org/site/.page/new.png';
    const linkImage = (title) => `<a href="${ASSET}" title="${title}" data-edit-as="image">${ASSET}</a>`;
    const cta = '<p><strong><a href="/cta">CTA</a></strong></p>';
    const template = `<table><tr><td colspan="2">slideshow hero</td></tr><tr><td><picture><img src="/t.png" alt="Sample"></picture></td><td><h1>Heading</h1>${cta}</td></tr></table>`;
    const definitions = (html, labels, multi) => {
      const fields = document.createElement('table');
      fields.innerHTML = `<tr><td colspan="2">Fields</td></tr><tr>${labels.map((cell) => `<td>${cell.map((label) => `<p>${label}</p>`).join('')}</td>`).join('')}</tr>`;
      return buildBlockFieldDefinitions({ template: describeBlock({ html }), item: { fields } }, { multi });
    };
    const heroDefinitions = definitions(template, [['Image'], ['Heading', 'CTA']], true);
    const resolve = (itemIndex) => resolveBlockFields(latest().blocks[0], heroDefinitions, { itemIndex });
    const field = (itemIndex, label) => resolve(itemIndex).find((entry) => entry.label === label);
    const hero = (rows) => `<main><div><div class="slideshow-hero">${rows.map((cells) => `<div>${cells.map((cell) => `<div>${cell}</div>`).join('')}</div>`).join('')}</div></div></main>`;
    const cells = () => [...new DOMParser().parseFromString(live, 'text/html').querySelectorAll('.slideshow-hero > div')]
      .map((row) => [...row.children].map((cell) => cell.innerHTML));
    const request = (extra) => ({
      documentId: latest().documentId, revision: latest().revision,
      liveBlockSignature: latest().liveBlockSignature, target: latest().selectedBlock, ...extra,
    });
    const insertInto = (absent, property, value) => apply({
      type: 'insertField', target: { ...latest().selectedBlock, ...absent.insert }, template, source: absent.templateTarget, property, value,
    });

    it('inserts an absent link by URL only with the URL as its text, changes only its URL on edits and removes it when cleared', async () => {
      live = hero([['<picture><img src="/a.png"></picture>', '<h1>Title</h1>']]);
      select();
      await insertInto(field(0, 'CTA'), 'href', '/shop');
      expect(cells()[0][1]).to.equal('<h1>Title</h1><p><strong><a href="/shop">/shop</a></strong></p>');
      const inserted = field(0, 'CTA');
      expect(inserted).to.include({ value: '/shop', href: '/shop', removable: true });
      await apply({ type: 'setLink', target: inserted.target, href: '/new' });
      expect(cells()[0][1]).to.equal('<h1>Title</h1><p><strong><a href="/new">/shop</a></strong></p>');
      await apply({ type: 'removeField', target: field(0, 'CTA').target });
      expect(cells()[0][1]).to.equal('<h1>Title</h1>');
      expect(field(0, 'CTA')).to.include({ absent: true, value: '', href: '' });
    });
    it('inserts an absent link by text only with an empty URL', async () => {
      live = hero([['<picture><img src="/a.png"></picture>', '<h1>Title</h1>']]);
      select();
      await insertInto(field(0, 'CTA'), 'value', 'Shop now');
      expect(cells()[0][1]).to.equal('<h1>Title</h1><p><strong><a href="">Shop now</a></strong></p>');
      expect(field(0, 'CTA')).to.include({ value: 'Shop now', href: '' });
    });
    it('uploads an absent image into an empty item cell and replaces a link-image in another item', async () => {
      live = hero([
        [`<p>${linkImage('Race car')}</p>`, cta.replace('CTA', 'READ MORE')],
        ['', `<h1>Second</h1>${cta}`],
      ]);
      select();
      serveUpload();
      const absent = field(1, 'Image');
      expect(absent).to.include({ absent: true, type: 'image' });
      expect(field(0, 'Image')).to.include({ linkImage: true, readOnly: false, value: ASSET });
      const insert = { target: { ...latest().selectedBlock, ...absent.insert }, template, source: absent.templateTarget };
      const uploaded = await actions.uploadImage(request({ insert }), imageFile());
      await apply({ type: 'insertField', ...insert, property: 'src', value: uploaded.src });
      expect(cells()[1][0]).to.equal(`<picture><img src="${NEW_SRC}" alt=""></picture>`);
      expect(cells()[0][0]).to.equal(`<p>${linkImage('Race car')}</p>`);
      const image = field(0, 'Image');
      const { src } = await actions.uploadImage(request({ target: image.target }), imageFile());
      await apply({ type: 'setImage', target: image.target, src });
      expect(cells()[0][0]).to.equal(`<picture><source srcset="${NEW_SRC}"><source srcset="${NEW_SRC}" media="(min-width: 600px)"><img src="${NEW_SRC}" alt="Race car"></picture>`);
      expect(cells()[1][0]).to.equal(`<picture><img src="${NEW_SRC}" alt=""></picture>`);
      expect(resolve(0).concat(resolve(1)).filter((entry) => entry.type === 'image').map((entry) => [entry.value, !!entry.linkImage]))
        .to.deep.equal([[NEW_SRC, false], [NEW_SRC, false]]);
    });
    it('inserts an absent image modelled on a template link-image as a regular image', async () => {
      const linked = `<table><tr><td colspan="2">slideshow hero</td></tr><tr><td><p>${linkImage('Sample')}</p></td><td><h1>Heading</h1></td></tr></table>`;
      live = hero([['', '<h1>Title</h1>']]);
      select();
      const [absent] = resolveBlockFields(latest().blocks[0], definitions(linked, [['Image'], ['Heading']]));
      expect(absent).to.include({ absent: true, type: 'image' });
      const insert = { target: { ...latest().selectedBlock, ...absent.insert }, template: linked, source: absent.templateTarget };
      serveUpload();
      const { src } = await actions.uploadImage(request({ insert }), imageFile());
      await apply({ type: 'insertField', ...insert, property: 'src', value: src });
      expect(cells()[0][0]).to.equal(`<picture><source srcset="${NEW_SRC}"><source srcset="${NEW_SRC}" media="(min-width: 600px)"><img src="${NEW_SRC}" alt=""></picture>`);
    });
  });
  it('uploads only the asset with authentication and applies its returned URL through guarded replacement', async () => {
    select();
    serveUpload();
    const request = imageRequest();
    const file = imageFile();
    const { src } = await actions.uploadImage(request, file);
    expect(calls).to.have.length(1);
    const [, url, options] = calls[0];
    expect(url).to.match(/^https:\/\/admin\.da\.live\/source\/org\/site\/\.page\/photo-[\da-f-]+\.png$/);
    expect(options.method).to.equal('POST');
    expect(options.body).to.be.instanceOf(FormData);
    const uploaded = options.body.get('data');
    expect(uploaded.name).to.equal(url.split('/').pop());
    expect(uploaded.type).to.equal('image/png');
    expect(await uploaded.text()).to.equal(await file.text());
    expect(live).to.equal(original);
    await apply({ type: 'setImage', target: request.target, src });
    expect(calls[1][0]).to.equal('sendHTML');
    expect(calls[1][2]).to.deep.equal({ replace: true, expected: { html: original, blockIndex: 0 } });
    expect(latest().blocks[0].rows[0].cells[0].fields[3].value).to.equal(src);
    await apply({ type: 'setText', target: target(), value: 'After image replacement' });
    expect(live).to.include(src).and.include('After image replacement').and.include('Keep outside content');
  });
  it('uses the configured API environment, document folder and unique asset names', async () => {
    sdk.context = { path: '/folder/demo.html' };
    actions.dispose();
    actions = createDocumentActions(sdk, {
      admin: 'https://stage-admin.da.live', onSnapshot: (snapshot) => snapshots.push(snapshot),
    });
    select();
    serveUpload();
    await actions.uploadImage(imageRequest(), imageFile());
    await actions.uploadImage(imageRequest(), imageFile());
    expect(calls[0][1]).to.match(/^https:\/\/stage-admin\.da\.live\/source\/org\/site\/folder\/\.demo\/photo-/);
    expect(calls[0][1]).not.to.equal(calls[1][1]);
  });
  it('preserves alt text, picture structure and enclosing links while replacing all old responsive sources', async () => {
    live = original.replace('<picture><img src="/media.png"></picture>',
      '<a href="/destination"><picture><source srcset="/small.png 1x, /large.png 2x" type="image/png" sizes="50vw" media="(min-width: 600px)"><img src="/media.png" srcset="/large.png 2x" sizes="50vw" width="100" height="50" alt="Keep this alt"></picture></a>');
    select();
    await apply({ type: 'setImage', target: target({ fieldIndex: 3 }), src: 'https://content.da.live/new.jpg' });
    const doc = new DOMParser().parseFromString(live, 'text/html');
    const image = doc.querySelector('img');
    expect(image.getAttribute('src')).to.equal('https://content.da.live/new.jpg');
    expect(image.alt).to.equal('Keep this alt');
    expect(image.closest('a').getAttribute('href')).to.equal('/destination');
    for (const attribute of ['srcset', 'sizes', 'width', 'height']) expect(image.hasAttribute(attribute)).to.equal(false);
    const source = doc.querySelector('source');
    expect(source.getAttribute('srcset')).to.equal('https://content.da.live/new.jpg');
    expect(source.getAttribute('media')).to.equal('(min-width: 600px)');
    expect(source.hasAttribute('type')).to.equal(false);
    expect(source.hasAttribute('sizes')).to.equal(false);
  });
  it('rejects invalid, empty, oversized and unsafe filenames before uploading', async () => {
    select();
    const invalid = [
      null, new File([], 'empty.png', { type: 'image/png' }),
      new File(['x'], 'image.webp', { type: 'image/webp' }),
      new File(['x'], 'image.png', { type: 'text/html' }),
      new File(['x'], '../image.png', { type: 'image/png' }),
      new File(['x'], 'image.constructor'),
    ];
    for (const file of invalid) await expectError(actions.uploadImage(imageRequest(), file), 'INVALID_FILE');
    const file = imageFile();
    Object.defineProperty(file, 'size', { value: MAX_IMAGE_BYTES + 1, configurable: true });
    await expectError(actions.uploadImage(imageRequest(), file), 'IMAGE_TOO_LARGE');
    expect(calls).to.have.length(0);
    Object.defineProperty(file, 'size', { value: MAX_IMAGE_BYTES });
    serveUpload();
    expect((await actions.uploadImage(imageRequest(), file)).src).to.include('https://content.da.live/');
  });
  it('surfaces failed uploads and missing or unsafe URLs without sending editor HTML', async () => {
    select();
    serveUpload({}, 403);
    await expectError(actions.uploadImage(imageRequest(), imageFile()), 'UPLOAD_FAILED');
    for (const payload of [{}, { source: { contentUrl: 'data:image/png;base64,a' } }, { source: { contentUrl: '/broken.png' } }, { source: { contentUrl: 'https://' } }]) {
      serveUpload(payload);
      await expectError(actions.uploadImage(imageRequest(), imageFile()), 'INVALID_IMAGE');
    }
    expect(calls.every(([action]) => action === 'daFetch')).to.equal(true);
    serveUpload();
    expect(await actions.uploadImage(imageRequest(), imageFile())).to.have.property('src');
  });
  it('accepts supported image formats and restores availability after network or malformed response failures', async () => {
    select();
    for (const [name, type] of [
      ['photo.JPG', 'image/jpeg'], ['photo.jpeg', 'image/jpeg'],
      ['photo.gif', 'image/gif'], ['photo.svg', 'image/svg+xml'], ['photo.png', ''],
    ]) {
      serveUpload();
      expect(await actions.uploadImage(imageRequest(), new File(['image'], name, { type }))).to.have.property('src');
      expect(calls[calls.length - 1][2].body.get('data').type).to.equal(type || 'image/png');
    }
    for (const fetch of [
      async () => { throw new Error('Network unavailable'); },
      async () => new Response('not JSON'),
    ]) {
      sdk.actions.daFetch = fetch;
      let error;
      try { await actions.uploadImage(imageRequest(), imageFile()); } catch (caught) { error = caught; }
      expect(error).to.be.instanceOf(Error);
      expect(calls.some(([action]) => action === 'sendHTML')).to.equal(false);
    }
    serveUpload();
    expect(await actions.uploadImage(imageRequest(), imageFile())).to.have.property('src');
  });
  it('refuses stale, read-only and non-image upload targets before fetching', async () => {
    select();
    const captured = imageRequest();
    select(0, original.replace('Unique title', 'Changed'));
    await expectError(actions.uploadImage(captured, imageFile()), 'STALE_LIVE');
    select(0, live, false);
    await expectError(actions.uploadImage(imageRequest(), imageFile()), 'READ_ONLY');
    select();
    await expectError(actions.uploadImage({ ...imageRequest(), target: target() }, imageFile()), 'READ_ONLY');
    expect(calls).to.have.length(0);
  });
  it('blocks overlapping operations and rejects changes to the document or selection during upload', async () => {
    select();
    let release;
    sdk.actions.daFetch = () => new Promise((resolve) => { release = resolve; });
    const pending = actions.uploadImage(imageRequest(), imageFile());
    await expectError(actions.uploadImage(imageRequest(), imageFile()), 'BUSY');
    await expectError(apply({ type: 'setText', target: target(), value: 'Overlap' }), 'BUSY');
    select(null);
    release(new Response(JSON.stringify({ source: { contentUrl: 'https://content.da.live/new.png' } })));
    await expectError(pending, 'WRONG_SELECTION');
    select();
    const stale = actions.uploadImage(imageRequest(), imageFile());
    select(0, original.replace('Unique title', 'Collaborator'));
    release(new Response(JSON.stringify({ source: { contentUrl: 'https://content.da.live/new.png' } })));
    await expectError(stale, 'STALE_LIVE');
    const disposed = actions.uploadImage(imageRequest(), imageFile());
    actions.dispose();
    release(new Response(JSON.stringify({ source: { contentUrl: 'https://content.da.live/new.png' } })));
    await expectError(disposed, 'WRONG_DOCUMENT');
    expect(calls).to.have.length(0);
  });
});
