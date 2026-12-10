import { expect } from '@esm-bundle/chai';
import {
  parseVariants, getBlockTableHtml, getBlockFieldTemplate, getBlockVariantOptions,
  getBlockVariantChoices, configureLibrary, loadBlockLibrary, resetBlockLibraryCache,
  getMultiBlockTemplateRow, toLibrarySource,
} from '../../../tools/block-editor/library.js';
import {
  config, getConfig, validateBase, isLocalHost, setAdminEnvironment, ADMIN_URLS,
} from '../../../tools/block-editor/config.js';
import { describeBlock } from '../../../tools/block-editor/document.js';
import { buildBlockFieldDefinitions, resolveBlockFields } from '../../../tools/block-editor/fields.js';

const PROD = 'https://admin.da.live';
const STAGE = 'https://stage-admin.da.live';

async function withConfig(overrides, run) {
  const saved = { ...config };
  Object.assign(config, overrides);
  try {
    return await run();
  } finally {
    Object.keys(config).forEach((key) => { if (!(key in saved)) delete config[key]; });
    Object.assign(config, saved);
  }
}

describe('block editor library sources', () => {
  const context = { org: 'org', site: 'site' };
  const mapped = (path, { contentOrigin = 'https://content.da.live', org = 'org', site = 'site', admin = PROD } = {}) => ({
    url: `${admin}/source/${org}/${site}${path}`,
    contentUrl: `${contentOrigin}/${org}/${site}${path}`,
    authenticated: true,
  });

  [
    ['root-relative paths against the current site', '/docs/library/blocks.json',
      { ...mapped('/docs/library/blocks.json'), fallback: 'https://main--site--org.aem.live/docs/library/blocks.json' }],
    ['root-relative documents with an added .html', '/docs/library/cards',
      { ...mapped('/docs/library/cards.html'), fallback: 'https://main--site--org.aem.live/docs/library/cards' }],
    ['content.da.live URLs against their own site', 'https://content.da.live/acme/web/library/cards',
      { ...mapped('/library/cards.html', { org: 'acme', site: 'web' }), fallback: 'https://content.da.live/acme/web/library/cards' }],
    ['stage-content.da.live URLs with stage content images', 'https://stage-content.da.live/acme/web/library/blocks.json',
      {
        ...mapped('/library/blocks.json', { org: 'acme', site: 'web', contentOrigin: 'https://stage-content.da.live' }),
        fallback: 'https://stage-content.da.live/acme/web/library/blocks.json',
      }],
    ['aem.page URLs without their ref', 'https://feature--web--acme.aem.page/library/cards',
      { ...mapped('/library/cards.html', { org: 'acme', site: 'web' }), fallback: 'https://feature--web--acme.aem.page/library/cards' }],
    ['aem.live .plain.html URLs as .html sources', 'https://main--web--acme.aem.live/library/cards.plain.html',
      { ...mapped('/library/cards.html', { org: 'acme', site: 'web' }), fallback: 'https://main--web--acme.aem.live/library/cards.plain.html' }],
    ['hlx.page URLs keeping their query', 'https://main--web--acme.hlx.page/library/blocks.json?sheet=x#top',
      {
        ...mapped('/library/blocks.json?sheet=x', { org: 'acme', site: 'web' }),
        fallback: 'https://main--web--acme.hlx.page/library/blocks.json?sheet=x#top',
      }],
    ['hlx.live and mixed-case hosts in lowercase', 'https://Main--Web--Acme.hlx.live/library/cards',
      { ...mapped('/library/cards.html', { org: 'acme', site: 'web' }), fallback: 'https://Main--Web--Acme.hlx.live/library/cards' }],
    ['mixed-case DA content paths in lowercase', 'https://content.da.live/Acme/Web/library/cards.html',
      { ...mapped('/library/cards.html', { org: 'acme', site: 'web' }), fallback: 'https://content.da.live/Acme/Web/library/cards.html' }],
    ['admin source URLs as they are', 'https://admin.da.live/source/acme/web/library/blocks.json',
      { ...mapped('/library/blocks.json', { org: 'acme', site: 'web' }), fallback: null }],
  ].forEach(([label, input, expected]) => {
    it(`maps ${label}`, () => withConfig({ admin: PROD, ref: 'main' }, () => {
      expect(toLibrarySource(input, context)).to.deep.equal(expected);
    }));
  });

  [
    'https://library.example.com/library/blocks.json',
    'https://content.da.live.example.com/org/site/blocks.json',
    'https://other.content.da.live/org/site/blocks.json',
    'https://content.da.live/org',
    'https://main--site--org.aem.live.example.com/blocks.json',
    'https://site--org.aem.live/blocks.json',
    'https://admin.da.live/config/org/site',
    'https://admin.da.live.example.com/source/org/site/blocks.json',
    'http://admin.da.live/source/org/site/blocks.json',
    'https://admin.da.live:8443/source/org/site/blocks.json',
  ].forEach((input) => {
    it(`fetches ${input} directly without credentials`, () => withConfig({ admin: PROD, ref: 'main' }, () => {
      expect(toLibrarySource(input, context)).to.deep.equal({
        url: input, contentUrl: input, authenticated: false, fallback: null,
      });
    }));
  });

  ['//library.example.com/library/cards', './cards', 'library/blocks.json'].forEach((input) => {
    it(`resolves ${input} against the current page and fetches it directly`, () => withConfig({ admin: PROD, ref: 'main' }, () => {
      const url = new URL(input, window.location.href).href;
      expect(toLibrarySource(input, context)).to.deep.equal({
        url, contentUrl: url, authenticated: false, fallback: null,
      });
    }));
  });

  it('uses the stage admin and stage content for the stage environment', () => withConfig({ admin: STAGE, ref: 'main' }, () => {
    expect(toLibrarySource('/docs/library/cards', context)).to.deep.equal({
      ...mapped('/docs/library/cards.html', { admin: STAGE, contentOrigin: 'https://stage-content.da.live' }),
      fallback: 'https://main--site--org.aem.live/docs/library/cards',
    });
    expect(toLibrarySource('https://admin.da.live/source/org/site/blocks.json', context)).to.deep.equal({
      ...mapped('/blocks.json', { admin: STAGE, contentOrigin: 'https://stage-content.da.live' }),
      fallback: null,
    });
  }));

  it('falls back to the current ref for root-relative paths', () => withConfig({ admin: PROD, ref: 'feature' }, () => {
    expect(toLibrarySource('/blocks.json', { org: 'Org', site: 'Site' }).fallback)
      .to.equal('https://feature--site--org.aem.live/blocks.json');
  }));

  it('loads root-relative paths from the local server for the local ref', () => withConfig({ admin: PROD, ref: 'local', live: 'http://localhost:3000' }, () => {
    expect(toLibrarySource('/docs/library/cards', context)).to.deep.equal({
      url: 'http://localhost:3000/docs/library/cards',
      contentUrl: 'http://localhost:3000/docs/library/cards',
      authenticated: false,
      fallback: null,
    });
  }));
});

describe('block editor library loading', () => {
  let originalFetch;
  let requests;

  const template = (image = './media_1.png') => `<main><div><div class="cards"><div><div><img src="${image}"></div></div></div></div></main>`;
  const setup = ({
    path, entry, daResponse, fetchResponse,
  }) => {
    window.fetch = async (url, options) => {
      const authorization = new Headers(options?.headers).get('Authorization');
      requests.push(['fetch', url]);
      if (authorization) throw new Error('Direct fetches must not receive Authorization.');
      return fetchResponse(url);
    };
    configureLibrary({
      getEditorConfig: async () => ({ configs: [{ library: { data: [{ title: 'Blocks', path }] } }] }),
      daFetch: async (url, options) => {
        requests.push(['daFetch', url, options]);
        if (new URL(url).origin !== config.admin) throw new Error(`Unexpected daFetch: ${url}`);
        return daResponse(url, entry);
      },
    });
  };

  beforeEach(() => {
    originalFetch = window.fetch;
    requests = [];
    resetBlockLibraryCache();
  });
  afterEach(() => {
    window.fetch = originalFetch;
    configureLibrary(undefined);
    resetBlockLibraryCache();
  });

  it('loads root-relative indexes and templates from the site DA source', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    setup({
      path: '/docs/library/blocks.json',
      entry: '/docs/library/blocks/cards',
      daResponse: (url, entry) => (url.endsWith('.json')
        ? Response.json({ data: [{ name: 'Cards', path: entry }] }) : new Response(template('./images/card.png'))),
      fetchResponse: () => { throw new Error('Unexpected direct fetch'); },
    });
    const loaded = await loadBlockLibrary('org', 'site');
    expect(requests).to.deep.equal([
      ['daFetch', `${PROD}/source/org/site/docs/library/blocks.json`, { noRedirect: true }],
      ['daFetch', `${PROD}/source/org/site/docs/library/blocks/cards.html`, { noRedirect: true }],
    ]);
    expect(loaded.ext.sources).to.deep.equal(['https://content.da.live/org/site/docs/library/blocks.json']);
    expect(loaded.blocks[0].path).to.equal('https://content.da.live/org/site/docs/library/blocks/cards.html');
    const [item] = await loaded.blocks[0].loadVariants;
    expect(item.dom.querySelector('img').src)
      .to.equal('https://content.da.live/org/site/docs/library/blocks/images/card.png');
  }));

  it('falls back to the site aem.live content for missing root-relative sources', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    setup({
      path: '/docs/library/blocks.json',
      entry: '/docs/library/blocks/cards',
      daResponse: () => new Response('', { status: 404 }),
      fetchResponse: (url) => (url.endsWith('.json')
        ? Response.json({ data: [{ name: 'Cards', path: '/docs/library/blocks/cards' }] }) : new Response(template())),
    });
    const loaded = await loadBlockLibrary('org', 'site');
    expect(requests).to.deep.equal([
      ['daFetch', `${PROD}/source/org/site/docs/library/blocks.json`, { noRedirect: true }],
      ['fetch', 'https://main--site--org.aem.live/docs/library/blocks.json'],
      ['daFetch', `${PROD}/source/org/site/docs/library/blocks/cards.html`, { noRedirect: true }],
      ['fetch', 'https://main--site--org.aem.live/docs/library/blocks/cards.plain.html'],
    ]);
    expect(loaded.ext.sources).to.deep.equal(['https://main--site--org.aem.live/docs/library/blocks.json']);
    expect(loaded.blocks[0].path).to.equal('https://main--site--org.aem.live/docs/library/blocks/cards');
    const [item] = await loaded.blocks[0].loadVariants;
    expect(item.dom.querySelector('img').src).to.equal('https://main--site--org.aem.live/media_1.png');
  }));

  it('falls back to the original AEM URL for missing AEM sources', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    setup({
      path: 'https://main--web--acme.aem.page/library/blocks.json',
      entry: 'https://main--web--acme.aem.page/library/cards',
      daResponse: (url, entry) => (url.endsWith('.json')
        ? Response.json({ data: [{ name: 'Cards', path: entry }] }) : new Response('', { status: 404 })),
      fetchResponse: () => new Response(template()),
    });
    const loaded = await loadBlockLibrary('org', 'site');
    const [item] = await loaded.blocks[0].loadVariants;
    expect(requests).to.deep.equal([
      ['daFetch', `${PROD}/source/acme/web/library/blocks.json`, { noRedirect: true }],
      ['daFetch', `${PROD}/source/acme/web/library/cards.html`, { noRedirect: true }],
      ['fetch', 'https://main--web--acme.aem.page/library/cards.plain.html'],
    ]);
    expect(loaded.ext.sources).to.deep.equal(['https://content.da.live/acme/web/library/blocks.json']);
    expect(loaded.blocks[0].path).to.equal('https://main--web--acme.aem.page/library/cards');
    expect(item.dom.querySelector('img').src).to.equal('https://main--web--acme.aem.page/media_1.png');
  }));

  it('does not fall back for source errors other than 404', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    setup({
      path: 'https://content.da.live/org/site/blocks.json',
      daResponse: () => new Response('', { status: 403 }),
      fetchResponse: () => { throw new Error('Unexpected direct fetch'); },
    });
    let error;
    try { await loadBlockLibrary('org', 'site'); } catch (caught) { error = caught; }
    expect(error.message).to.include('403');
    expect(requests).to.have.length(1);
  }));

  it('loads stage DA sources and resolves images against stage content', () => withConfig({ admin: STAGE, ref: 'main' }, async () => {
    setup({
      path: 'https://content.da.live/org/site/blocks.json',
      entry: '/docs/library/cards',
      daResponse: (url, entry) => (url.endsWith('.json')
        ? Response.json({ data: [{ name: 'Cards', path: entry }] }) : new Response(template('./images/card.png'))),
      fetchResponse: () => { throw new Error('Unexpected direct fetch'); },
    });
    const loaded = await loadBlockLibrary('org', 'site');
    const [item] = await loaded.blocks[0].loadVariants;
    expect(requests.map(([, url]) => url)).to.deep.equal([
      `${STAGE}/source/org/site/blocks.json`, `${STAGE}/source/org/site/docs/library/cards.html`,
    ]);
    expect(item.dom.querySelector('img').src).to.equal('https://stage-content.da.live/org/site/docs/library/images/card.png');
  }));

  it('loads root-relative local paths from the local server without credentials', () => withConfig({ ref: 'local' }, async () => {
    const base = config.live;
    setup({
      path: '/docs/library/blocks.json',
      daResponse: () => { throw new Error('Local libraries must not use daFetch.'); },
      fetchResponse: (url) => (url.endsWith('.json')
        ? Response.json({ data: [{ name: 'Cards', path: '/docs/library/cards' }] }) : new Response(template())),
    });
    const loaded = await loadBlockLibrary('org', 'site');
    const [item] = await loaded.blocks[0].loadVariants;
    expect(requests).to.deep.equal([
      ['fetch', `${base}/docs/library/blocks.json`], ['fetch', `${base}/docs/library/cards`],
    ]);
    expect(loaded.ext.sources).to.deep.equal([`${base}/docs/library/blocks.json`]);
    expect(item.dom.querySelector('img').src).to.equal(`${new URL(base).origin}/media_1.png`);
  }));

  it('loads custom domain indexes and templates directly', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    setup({
      path: 'https://library.example.com/library/blocks.json',
      daResponse: () => { throw new Error('Custom domains must not use daFetch.'); },
      fetchResponse: (url) => (url.endsWith('.json')
        ? Response.json({ data: [{ name: 'Cards', path: 'https://library.example.com/library/cards' }] }) : new Response(template())),
    });
    const loaded = await loadBlockLibrary('org', 'site');
    const [item] = await loaded.blocks[0].loadVariants;
    expect(requests).to.deep.equal([
      ['fetch', 'https://library.example.com/library/blocks.json'],
      ['fetch', 'https://library.example.com/library/cards'],
    ]);
    expect(item.dom.querySelector('img').src).to.equal('https://library.example.com/media_1.png');
  }));

  it('loads protocol- and document-relative indexes and templates directly', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    const index = new URL('//library.example.com/library/blocks.json', window.location.href).href;
    const cards = new URL('./cards', window.location.href).href;
    setup({
      path: '//library.example.com/library/blocks.json',
      daResponse: () => { throw new Error('Relative sources must not use daFetch.'); },
      fetchResponse: (url) => (url === index
        ? Response.json({ data: [{ name: 'Cards', path: './cards' }] }) : new Response(template())),
    });
    const loaded = await loadBlockLibrary('org', 'site');
    const items = await loaded.blocks[0].loadVariants;
    expect(requests).to.deep.equal([['fetch', index], ['fetch', cards]]);
    expect(loaded.blocks.map((block) => block.path)).to.deep.equal([cards]);
    expect(items).to.have.length(1);
  }));

  it('does not authenticate other origins or DA lookalikes', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    const sources = [
      'https://content.da.live.example.com', 'https://other.content.da.live',
      'https://admin.da.live.example.com/source/org/site', 'http://admin.da.live/source/org/site',
      'https://admin.da.live:8443/source/org/site', 'https://stage-admin.da.live.example.com/source/org/site',
      'https://library.example.com', 'https://main--site--org.aem.live.example.com', window.location.origin,
    ].map((origin) => `${origin}/library/blocks.json`);
    setup({
      path: sources.join(','),
      daResponse: () => { throw new Error('Only the configured admin origin may receive Authorization.'); },
      fetchResponse: () => Response.json({ data: [] }),
    });
    await loadBlockLibrary('org', 'site');
    expect(requests).to.deep.equal(sources.map((url) => ['fetch', url]));
  }));
});

describe('block editor library parsing', () => {
  it('preserves original templates, metadata labels, and variant headers', () => {
    const [item] = parseVariants(`<main><div><h2>Cards Display</h2>
      <div class="cards compact"><div><div><h3>Original</h3><p>Text</p></div></div></div>
      <div class="library-metadata"><div><div>fields</div><div><table>
      <tr><td>Fields</td></tr><tr><td><p>Title</p><p>Body</p></td></tr>
      </table></div></div><div><div>description</div><div>Keep me</div></div></div>
      </div></main>`, 'https://example.com/library');
    expect(item.name).to.equal('Cards Display');
    expect(item.dom.rows[0].textContent).to.equal('cards (compact)');
    expect(item.dom.rows[1].cells[0].innerHTML).to.equal('<h3>Original</h3><p>Text</p>');
    expect(item.fields.rows[1].textContent).to.equal('TitleBody');
    expect(item.description).to.equal('Keep me');
    expect(item.dom.querySelector('.library-metadata')).to.equal(null);
  });
  it('pads only the final cell of a short row', () => {
    const block = document.createElement('div');
    block.className = 'example';
    block.innerHTML = '<div><div>A</div><div>B</div><div>C</div></div><div><div>D</div><div>E</div></div>';
    const table = getBlockTableHtml(block);
    expect(table.rows[2].cells[0].colSpan).to.equal(1);
    expect(table.rows[2].cells[1].colSpan).to.equal(2);
  });
  it('matches host-normalized original table descriptors, not DOM heuristics', async () => {
    const [item] = parseVariants('<main><div><div class="cards compact"><div><div>Text</div></div></div></div></main>', 'https://example.com/library');
    let request;
    const blocks = [{ path: '/library/cards', loadVariants: Promise.resolve([item]) }];
    const matched = await getBlockFieldTemplate(blocks, 'Cards', 'compact', {
      describeBlock: async (args) => { request = args; return { name: 'cards', variant: 'compact', rows: [] }; },
    });
    expect(request.html).to.equal(item.dom.outerHTML);
    expect(matched.path).to.equal('/library/cards');
    expect(await getBlockVariantOptions(blocks, 'cards')).to.deep.equal(['compact']);
  });
  it('resolves fields for a grouped variant without losing its section metadata', async () => {
    const items = parseVariants(`<main><div>
      <div class="columns"><div><div>Default</div></div></div>
      <div class="library-container-start"></div>
      <div class="columns boostmobile"><div><div>
        <h3>Headline</h3><p>Display</p><p>Price</p><p><a href="/shop">Shop</a></p><p>Disclaimer</p>
      </div><div><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></div></div></div>
      <div class="library-metadata"><div><div>fields</div><div><table>
        <tr><td colspan="2">Fields</td></tr>
        <tr><td><p>headline</p><p>display feature</p><p>price</p><p>cta link</p><p>disclaimer</p></td>
        <td>product image</td></tr>
      </table></div></div></div>
      <div class="section-metadata"><div><div>background</div><div>orange</div></div></div>
      <div class="library-container-end"></div>
      </div></main>`, 'https://example.com/library');
    const group = items[1];
    const original = group.dom.outerHTML;
    const matched = await getBlockFieldTemplate([{
      path: '/library/columns', loadVariants: Promise.resolve(items),
    }], 'columns', 'boostmobile', { describeBlock: async (args) => describeBlock(args) });
    expect(matched.path).to.equal('/library/columns');
    expect(matched.item.fields).to.equal(group.fields);
    expect(matched.item.dom.rows[0].textContent).to.equal('columns (boostmobile)');
    const fields = resolveBlockFields(matched.template, buildBlockFieldDefinitions(matched));
    expect(fields.map((field) => field.label)).to.deep.equal([
      'headline', 'display feature', 'price', 'cta link', 'disclaimer', 'product image',
    ]);
    expect(fields.every((field) => !field.error && field.target)).to.equal(true);
    expect(group.dom.outerHTML).to.equal(original);
    expect(group.dom.lastElementChild.rows[0].textContent).to.equal('section-metadata');
  });
  it('does not match nested content tables as grouped block templates', async () => {
    const items = parseVariants(`<main><div>
      <div class="library-container-start"></div>
      <div class="columns"><div><div><table>
        <tr><td>cards (compact)</td></tr><tr><td>Nested content</td></tr>
      </table></div></div></div>
      <div class="library-container-end"></div>
      </div></main>`, 'https://example.com/library');
    const matched = await getBlockFieldTemplate([{
      path: '/library/columns', loadVariants: Promise.resolve(items),
    }], 'cards', 'compact', { describeBlock: async (args) => describeBlock(args) });
    expect(matched).to.equal(null);
  });
  const fieldsMetadata = (rows) => `<div class="library-metadata"><div><div>fields</div><div><table>
    <tr><td>Fields</td></tr>${rows.map((row) => `<tr><td>${row}</td></tr>`).join('')}
  </table></div></div></div>`;
  const picture = '<picture><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></picture>';
  const describer = { describeBlock: async (args) => describeBlock(args) };

  it('prefers a duplicate template with fields over an earlier one without fields', async () => {
    const example = parseVariants(`<main><div>
      <div class="library-container-start"></div>
      <div class="accordion"><div><div>Question</div></div></div>
      <div class="cards"><div><div>Example card</div></div></div>
      <div class="library-container-end"></div>
      </div></main>`, 'https://example.com/library/accordion');
    const configured = parseVariants(`<main><div>
      <div class="cards"><div><div>Card title</div></div></div>
      ${fieldsMetadata(['Title'])}
      </div></main>`, 'https://example.com/library/cards');
    const matched = await getBlockFieldTemplate([
      { path: '/library/accordion', loadVariants: Promise.resolve(example) },
      { path: '/library/cards', loadVariants: Promise.resolve(configured) },
    ], 'cards', '', describer);
    expect(matched.path).to.equal('/library/cards');
    expect(buildBlockFieldDefinitions(matched).map((field) => field.label)).to.deep.equal(['Title']);
  });
  it('prefers the duplicate template whose fields fit the selected block', async () => {
    const items = parseVariants(`<main><div>
      <div class="content"><div><div><p>Video title</p><p><a href="https://example.com/v.mp4">Video</a></p></div></div></div>
      ${fieldsMetadata(['<p>Title</p><p>Video</p>'])}
      <div class="content"><div><div><p>Image title</p>${picture}</div></div></div>
      ${fieldsMetadata(['<p>Title</p><p>Image</p>'])}
      </div></main>`, 'https://example.com/library/content');
    const blocks = [{ path: '/library/content', loadVariants: Promise.resolve(items) }];
    const block = describeBlock({
      html: `<table><tr><td>content</td></tr><tr><td><p>Page title</p>${picture}</td></tr></table>`,
    });
    const matched = await getBlockFieldTemplate(blocks, 'content', '', describer, { block });
    const fields = resolveBlockFields(block, buildBlockFieldDefinitions(matched));
    expect(fields.map((field) => field.label)).to.deep.equal(['Title', 'Image']);
    expect(fields.every((field) => !field.error)).to.equal(true);
  });
  describe('optional field template ranking', () => {
    const ASSET = 'https://delivery-p1-e1.adobeaemcloud.com/adobe/assets/urn:aaid:aem:1/as/x.jpeg';
    const heroMetadata = (labels) => `<div class="library-metadata"><div><div>fields</div><div><table>
      <tr><td colspan="2">Fields</td></tr><tr><td><p>Image</p></td><td>${labels}</td></tr>
    </table></div></div></div>`;
    const full = (path) => ({
      path,
      loadVariants: Promise.resolve(parseVariants(`<main><div>
        <div class="slideshow-hero"><div><div>${picture}</div><div><h1>Heading</h1><p>Subheading</p><p><strong><a href="/cta">CTA</a></strong></p></div></div></div>
        ${heroMetadata('<p>Heading</p><p>Subheading</p><p>CTA</p>')}
      </div></main>`, `https://example.com${path}`)),
    });
    const short = (path) => ({
      path,
      loadVariants: Promise.resolve(parseVariants(`<main><div>
        <div class="slideshow-hero"><div><div>${picture}</div><div><h1>Heading</h1></div></div></div>
        ${heroMetadata('<p>Heading</p>')}
      </div></main>`, `https://example.com${path}`)),
    });
    const item = (content) => describeBlock({
      html: `<table><tr><td colspan="2">slideshow-hero</td></tr><tr><td><p><a href="${ASSET}" data-edit-as="image">${ASSET}</a></p></td><td>${content}</td></tr></table>`,
    });
    const pick = (blocks, block) => getBlockFieldTemplate(blocks, 'slideshow hero', '', describer, { block, multi: true });
    const orders = [['/full', '/short'], ['/short', '/full']];

    orders.forEach(([first, second]) => it(`prefers an exact fit over a partial fit (${first} first)`, async () => {
      const blocks = [first, second].map((path) => (path === '/full' ? full(path) : short(path)));
      const exactShort = await pick(blocks, item('<h1>CHRISTOPHER BELL</h1>'));
      expect(exactShort.path).to.equal('/short');
      const exactFull = await pick(blocks, item('<h1>A</h1><p>B</p><p><strong><a href="/c">C</a></strong></p>'));
      expect(exactFull.path).to.equal('/full');
    }));
    orders.forEach(([first, second]) => it(`prefers an in-order partial fit over a positional fit of another kind (${first} first)`, async () => {
      const blocks = [first, second].map((path) => (path === '/full' ? full(path) : short(path)));
      const matched = await pick(blocks, item('<p><strong><a href="/more">READ MORE</a></strong></p>'));
      expect(matched.path).to.equal('/full');
      const fields = resolveBlockFields(item('<p><strong><a href="/more">READ MORE</a></strong></p>'),
        buildBlockFieldDefinitions(matched, { multi: true }));
      expect(fields.map((field) => [field.label, !!field.absent, field.error])).to.deep.equal([
        ['Image', false, ''], ['Heading', true, ''], ['Subheading', true, ''], ['CTA', false, ''],
      ]);
    }));
    it('still prefers a partial fit over a template that does not fit', async () => {
      const mismatch = {
        path: '/list',
        loadVariants: Promise.resolve(parseVariants(`<main><div>
          <div class="slideshow-hero"><div><div>${picture}</div><div><ul><li>One</li></ul></div></div></div>
          ${heroMetadata('<p>List</p>')}
        </div></main>`, 'https://example.com/list')),
      };
      const matched = await pick([mismatch, full('/full')], item('<h1>Only heading</h1>'));
      expect(matched.path).to.equal('/full');
    });
  });
  for (const partial of [false, true]) {
    it(`checks ${partial ? 'partly' : 'fully'} ignored fields when ranking duplicates`, async () => {
      const title = partial ? '<p>Title</p>' : '';
      const entries = [
        ['example', picture, null],
        ['hidden', `${title}<p>Hidden text</p>`, `${title}<p>IGNORE</p>`],
        ['image', `${title}${picture}`, `${title}<p>Image</p>`],
      ];
      const blocks = entries.map(([path, content, labels]) => ({
        path: `/library/${path}`,
        loadVariants: Promise.resolve(parseVariants(`<main><div>
          <div class="content"><div><div>${content}</div></div></div>
          ${labels ? fieldsMetadata([labels]) : ''}
        </div></main>`, `https://example.com/library/${path}`)),
      }));
      const block = describeBlock({ html: `<table><tr><td>content</td></tr><tr><td>${title}${picture}</td></tr></table>` });
      const selected = await getBlockFieldTemplate(blocks, 'content', '', describer, { block });
      expect(selected.path).to.equal('/library/image');
      expect(buildBlockFieldDefinitions(selected).map((field) => field.label))
        .to.deep.equal(partial ? ['Title', 'Image'] : ['Image']);
      const hidden = describeBlock({ html: `<table><tr><td>content</td></tr><tr><td>${title}<p>Hidden text</p></td></tr></table>` });
      const ignored = await getBlockFieldTemplate(blocks, 'content', '', describer, { block: hidden });
      expect(ignored.path).to.equal('/library/hidden');
      expect(buildBlockFieldDefinitions(ignored)).to.have.length(partial ? 1 : 0);
    });
  }
  it('fits an empty fields table only to a block without content rows', async () => {
    const items = parseVariants(`<main><div>
      <h2>All News</h2>
      <div class="page-grid"></div>
      ${fieldsMetadata([])}
      <div class="page-grid"><div><div><p>Grid title</p></div></div></div>
      ${fieldsMetadata(['Title'])}
      </div></main>`, 'https://example.com/library/page-grid');
    const blocks = [{ path: '/library/page-grid', loadVariants: Promise.resolve(items) }];
    const block = describeBlock({ html: '<table><tr><td>page-grid</td></tr><tr><td><p>Page title</p></td></tr></table>' });
    const filled = await getBlockFieldTemplate(blocks, 'page-grid', '', describer, { block });
    expect(filled.template.rows).to.have.length(1);
    expect(buildBlockFieldDefinitions(filled).map((field) => field.label)).to.deep.equal(['Title']);
    const empty = describeBlock({ html: '<table><tr><td>page-grid</td></tr></table>' });
    const matched = await getBlockFieldTemplate(blocks, 'page-grid', '', describer, { block: empty });
    expect(matched.template.rows).to.have.length(0);
    expect(buildBlockFieldDefinitions(matched)).to.deep.equal([]);
  });
  it('keeps the first matching template when no candidate has fields', async () => {
    const items = parseVariants(`<main><div>
      <div class="cards"><div><div>First</div></div></div>
      <div class="cards"><div><div>Second</div></div></div>
      </div></main>`, 'https://example.com/library/cards');
    const matched = await getBlockFieldTemplate([
      { path: '/library/cards', loadVariants: Promise.resolve(items) },
    ], 'cards', '', describer);
    expect(matched.item).to.include({ name: 'cards' });
    expect(matched.template.rows[0].cells[0].fields[0].value).to.equal('First');
  });
  it('associates preceding and nested metadata', () => {
    const source = `<main><div><h2>Display</h2><div class="library-metadata">
      <div><div>description</div><div>Description</div></div></div>
      <div class="cards"><div><div>Text</div></div></div></div></main>`;
    const [item] = parseVariants(source, 'https://example.com/library');
    expect(item.name).to.equal('Display');
    expect(item.description).to.equal('Description');
  });
  it('uses library display labels without writing them as source variants', async () => {
    const items = parseVariants(`<main><div><h2>Hero (Text Start)</h2>
      <div class="hero left"><div><div>Title</div></div></div></div></main>`,
    'https://example.com/library');
    const choices = await getBlockVariantChoices([{ loadVariants: Promise.resolve(items) }], 'hero');
    expect(choices).to.deep.equal([{ value: 'left', label: 'Text Start' }]);
  });
});

describe('block editor grouped library templates', () => {
  const source = `<main><div>
    <h2>Slideshow (Dark)</h2>
    <div class="library-container-start"></div>
    <div class="slideshow dark"><div><div>Dark slide</div></div></div>
    <div class="section-metadata"><div><div>style</div><div>dark</div></div></div>
    <div class="library-container-end"></div>
    <h2>Slideshow (Light)</h2>
    <div class="library-container-start"></div>
    <div class="slideshow light"><div><div>Light slide</div></div></div>
    <div class="cards compact"><div><div>Card</div></div></div>
    <div class="library-container-end"></div>
    </div></main>`;
  const items = () => parseVariants(source, 'https://example.com/library/slideshow');

  afterEach(() => {
    configureLibrary(undefined);
    resetBlockLibraryCache();
  });

  it('offers variants of blocks inside container groups', async () => {
    const blocks = [{ loadVariants: Promise.resolve(items()) }];
    expect(await getBlockVariantChoices(blocks, 'slideshow')).to.deep.equal([
      { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' },
    ]);
    expect(await getBlockVariantOptions(blocks, 'slideshow')).to.deep.equal(['dark', 'light']);
    expect(await getBlockVariantChoices(blocks, 'cards')).to.deep.equal([{ value: 'compact', label: 'compact' }]);
    expect(await getBlockVariantOptions(blocks, 'cards')).to.deep.equal(['compact']);
  });

  it('uses the first matching grouped block as the multi-item template row', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    const index = 'https://content.da.live/org/site/blocks.json';
    const template = 'https://content.da.live/org/site/library/slideshow';
    configureLibrary({
      getEditorConfig: async () => ({ configs: [{ library: { data: [{ title: 'Blocks', path: index }] } }] }),
      daFetch: async (url) => (url === `${PROD}/source/org/site/blocks.json`
        ? Response.json({ data: [{ name: 'Slideshow', path: template }] }) : new Response(source)),
    });
    expect((await getMultiBlockTemplateRow('org', 'site', 'slideshow')).textContent).to.equal('Dark slide');
    expect((await getMultiBlockTemplateRow('org', 'site', 'cards')).textContent).to.equal('Card');
  }));
});

describe('block editor library template images', () => {
  afterEach(() => {
    configureLibrary(undefined);
    resetBlockLibraryCache();
  });

  for (const input of ['/docs/library/cards', 'https://content.da.live/org/site/docs/library/cards', 'https://main--site--org.aem.page/docs/library/cards']) {
    it(`resolves DA template images for ${input} against the template document`, () => withConfig({ admin: PROD }, async () => {
      configureLibrary({
        getEditorConfig: async () => ({ configs: [{ library: { data: [{ title: 'Blocks', path: '/blocks.json' }] } }] }),
        daFetch: async (url) => (url.endsWith('.json')
          ? Response.json({ data: [{ name: 'Cards', path: input }] })
          : new Response(`<main><div><div class="cards"><div>
            <div><img src="./media_1.png"></div><div><img src="./images/nested/card.png"></div>
            <div><img src="../shared/icon.png"></div><div><img src="/docs/icons/logo.png"></div>
            <div><img src="/org/site/docs/icons/mark.png"></div></div></div></div></main>`)),
      });
      const row = await getMultiBlockTemplateRow('org', 'site', 'cards');
      expect([...row.querySelectorAll('img')].map((image) => image.getAttribute('src'))).to.deep.equal([
        './media_1.png',
        'https://content.da.live/org/site/docs/library/images/nested/card.png',
        'https://content.da.live/org/site/docs/shared/icon.png',
        'https://content.da.live/org/site/docs/icons/logo.png',
        'https://content.da.live/org/site/docs/icons/mark.png',
      ]);
    }));
  }

  const daTemplate = (images) => `<main><div><div class="cards"><div>${images.map((image) => `<div>${image}</div>`).join('')}</div></div></div></main>`;
  const libraryRow = (path, html) => {
    configureLibrary({
      getEditorConfig: async () => ({ configs: [{ library: { data: [{ title: 'Blocks', path: '/blocks.json' }] } }] }),
      daFetch: async (url) => (url.endsWith('.json')
        ? Response.json({ data: [{ name: 'Cards', path }] }) : new Response(html)),
    });
    return getMultiBlockTemplateRow('org', 'site', 'cards');
  };

  it('resolves DA images against their stored DA content host', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    const row = await libraryRow('/docs/library/cards', daTemplate([
      '<img src="/docs/media/hero.png" data-da-img-host="stage-content.da.live">',
      '<img src="./images/card.png" data-da-img-host="stage-content.da.live">',
      '<img src="/docs/media/logo.png" data-da-img-host="content.da.live">',
      '<img src="/docs/media/icon.png" data-da-img-host="evil.example.com">',
    ]));
    const images = [...row.querySelectorAll('img')];
    expect(images.map((image) => image.getAttribute('src'))).to.deep.equal([
      'https://stage-content.da.live/org/site/docs/media/hero.png',
      'https://stage-content.da.live/org/site/docs/library/images/card.png',
      'https://content.da.live/org/site/docs/media/logo.png',
      'https://content.da.live/org/site/docs/media/icon.png',
    ]);
    expect(images.some((image) => image.hasAttribute('data-da-img-host'))).to.equal(false);
  }));

  it('keeps same-site DA media bus images for the current site', () => withConfig({ admin: PROD, ref: 'main' }, async () => {
    const row = await libraryRow('https://content.da.live/Org/Site/docs/library/cards', daTemplate([
      '<img src="./media_1.png">', '<img src="./images/card.png">',
    ]));
    expect([...row.querySelectorAll('img')].map((image) => image.getAttribute('src'))).to.deep.equal([
      './media_1.png',
      'https://content.da.live/org/site/docs/library/images/card.png',
    ]);
  }));

  it('resolves cross-site DA media bus images against the source site AEM origin', () => withConfig({ admin: PROD, ref: 'feature' }, async () => {
    const row = await libraryRow('https://content.da.live/acme/web/library/cards', daTemplate([
      '<img src="./media_1.png?width=750#x">', '<img src="./images/card.png">',
    ]));
    expect([...row.querySelectorAll('img')].map((image) => image.getAttribute('src'))).to.deep.equal([
      'https://feature--web--acme.aem.page/media_1.png?width=750#x',
      'https://content.da.live/acme/web/library/images/card.png',
    ]);
  }));

  it('keeps AEM media bus images at the site root', () => {
    const [item] = parseVariants('<main><div><div class="cards"><div><div><img src="./media_1.png"></div></div></div></div></main>', 'https://main--site--org.aem.page/docs/library/cards.plain.html');
    expect(item.dom.querySelector('img').src).to.equal('https://main--site--org.aem.page/media_1.png');
  });

  it('resolves stage DA content images against the template document', () => {
    const [item] = parseVariants('<main><div><div class="cards"><div><div><img src="../media_1.png"></div></div></div></div></main>', 'https://stage-content.da.live/org/site/docs/library/cards.html');
    expect(item.dom.querySelector('img').src).to.equal('https://stage-content.da.live/org/site/docs/media_1.png');
  });
});

describe('block editor configuration', () => {
  it('limits local controls to loopback hostnames', () => {
    ['localhost', '127.0.0.1', '[::1]', '::1'].forEach((hostname) => {
      expect(isLocalHost(hostname)).to.equal(true);
    });
    ['da.live', 'localhost.example.com', 'example.com', 'stage--site.aem.live'].forEach((hostname) => {
      expect(isLocalHost(hostname)).to.equal(false);
    });
  });
  it('reloads the local extension with the chosen admin while preserving its URL state', () => {
    for (const admin of Object.values(ADMIN_URLS)) {
      let assigned;
      const location = {
        href: 'http://localhost:3001/tools/block-editor/block-editor.html?ref=local&library=http%3A%2F%2Flocalhost%3A3001%2Flibrary.json&admin=https%3A%2F%2Fcustom.example#selection',
        assign: (href) => { assigned = new URL(href); },
      };
      setAdminEnvironment(admin, location);
      expect(assigned.origin).to.equal('http://localhost:3001');
      expect(assigned.pathname).to.equal('/tools/block-editor/block-editor.html');
      expect(assigned.searchParams.get('ref')).to.equal('local');
      expect(assigned.searchParams.get('library')).to.equal('http://localhost:3001/library.json');
      expect(assigned.hash).to.equal('#selection');
      expect(getConfig(assigned.search, assigned.hostname).admin).to.equal(admin);
    }
  });
  it('rejects environment switches outside localhost and unsupported admin URLs', () => {
    const location = {
      href: 'https://extension.example/tools/block-editor/block-editor.html',
      assign: () => { throw new Error('Unexpected navigation'); },
    };
    expect(() => setAdminEnvironment(ADMIN_URLS.prod, location)).to.throw('requires a local host');
    location.href = 'http://localhost:3001/tools/block-editor/block-editor.html';
    expect(() => setAdminEnvironment('https://custom.example', location)).to.throw('stage or prod');
  });
  it('defaults to the main library and staging admin on localhost', () => {
    expect(getConfig('', 'localhost')).to.deep.equal({
      live: 'https://da.live', ref: 'main',
      admin: 'https://stage-admin.da.live',
    });
  });
  it('uses staging for loopback hosts and production elsewhere', () => {
    ['localhost', '127.0.0.1', '[::1]', '::1'].forEach((hostname) => {
      expect(getConfig('', hostname).admin).to.equal('https://stage-admin.da.live');
    });
    expect(getConfig('', 'extension.example').admin).to.equal('https://admin.da.live');
  });
  it('lets an explicit admin override take precedence over the hostname default', () => {
    expect(getConfig('?admin=https://admin.da.live', 'localhost').admin).to.equal('https://admin.da.live');
    expect(getConfig('?admin=https://stage-admin.da.live', 'extension.example').admin)
      .to.equal('https://stage-admin.da.live');
    expect(() => getConfig('?admin=javascript:alert(1)', 'localhost')).to.throw();
  });
  it('ignores obsolete NX asset overrides', () => {
    expect(getConfig('?nx=http://localhost:4001&nx2=http://localhost:4002', 'localhost'))
      .to.deep.equal(getConfig('', 'localhost'));
  });
  it('preserves library origin and ref overrides', () => {
    const live = getConfig('?live=http://localhost:4000&ref=local');
    expect(live.live).to.equal('http://localhost:4000');
    expect(live.ref).to.equal('local');
  });
  it('rejects unsafe schemes, credentials, and ambiguous asset URLs', () => {
    ['javascript:alert(1)', 'https://user:pass@example.com', 'https://example.com/?a=b', 'https://example.com/#hash']
      .forEach((value) => expect(() => validateBase(value)).to.throw());
  });
  it('validates explicit local library indexes without production config loading', () => {
    expect(getConfig('?library=http%3A%2F%2Flocalhost%3A3001%2Flibrary.json', 'localhost').library)
      .to.equal('http://localhost:3001/library.json');
    expect(() => getConfig('?library=javascript%3Aalert(1)', 'localhost')).to.throw();
  });
});
