import { expect } from '@esm-bundle/chai';
import { getUserKey, ProposalReview } from '../../../tools/proposal-review/api.js';

const USER_KEY = '013b3131';
const ID = `ai-change-${USER_KEY}-abc123`;
const BASE = '/snapshot/org/site/main';
const SOURCE = `/org/site/.snapshots/${ID}/campaigns/demo.html`;
const TOKEN = 'test.eyJ1c2VyX2lkIjoidGVzdC11c2VyQEFkb2JlSUQifQ.test';

function server() {
  const snapshots = new Map([[ID, {
    id: ID,
    title: 'AI change by Test Author: Update demo',
    resources: [{ path: '/campaigns/demo', status: 200 }],
  }]]);
  const sources = new Map([[SOURCE, 200]]);
  const contents = new Map([
    [SOURCE, '<main><p>Snapshot edit</p></main>'],
    ['/org/site/campaigns/demo.html', '<main><p>Current original</p></main>'],
  ]);
  const failWrites = new Map();
  const calls = [];
  const state = {
    snapshots, sources, contents, failWrites, calls, failListing: 0, previewStatus: 200,
  };
  state.daFetch = async (url, options = {}) => {
    const { pathname } = new URL(url);
    const method = options.method || 'GET';
    calls.push({ url, path: pathname, options });
    if (pathname === BASE) {
      return state.failListing
        ? new Response(null, { status: state.failListing })
        : Response.json({ snapshots: [...snapshots.keys()] });
    }
    if (pathname.startsWith(`${BASE}/`)) {
      const suffix = pathname.slice(BASE.length + 1);
      const id = suffix.split('/')[0];
      const webPath = suffix.slice(id.length);
      const manifest = snapshots.get(id);
      if (manifest instanceof Response) return manifest;
      if (!manifest) return new Response(null, { status: 404 });
      if (method === 'POST' && webPath === '/*') {
        const payload = JSON.parse(options.body);
        if (payload.delete !== true) throw new Error('Expected resource deletion, not capture or publish');
        manifest.resources = manifest.resources.filter(({ path }) => !payload.paths.includes(path));
        return new Response(null, { status: 204 });
      }
      if (method === 'DELETE') {
        if (webPath) manifest.resources = manifest.resources.filter(({ path }) => path !== webPath);
        else snapshots.delete(id);
        return new Response(null, { status: 204 });
      }
      return Response.json({ manifest });
    }
    if (pathname.startsWith('/preview/')) return new Response(null, { status: state.previewStatus });
    if (pathname.startsWith('/list/')) {
      const prefix = `${pathname.slice('/list'.length)}/`;
      return Response.json([...sources.keys()].filter((path) => path.startsWith(prefix)).map((path) => ({ path })));
    }
    const path = pathname.slice('/source'.length);
    if (['POST', 'DELETE'].includes(method) && failWrites.has(path)) {
      return new Response(null, { status: failWrites.get(path) });
    }
    if (method === 'POST') {
      contents.set(path, await options.body.get('data').text());
      sources.set(path, 200);
      return new Response(null, { status: 200 });
    }
    if (method === 'DELETE') {
      [...sources.keys()].filter((key) => key === path || key.startsWith(`${path}/`)).forEach((key) => {
        sources.delete(key);
        contents.delete(key);
      });
      return new Response(null, { status: 204 });
    }
    if (method === 'GET' && contents.has(path)) return new Response(contents.get(path));
    return new Response(null, { status: sources.get(pathname.slice('/source'.length)) || 404 });
  };
  state.review = new ProposalReview({
    org: 'org', site: 'site', userKey: USER_KEY, daFetch: state.daFetch,
  });
  return state;
}

async function failure(operation, message) {
  let error;
  try { await operation(); } catch (caught) { error = caught; }
  expect(error, 'expected operation to reject').to.be.instanceOf(Error);
  expect(error.message).to.include(message);
}

describe('AI change snapshot API', () => {
  it('derives the agreed owner key from the exact authenticated IMS user id', async () => {
    expect(await getUserKey(TOKEN)).to.equal(USER_KEY);
    const otherCase = `test.${btoa(JSON.stringify({ user_id: 'TEST-USER@AdobeID' }))}.test`;
    expect(await getUserKey(otherCase)).not.to.equal(USER_KEY);
  });

  it('fails closed without an identifiable signed-in user', async () => {
    const missingIdentity = `test.${btoa(JSON.stringify({ email: 'test@example.com' }))}.test`;
    for (const token of [undefined, '', 'opaque-token', 'test.%%%.test', missingIdentity]) {
      // eslint-disable-next-line no-await-in-loop
      await failure(() => getUserKey(token), 'signed-in user could not be identified');
    }
    expect(() => new ProposalReview({
      org: 'org', site: 'site', userKey: '', daFetch: () => {},
    })).to.throw('signed-in user key');
  });

  it('loads only matching current-user manifests and readable captured pages without writes', async () => {
    const { review, snapshots, calls } = server();
    [
      'launch', 'demo-test-1207', 'ai-change-deadbeef-abc123',
      `${ID}-extra`, `ai-change-${USER_KEY}-ABC123`, `ai-change-${USER_KEY}-short`,
      '../escape',
    ].forEach((id) => snapshots.set(id, { title: 'Other snapshot' }));
    expect(await review.list()).to.deep.equal([{
      id: ID,
      title: 'AI change by Test Author: Update demo',
      pages: [{
        path: SOURCE,
        baseline: '/org/site/campaigns/demo.html',
        webPath: '/campaigns/demo',
        reviewUrl: `https://${ID}--main--site--org.aem.reviews/campaigns/demo`,
      }],
    }]);
    expect(calls.map(({ path }) => path)).to.deep.equal([
      BASE, `${BASE}/${ID}`, `/source${SOURCE}`,
    ]);
    expect(calls.every(({ options }) => options.cache === 'no-store'
      && ['GET', 'HEAD'].includes(options.method || 'GET'))).to.equal(true);
  });

  it('deduplicates resources and excludes failed captures, assets, unsafe and inaccessible source', async () => {
    const state = server();
    const resourcePaths = [
      '/campaigns/demo', '/campaigns/demo', '/missing', '/restricted', '/image.png',
      '/page.html', '/.snapshots/other/page', '/../escape', '/%2e%2e/escape',
      '//other/site', '/page?query=1', '/page#fragment', '/nested//page',
    ];
    state.snapshots.get(ID).resources = [
      ...resourcePaths.map((path) => ({ path, status: 200 })),
      { path: '/not-captured', status: 500 },
    ];
    state.sources.set(`/org/site/.snapshots/${ID}/restricted.html`, 403);
    const [snapshot] = await state.review.list();
    expect(snapshot.pages.map((page) => page.webPath)).to.deep.equal(['/campaigns/demo']);
    const checkedSources = state.calls.filter(({ options }) => options.method === 'HEAD');
    expect(checkedSources).to.have.length(3);
    expect(checkedSources.some(({ path }) => path.includes('not-captured'))).to.equal(false);
  });

  it('keeps pages grouped under each matching snapshot of the same original', async () => {
    const state = server();
    const secondId = `ai-change-${USER_KEY}-xyz789`;
    state.snapshots.set(secondId, {
      id: secondId,
      title: 'AI change by Test Author: Alternative demo',
      resources: [{ path: '/campaigns/demo', status: 200 }],
    });
    state.sources.set(`/org/site/.snapshots/${secondId}/campaigns/demo.html`, 200);
    const snapshots = await state.review.list();
    expect(snapshots).to.have.length(2);
    expect(snapshots.map((snapshot) => snapshot.pages[0].path))
      .to.have.members([SOURCE, `/org/site/.snapshots/${secondId}/campaigns/demo.html`]);
    expect(snapshots[0].pages[0].reviewUrl).not.to.equal(snapshots[1].pages[0].reviewUrl);
    expect(snapshots[0].pages[0].baseline).to.equal(snapshots[1].pages[0].baseline);
  });

  it('maps a home page to index source while retaining its review URL', async () => {
    const state = server();
    state.snapshots.get(ID).resources = [{ path: '/', status: 200 }];
    state.sources.set(`/org/site/.snapshots/${ID}/index.html`, 200);
    const [snapshot] = await state.review.list();
    expect(snapshot.pages[0]).to.deep.equal({
      path: `/org/site/.snapshots/${ID}/index.html`,
      baseline: '/org/site/index.html',
      webPath: '/',
      reviewUrl: `https://${ID}--main--site--org.aem.reviews/`,
    });
  });

  it('retains empty snapshots and does not invent pages from an uncaptured source tree', async () => {
    const state = server();
    state.snapshots.get(ID).resources = [];
    expect((await state.review.list())[0].pages).to.deep.equal([]);
    state.snapshots.clear();
    expect(await state.review.list()).to.deep.equal([]);
  });

  it('reports authentication, manifest and source-read failures rather than an empty success', async () => {
    const state = server();
    state.failListing = 403;
    await failure(() => state.review.list(), '403');
    state.failListing = 0;
    state.snapshots.set(ID, new Response(null, { status: 500 }));
    await failure(() => state.review.list(), '500');
    state.snapshots.set(ID, { id: 'another-id', resources: [] });
    await failure(() => state.review.list(), 'Invalid snapshot manifest');
    state.snapshots.set(ID, { id: ID, resources: [{ path: '/campaigns/demo', status: 200 }] });
    state.sources.set(SOURCE, 401);
    await failure(() => state.review.list(), '401');
    state.review.fetch = async () => Response.json({});
    await failure(() => state.review.list(), 'Invalid snapshot listing');
  });

  it('rejects unsafe site context and never constructs an overlong review hostname', () => {
    const { review } = server();
    expect(() => new ProposalReview({ org: '../org', site: 'site' })).to.throw('Open this extension');
    expect(review.page('ai-change-deadbeef-abc123', '/campaigns/demo')).to.equal(null);
    const longSite = new ProposalReview({
      org: 'org', site: 's'.repeat(40), userKey: USER_KEY, daFetch: () => {},
    });
    expect(longSite.owns(ID)).to.equal(false);
    expect(longSite.page(ID, '/campaigns/demo')).to.equal(null);
  });

  it('accepts one saved page without publishing or deleting the snapshot', async () => {
    const state = server();
    const original = '/org/site/campaigns/demo.html';
    const candidate = '<main>\n<p>Exact snapshot HTML &amp; text</p>\n</main>';
    state.contents.set(SOURCE, candidate);
    await state.review.acceptPage(ID, '/campaigns/demo');
    expect(state.contents.get(original)).to.equal(candidate);
    expect(state.contents.get(SOURCE)).to.equal(candidate);
    expect(state.snapshots.has(ID)).to.equal(true);
    expect(state.calls.filter(({ options }) => options.method === 'POST')
      .map(({ path }) => path)).to.deep.equal([`/source${original}`]);
    expect(state.calls.every(({ options }) => options.cache === 'no-store')).to.equal(true);
  });

  it('rejects other users, uncaptured pages and locked snapshots before writing', async () => {
    const state = server();
    await failure(() => state.review.acceptPage('ai-change-deadbeef-abc123', '/campaigns/demo'), 'does not belong');
    await failure(() => state.review.scrapSnapshot('../other'), 'does not belong');
    await failure(() => state.review.resetPage(ID, '/uncaptured'), 'Not an editable');
    state.snapshots.get(ID).locked = '2026-12-08';
    await failure(() => state.review.acceptSnapshot(ID), 'locked');
    await failure(() => state.review.acceptPage(ID, '/campaigns/demo'), 'locked');
    await failure(() => state.review.resetPage(ID, '/campaigns/demo'), 'locked');
    await failure(() => state.review.scrapSnapshot(ID), 'locked');
    expect(state.calls.every(({ options }) => !options.method)).to.equal(true);
  });

  it('resets from the current original and previews only the snapshot source', async () => {
    const state = server();
    const currentOriginal = '<main><p>Newer original</p></main>';
    state.contents.set('/org/site/campaigns/demo.html', currentOriginal);
    await state.review.resetPage(ID, '/campaigns/demo');
    expect(state.contents.get(SOURCE)).to.equal(currentOriginal);
    expect(state.calls.filter(({ options }) => options.method === 'POST').map(({ path }) => path))
      .to.deep.equal([`/source${SOURCE}`, `/preview/org/site/main/.snapshots/${ID}/campaigns/demo`]);
    state.previewStatus = 503;
    await failure(() => state.review.resetPage(ID, '/campaigns/demo'), 'source was reset, but its review preview');
    state.contents.delete('/org/site/campaigns/demo.html');
    state.calls.length = 0;
    await failure(() => state.review.resetPage(ID, '/campaigns/demo'), 'Could not read');
    expect(state.calls.every(({ options }) => !options.method)).to.equal(true);
  });

  it('accepts all captured HTML including the home page and retains the snapshot', async () => {
    const state = server();
    state.snapshots.get(ID).resources.push({ path: '/', status: 200 });
    const home = `/org/site/.snapshots/${ID}/index.html`;
    state.contents.set(home, '<main>Snapshot home</main>');
    expect(await state.review.acceptSnapshot(ID)).to.equal(2);
    expect(state.contents.get('/org/site/index.html')).to.equal('<main>Snapshot home</main>');
    expect(state.contents.get('/org/site/campaigns/demo.html')).to.equal(state.contents.get(SOURCE));
    expect(state.snapshots.has(ID)).to.equal(true);
    const firstWrite = state.calls.findIndex(({ options }) => options.method === 'POST');
    expect(state.calls.slice(0, firstWrite).filter(({ path }) => path.startsWith('/source/'))).to.have.length(2);
  });

  it('preflights the entire snapshot instead of silently accepting only readable listed pages', async () => {
    const state = server();
    state.snapshots.get(ID).resources.push({ path: '/restricted', status: 200 });
    state.sources.set(`/org/site/.snapshots/${ID}/restricted.html`, 403);
    await failure(() => state.review.acceptSnapshot(ID), '403');
    expect(state.calls.some(({ options }) => options.method === 'POST')).to.equal(false);
    state.snapshots.get(ID).resources = [{ path: '/image.png', status: 200 }];
    await failure(() => state.review.acceptSnapshot(ID), 'Not an editable captured HTML page');
    state.snapshots.get(ID).resources = [{ path: '/removed', status: 404 }];
    await failure(() => state.review.acceptSnapshot(ID), 'Not an editable captured HTML page');
  });

  it('reports the exact partial save count and stops writing after a bulk failure', async () => {
    const state = server();
    state.snapshots.get(ID).resources.push({ path: '/second', status: 200 }, { path: '/third', status: 200 });
    state.contents.set(`/org/site/.snapshots/${ID}/second.html`, 'second');
    state.contents.set(`/org/site/.snapshots/${ID}/third.html`, 'third');
    state.failWrites.set('/org/site/second.html', 403);
    await failure(() => state.review.acceptSnapshot(ID), '1 of 3 pages accepted before failure');
    expect(state.contents.has('/org/site/third.html')).to.equal(false);
    expect(state.calls.filter(({ options }) => options.method === 'POST')).to.have.length(2);
    expect(state.snapshots.has(ID)).to.equal(true);
  });

  it('scraps every captured resource and the entire owned source tree, including uncaptured files', async () => {
    const state = server();
    state.snapshots.get(ID).resources.push({ path: '/asset.png', status: 200 }, { path: '/gone', status: 404 });
    state.sources.set(`/org/site/.snapshots/${ID}/uncaptured/nested.html`, 200);
    const otherSource = '/org/site/.snapshots/ai-change-deadbeef-abc123/first.html';
    state.sources.set(otherSource, 200);
    await state.review.scrapSnapshot(ID);
    expect(state.snapshots.has(ID)).to.equal(false);
    expect([...state.sources.keys()]).to.deep.equal([otherSource]);
    expect(state.contents.get('/org/site/campaigns/demo.html')).to.equal('<main><p>Current original</p></main>');
    expect(state.calls.filter(({ options }) => ['POST', 'DELETE'].includes(options.method)).map(({ path }) => path))
      .to.deep.equal([
        `${BASE}/${ID}/*`,
        `/source/org/site/.snapshots/${ID}`, `${BASE}/${ID}`,
      ]);
    expect(JSON.parse(state.calls.find(({ options }) => options.method === 'POST').options.body))
      .to.deep.equal({ paths: ['/campaigns/demo', '/asset.png', '/gone'], delete: true });
  });

  it('handles paginated source deletion and leaves a retryable snapshot on cleanup failure', async () => {
    const state = server();
    const fetchImpl = state.review.fetch;
    const root = `/org/site/.snapshots/${ID}`;
    let firstBatch = true;
    state.review.fetch = async (url, options) => {
      if (new URL(url).pathname === `/source${root}` && options.method === 'DELETE' && firstBatch) {
        firstBatch = false;
        return Response.json({ continuationToken: 'batch-2' }, { status: 206 });
      }
      return fetchImpl(url, options);
    };
    state.failWrites.set(root, 403);
    await failure(() => state.review.scrapSnapshot(ID), 'Could not delete snapshot source files (403)');
    expect(state.snapshots.has(ID)).to.equal(true);
    const deletion = state.calls.find(({ path }) => path === `/source${root}`);
    expect(deletion.options.body.get('continuation-token')).to.equal('batch-2');
    state.failWrites.clear();
    await state.review.scrapSnapshot(ID);
    expect(state.snapshots.has(ID)).to.equal(false);
  });

  it('does not claim complete deletion if DA leaves files behind', async () => {
    const state = server();
    const fetchImpl = state.review.fetch;
    state.review.fetch = async (url, options) => (
      options.method === 'DELETE' && url.startsWith('https://admin.da.live/')
        ? new Response(null, { status: 204 }) : fetchImpl(url, options)
    );
    await failure(() => state.review.scrapSnapshot(ID), 'Some snapshot source files remain');
    expect(state.snapshots.has(ID)).to.equal(true);
  });

  it('uses synchronous exact-path batches for larger snapshots and rejects unsafe deletions', async () => {
    const state = server();
    state.snapshots.get(ID).resources = Array.from({ length: 201 }, (_, index) => ({
      path: `/page-${index}`, status: 200,
    }));
    await state.review.scrapSnapshot(ID);
    const batches = state.calls.filter(({ options }) => options.method === 'POST');
    expect(batches.map(({ options }) => JSON.parse(options.body).paths.length)).to.deep.equal([200, 1]);
    const invalid = server();
    invalid.snapshots.get(ID).resources.push({ path: '/../other', status: 200 });
    await failure(() => invalid.review.scrapSnapshot(ID), 'unsafe resource path');
    expect(invalid.calls.every(({ options }) => !options.method)).to.equal(true);
  });
});
