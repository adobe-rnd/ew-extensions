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
  const calls = [];
  const state = {
    snapshots, sources, calls, failListing: 0,
  };
  state.daFetch = async (url, options = {}) => {
    const { pathname } = new URL(url);
    calls.push({ url, path: pathname, options });
    if (pathname === BASE) {
      return state.failListing
        ? new Response(null, { status: state.failListing })
        : Response.json({ snapshots: [...snapshots.keys()] });
    }
    if (pathname.startsWith(`${BASE}/`)) {
      const manifest = snapshots.get(pathname.slice(BASE.length + 1));
      if (manifest instanceof Response) return manifest;
      return Response.json({ manifest });
    }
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
});
