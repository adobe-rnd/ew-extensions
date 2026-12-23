import { expect } from '@esm-bundle/chai';
import { loadBlockModel, resetBlockModelCache } from '../../../tools/block-editor/models.js';

describe('block model loading', () => {
  let originalFetch;
  let requests;
  const model = [{ id: 'hero', ew: { version: 1 }, fields: [{ component: 'text', name: 'title', label: 'Title', ew: { selector: 'h1' } }] }];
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
    expect(first).to.deep.equal({ model: banner[0], notice: '' });
    expect((await loadBlockModel(origin, 'hero-banner')).model).to.equal(first.model);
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
    expect((await loadBlockModel(origin, 'Hero', 'dark, compact')).model.id).to.equal('hero.compact.dark');
    expect((await loadBlockModel(origin, 'hero', 'Compact, Dark, Extra')).model.id).to.equal('hero.compact.dark');
    expect((await loadBlockModel(origin, 'hero', 'compact, extra')).model.id).to.equal('hero.compact');
    expect((await loadBlockModel(origin, 'hero', 'wide_layout')).model.id).to.equal('hero.wide-layout');
    expect((await loadBlockModel(origin, 'hero', 'compacted')).model.id).to.equal('hero');
    expect((await loadBlockModel(origin, 'hero')).model.id).to.equal('hero');
    expect(requests).to.have.length(1);
  });

  it('falls back to the base model on ties and to library fields without a match, keeping the cached file', async () => {
    let definitions = ['hero.compact', 'hero.dark', 'hero.compact.dark.extra'];
    window.fetch = async (url) => {
      requests.push(url);
      return Response.json(definitions.map((id) => ({ ...model[0], id })));
    };
    expect(await loadBlockModel(origin, 'hero')).to.deep.equal({
      model: null, notice: 'No model matches hero; using library fields.',
    });
    const tie = await loadBlockModel(origin, 'hero', 'compact, dark');
    expect(tie.model).to.equal(null);
    expect(tie.notice).to.equal('Equally specific models match hero.compact.dark (hero.compact, hero.dark); using library fields.');
    expect((await loadBlockModel(origin, 'hero', 'compact, dark, extra')).model.id).to.equal('hero.compact.dark.extra');
    expect((await loadBlockModel(origin, 'hero', 'compact')).model.id).to.equal('hero.compact');
    expect(requests).to.have.length(1);
    definitions = ['hero', ...definitions];
    resetBlockModelCache();
    const base = await loadBlockModel(origin, 'hero', 'dark, compact');
    expect(base.model.id).to.equal('hero');
    expect(base.notice).to.equal('Equally specific models match hero.dark.compact (hero.compact, hero.dark); using hero.');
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
      () => Response.json({ id: 'hero', ew: { version: 1 }, fields: [] }),
      () => Response.json([{ fields: [] }]),
      () => Response.json([model[0], model[0]]),
      () => Response.json([]),
      () => Response.json([{ id: 'hero..compact', ew: { version: 1 }, fields: [] }]),
      () => Response.json([{ id: 'hero.compact.compact', ew: { version: 1 }, fields: [] }]),
      () => Response.json([{ id: 'hero', fields: [] }]),
      () => Response.json([{ id: 'hero', ew: { version: 2 }, fields: [] }]),
      () => Response.json([model[0], { id: 'hero.compact', ew: { version: 1 }, fields: null }]),
      () => { throw new Error('Network unavailable'); },
    ];
    for (const response of responses) {
      window.fetch = async () => response();
      let error;
      try { await loadBlockModel(origin, 'hero'); } catch (caught) { error = caught; }
      expect(error).to.be.instanceOf(Error);
      window.fetch = async () => Response.json(model);
      expect((await loadBlockModel(origin, 'hero')).model).to.deep.equal(model[0]);
      resetBlockModelCache();
    }
  });
});
