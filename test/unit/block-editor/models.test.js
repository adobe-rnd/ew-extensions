import { expect } from '@esm-bundle/chai';
import { loadBlockModel, resetBlockModelCache } from '../../../tools/block-editor/models.js';

describe('block model loading', () => {
  let originalFetch;
  let requests;
  const model = [{ id: 'hero', fields: [{ component: 'text', name: 'h1', label: 'Title' }] }];
  const origin = 'https://feature--site--org.aem.live';

  beforeEach(() => {
    originalFetch = window.fetch;
    requests = [];
    resetBlockModelCache();
    window.fetch = async (url, options) => {
      requests.push({ url, options });
      return Response.json(model);
    };
  });
  afterEach(() => {
    window.fetch = originalFetch;
    resetBlockModelCache();
  });

  it('loads one model per block from the edited site and branch and caches it until refresh', async () => {
    const first = await loadBlockModel(origin, 'Hero Banner');
    expect(first).to.deep.equal(model[0]);
    expect(await loadBlockModel(origin, 'hero-banner')).to.equal(first);
    expect(requests).to.deep.equal([{
      url: `${origin}/blocks/hero-banner/model.json`, options: { cache: 'no-cache' },
    }]);
    resetBlockModelCache();
    await loadBlockModel(origin, 'hero-banner');
    expect(requests).to.have.length(2);
    await loadBlockModel('https://main--site--org.aem.live', 'hero-banner');
    expect(requests[2].url).to.equal('https://main--site--org.aem.live/blocks/hero-banner/model.json');
  });

  it('falls back only for missing models, without requesting invalid paths or an absent origin', async () => {
    window.fetch = async () => new Response(null, { status: 404 });
    expect(await loadBlockModel(origin, 'hero')).to.equal(null);
    window.fetch = () => { throw new Error('Must not fetch'); };
    expect(await loadBlockModel(origin, '../hero')).to.equal(null);
    expect(await loadBlockModel(undefined, 'hero')).to.equal(null);
  });

  it('reports fetch, JSON and model-shape failures and allows retrying them', async () => {
    const responses = [
      () => new Response(null, { status: 403 }),
      () => new Response(null, { status: 500 }),
      () => new Response('<html>Not JSON</html>'),
      () => Response.json({ id: 'hero', fields: [] }),
      () => Response.json([{ fields: [] }]),
      () => Response.json([model[0], model[0]]),
      () => { throw new Error('Network unavailable'); },
    ];
    for (const response of responses) {
      window.fetch = async () => response();
      let error;
      try { await loadBlockModel(origin, 'hero'); } catch (caught) { error = caught; }
      expect(error).to.be.instanceOf(Error);
      window.fetch = async () => Response.json(model);
      expect(await loadBlockModel(origin, 'hero')).to.deep.equal(model[0]);
      resetBlockModelCache();
    }
  });
});
