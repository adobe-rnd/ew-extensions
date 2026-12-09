import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import pageProposalsSkill from '../../../tools/proposal-review/page-proposals.js';

const extension = new URL('../../../tools/proposal-review/', import.meta.url);
const nxLoader = new URL('../../../blocks/skills/utils/codemirror-loader.js', import.meta.url);
const KEY = '013b3131';
const ID = `ai-change-${KEY}-abc123`;
const DRAFT = `/org/site/.snapshots/${ID}/campaigns/demo.html`;
const ORIGINAL = '/org/site/campaigns/demo.html';
let server;
let origin;

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'proposal-review.html';
    const resource = name === 'blocks/skills/utils/codemirror-loader.js' ? nxLoader
      : /^[a-z-]+\.(html|js|css)$/.test(name) && new URL(name, extension);
    if (!resource) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(fileURLToPath(resource));
      const types = { js: 'text/javascript', css: 'text/css', html: 'text/html' };
      res.writeHead(200, { 'Content-Type': types[name.split('.').pop()] }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve); });
});

async function blockRemoteStyles(page) {
  const requested = [];
  await page.route((url) => url.origin !== origin && url.pathname.endsWith('.css'), (route) => {
    requested.push(route.request().url());
    return route.abort();
  });
  return requested;
}

test('lists user-attributed snapshots, compares source, opens reviews and refreshes after chat without writes', async ({ page }) => {
  await page.setViewportSize({ width: 585, height: 640 });
  const remoteStyles = await blockRemoteStyles(page);
  await page.route('https://feature-diff--da-nx--adobe.aem.live/nx/utils/sdk.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `export default Promise.resolve({
      token: 'test.eyJ1c2VyX2lkIjoidGVzdC11c2VyQEFkb2JlSUQifQ.test',
      project: { org: 'org', repo: 'site' },
      capabilities: { chatTurnCompleted: 1 },
      actions: {
        daFetch: (url, options = {}) => fetch(url, {
          ...options, headers: { ...options.headers, Authorization: 'Bearer test-token' }
        }),
        setPrompt: (text, options) => {
          window.proposalReviewPrompts ||= [];
          window.proposalReviewPrompts.push({ text, options });
        },
        openComparison: (options) => {
          window.proposalReviewComparisons ||= [];
          window.proposalReviewComparisons.push(options);
        },
        subscribeChatTurnCompleted: (callback) => {
          window.proposalReviewTurnCompleted = callback;
          return () => { delete window.proposalReviewTurnCompleted; };
        }
      }
    });`,
  }));
  const resources = [{ path: '/campaigns/demo', status: 200 }];
  const manifestRequests = [];
  const writes = [];
  const catalogRequests = [];
  await page.route(/^https:\/\/(?:ims-na1\.adobelogin\.com|[^/]+\.adobe\.io)\//, (route) => {
    catalogRequests.push(route.request().url());
    return route.abort();
  });
  await page.route('https://admin.hlx.page/snapshot/**', async (route) => {
    const req = route.request();
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (req.method() === 'OPTIONS') {
      await route.fulfill({ status: 204,
headers: {
        ...headers, 'Access-Control-Allow-Methods': '*', 'Access-Control-Allow-Headers': '*',
      } });
      return;
    }
    if (req.method() !== 'GET') writes.push(req.method());
    const { pathname } = new URL(req.url());
    if (pathname === '/snapshot/org/site/main') {
      await route.fulfill({ headers,
json: {
        snapshots: [ID, 'ai-change-deadbeef-abc123', 'demo-test-1207'],
      } });
      return;
    }
    manifestRequests.push(pathname);
    await route.fulfill({ headers,
json: { manifest: {
      id: ID, title: 'AI change by Test Author: Demo edits', resources,
    } } });
  });
  await page.route('https://admin.da.live/**', async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (req.method() === 'OPTIONS') {
      await route.fulfill({ status: 204,
headers: {
        ...headers, 'Access-Control-Allow-Methods': '*', 'Access-Control-Allow-Headers': '*',
      } });
      return;
    }
    if (pathname.startsWith('/config/')) {
      catalogRequests.push(req.url());
      await route.abort();
      return;
    }
    if (req.method() !== 'HEAD') writes.push({ path: pathname, method: req.method() });
    await route.fulfill({ headers, status: 200 });
  });
  await page.context().route(`https://${ID}--main--site--org.aem.reviews/**`, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html><head><title>Review demo</title></head><body><h1>Proposed heading</h1></body></html>',
  }));
  await page.goto(`${origin}?nx=feature-diff`);
  await expect(page.getByText('1 snapshot', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'AI change by Test Author: Demo edits' })).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('proposal-review-app')).toHaveCSS('font-family', /^"Adobe Clean"/);
  expect(remoteStyles).toEqual([]);
  await expect(page.getByRole('button', { name: 'View diff', exact: true }).locator('svg')).toBeVisible();
  await expect(page.getByRole('button', { name: /Apply|Discard/ })).toHaveCount(0);
  const more = page.getByRole('button', { name: 'More actions for /campaigns/demo', exact: true });
  await expect(more).toHaveAttribute('aria-haspopup', 'menu');
  expect(await more.getAttribute('title')).toBeNull();
  await expect(page.getByRole('link', { name: 'Open in aem.reviews' })).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const review = page.getByRole('menuitem', { name: 'Open in aem.reviews', exact: true });
  await expect(review).toBeFocused();
  const reviewUrl = `https://${ID}--main--site--org.aem.reviews/campaigns/demo`;
  await expect(review).toHaveAttribute('href', reviewUrl);
  await expect(review).toHaveAttribute('rel', 'noopener noreferrer');
  const gear = page.getByRole('button', { name: 'Settings', exact: true });
  await expect(gear.locator('svg')).toBeVisible();
  await expect(gear).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Install Skill', exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('proposal-review-wide.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await expect(review).toBeHidden();
  await expect(more).toBeFocused();
  await page.getByRole('button', { name: 'View diff', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.proposalReviewComparisons))
    .toEqual([{ candidate: DRAFT, baseline: ORIGINAL }]);
  await expect(page.locator('dialog, iframe')).toHaveCount(0);
  expect(writes).toHaveLength(0);
  await more.click();
  const [popup] = await Promise.all([page.waitForEvent('popup'), review.click()]);
  await expect(popup).toHaveURL(reviewUrl);
  await expect(popup.getByRole('heading', { name: 'Proposed heading' })).toBeVisible();
  await popup.close();
  resources.push({ path: '/campaigns/second', status: 200 });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => window.proposalReviewTurnCompleted({ status: 'completed' }));
  await expect(page.locator('article')).toHaveCount(2);
  await expect(page.locator('a[role="menuitem"]', { hasText: 'Open in aem.reviews' })).toHaveCount(2);
  await page.getByRole('button', { name: 'View diff', exact: true }).nth(1).click();
  await expect.poll(() => page.evaluate(() => window.proposalReviewComparisons?.at(-1)))
    .toEqual({
      candidate: `/org/site/.snapshots/${ID}/campaigns/second.html`,
      baseline: '/org/site/campaigns/second.html',
    });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('proposal-review-narrow.png'), fullPage: true });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
  await gear.click();
  await expect(gear).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Install Skill', exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('proposal-review-settings.png'), fullPage: true });
  expect(await page.evaluate(() => window.proposalReviewPrompts || [])).toEqual([]);
  const writeCount = writes.length;
  await page.getByRole('button', { name: 'Install Skill', exact: true }).click();
  await expect(page.getByText('Request sent to chat.', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => window.proposalReviewPrompts)).toEqual([{
    text: `add or update this personal skill\n\n${pageProposalsSkill.replaceAll('{{AI_CHANGE_USER_KEY}}', KEY)}`,
    options: { autoSend: true },
  }]);
  expect(writes).toHaveLength(writeCount);
  await page.evaluate(() => window.proposalReviewTurnCompleted({ status: 'completed' }));
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
  expect(catalogRequests).toEqual([]);
  expect(manifestRequests.every((path) => path === `/snapshot/org/site/main/${ID}`)).toBe(true);
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Install Skill', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Settings', exact: true })).toHaveCount(0);
  await expect(gear).toBeFocused();
});

async function choose(scope, label) {
  await scope.getByRole('button', { name: /^More actions for / }).click();
  await scope.getByRole('menuitem', { name: label, exact: true }).click();
}

test('confirms page accept/reset and complete snapshot accept/scrap without publishing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const remoteStyles = await blockRemoteStyles(page);
  await page.route('https://feature-diff--da-nx--adobe.aem.live/nx/utils/sdk.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `export default Promise.resolve({
      token: 'test.eyJ1c2VyX2lkIjoidGVzdC11c2VyQEFkb2JlSUQifQ.test',
      project: { org: 'org', repo: 'site' },
      actions: { daFetch: (url, options = {}) => fetch(url, {
        ...options, headers: { ...options.headers, Authorization: 'Bearer test-token' }
      }) }
    });`,
  }));
  const secondDraft = `/org/site/.snapshots/${ID}/second.html`;
  const secondOriginal = '/org/site/second.html';
  const contents = new Map([
    [DRAFT, '<main><p>Proposed demo</p></main>'],
    [ORIGINAL, '<main><p>Base demo</p></main>'],
    [secondDraft, '<main><p>Proposed second</p></main>'],
    [secondOriginal, '<main><p>Base second</p></main>'],
    [`/org/site/.snapshots/${ID}/uncaptured/nested.html`, 'Uncaptured draft'],
  ]);
  let resources = [{ path: '/campaigns/demo', status: 200 }, { path: '/second', status: 200 }];
  let exists = true;
  const writes = [];
  const previews = [];
  await page.route(/^https:\/\/admin\.(?:da\.live|hlx\.page)\//, async (route) => {
    const req = route.request();
    const method = req.method();
    const { pathname } = new URL(req.url());
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': '*',
      'Access-Control-Allow-Headers': '*',
    };
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    expect(req.headers().authorization).toBe('Bearer test-token');
    if (['POST', 'DELETE'].includes(method)) writes.push({ method, pathname });
    const snapshotBase = '/snapshot/org/site/main';
    const snapshotPath = `${snapshotBase}/${ID}`;
    if (pathname === snapshotBase) {
      await route.fulfill({ headers, json: { snapshots: exists ? [ID] : [] } });
    } else if (pathname === snapshotPath && method === 'DELETE') {
      expect(resources).toEqual([]);
      exists = false;
      await route.fulfill({ status: 204, headers });
    } else if (pathname === snapshotPath) {
      await route.fulfill({ headers,
status: exists ? 200 : 404,
        json: exists ? { manifest: { id: ID, title: 'AI change by Test Author', resources } } : {} });
    } else if (pathname === `${snapshotPath}/*` && method === 'POST') {
      const payload = req.postDataJSON();
      expect(payload.delete).toBe(true);
      resources = resources.filter(({ path }) => !payload.paths.includes(path));
      await route.fulfill({ status: 204, headers });
    } else if (pathname.startsWith('/source/')) {
      const path = pathname.slice('/source'.length);
      if (method === 'POST') {
        const form = await new Response(req.postDataBuffer(), {
          headers: { 'Content-Type': req.headers()['content-type'] },
        }).formData();
        contents.set(path, await form.get('data').text());
        await route.fulfill({ status: 200, headers });
      } else if (method === 'DELETE') {
        [...contents.keys()].filter((key) => key.startsWith(`${path}/`)).forEach((key) => contents.delete(key));
        await route.fulfill({ status: 204, headers });
      } else {
        await route.fulfill({ headers,
status: contents.has(path) ? 200 : 404,
          body: method === 'HEAD' ? '' : contents.get(path) || '' });
      }
    } else if (pathname.startsWith('/list/')) {
      const prefix = `${pathname.slice('/list'.length)}/`;
      await route.fulfill({ headers,
        json: [...contents.keys()].filter((path) => path.startsWith(prefix)).map((path) => ({ path })) });
    } else if (pathname === `/preview/org/site/main/.snapshots/${ID}/campaigns/demo` && method === 'POST') {
      previews.push(contents.get(DRAFT));
      await route.fulfill({ headers, status: 200 });
    } else {
      throw new Error(`Unexpected API request: ${method} ${pathname}`);
    }
  });
  await page.goto(`${origin}?nx=feature-diff`);
  await expect(page.locator('article')).toHaveCount(2);
  const first = page.locator('article').first();
  await choose(first, 'Accept page');
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await expect(dialog).toContainText('Nothing will be published');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(first.getByRole('button', { name: 'More actions for /campaigns/demo', exact: true })).toBeFocused();
  expect(writes).toEqual([]);
  await choose(first, 'Accept page');
  await dialog.getByRole('button', { name: 'Accept page', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Accepted /campaigns/demo');
  expect(contents.get(ORIGINAL)).toBe('<main><p>Proposed demo</p></main>');
  expect(contents.get(secondOriginal)).toBe('<main><p>Base second</p></main>');
  expect(exists).toBe(true);

  contents.set(ORIGINAL, '<main><p>Newer saved original</p></main>');
  await choose(first, 'Reset page');
  await page.keyboard.press('Escape');
  expect(previews).toEqual([]);
  await choose(first, 'Reset page');
  await dialog.getByRole('button', { name: 'Reset page', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('refreshed its review preview');
  expect(contents.get(DRAFT)).toBe(contents.get(ORIGINAL));
  expect(previews).toEqual(['<main><p>Newer saved original</p></main>']);

  await page.getByRole('button', { name: 'Accept complete snapshot', exact: true }).click();
  dialog = page.getByRole('dialog');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Accept complete snapshot', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Accepted 2 pages');
  expect(contents.get(secondOriginal)).toBe('<main><p>Proposed second</p></main>');
  expect(exists).toBe(true);

  await choose(page.locator('.snapshot-header'), 'Scrap snapshot');
  await dialog.getByRole('button', { name: 'Scrap snapshot', exact: true }).click();
  await expect(page.getByText('No AI change snapshots for your user yet.', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('snapshot-specific files deleted');
  expect(exists).toBe(false);
  expect([...contents.keys()]).toEqual([ORIGINAL, secondOriginal]);
  expect(writes.filter(({ pathname }) => pathname.startsWith('/preview/'))).toHaveLength(1);
  expect(writes.some(({ pathname }) => pathname.startsWith('/live/'))).toBe(false);
  expect(remoteStyles).toEqual([]);
});
