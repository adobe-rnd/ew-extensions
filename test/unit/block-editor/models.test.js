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

  it('loads models from the edited site and branch and caches the file until refresh', async () => {
    const banner = [{ ...model[0], id: 'hero-banner' }];
    window.fetch = async (url, options) => {
      requests.push({ url, options });
      return Response.json(banner);
    };
    const first = await loadBlockModel(origin, 'Hero Banner');
    expect(first).to.deep.equal(banner[0]);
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

  it('selects the most specific matching class-based id independently of model and variant order', async () => {
    const definitions = ['hero.compact.dark', 'hero', 'hero.compact', 'hero.wide-layout']
      .map((id) => ({ ...model[0], id }));
    window.fetch = async (url) => {
      requests.push(url);
      return Response.json(definitions);
    };
    expect((await loadBlockModel(origin, 'Hero', 'dark, compact')).id).to.equal('hero.compact.dark');
    expect((await loadBlockModel(origin, 'hero', 'Compact, Dark, Extra')).id).to.equal('hero.compact.dark');
    expect((await loadBlockModel(origin, 'hero', 'compact, extra')).id).to.equal('hero.compact');
    expect((await loadBlockModel(origin, 'hero', 'wide_layout')).id).to.equal('hero.wide-layout');
    expect((await loadBlockModel(origin, 'hero', 'compacted')).id).to.equal('hero');
    expect((await loadBlockModel(origin, 'hero')).id).to.equal('hero');
    expect(requests).to.have.length(1);
  });

  it('reports unmatched or equally specific models without discarding the cached file', async () => {
    window.fetch = async (url) => {
      requests.push(url);
      return Response.json(['hero.compact', 'hero.dark', 'hero.compact.dark.extra']
        .map((id) => ({ ...model[0], id })));
    };
    for (const [variant, message] of [
      ['', 'No model matches hero.'],
      ['compact, dark', 'Multiple equally specific models match'],
    ]) {
      let error;
      try { await loadBlockModel(origin, 'hero', variant); } catch (caught) { error = caught; }
      expect(error?.message).to.include(message);
    }
    expect((await loadBlockModel(origin, 'hero', 'compact, dark, extra')).id).to.equal('hero.compact.dark.extra');
    expect((await loadBlockModel(origin, 'hero', 'compact')).id).to.equal('hero.compact');
    expect(requests).to.have.length(1);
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
      () => Response.json([]),
      () => Response.json([{ id: 'hero..compact', fields: [] }]),
      () => Response.json([{ id: 'hero.compact.compact', fields: [] }]),
      () => Response.json([model[0], { id: 'hero.compact', fields: null }]),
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
