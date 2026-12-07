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

test('lists user-attributed snapshots, compares source, opens reviews and refreshes after chat without writes', async ({ page }) => {
  await page.setViewportSize({ width: 585, height: 640 });
  await page.route('https://da.live/nx/styles/nexter.css', (route) => route.fulfill({
    contentType: 'text/css', body: 'body { background: rgb(245 245 245); }',
  }));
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
  await expect(page.getByRole('button', { name: 'View diff', exact: true }).locator('svg')).toBeVisible();
  await expect(page.getByRole('button', { name: /Apply|Discard/ })).toHaveCount(0);
  const review = page.getByRole('link', { name: 'Open in aem.reviews', exact: true });
  const reviewUrl = `https://${ID}--main--site--org.aem.reviews/campaigns/demo`;
  await expect(review).toHaveAttribute('href', reviewUrl);
  await expect(review).toHaveAttribute('rel', 'noopener noreferrer');
  const gear = page.getByRole('button', { name: 'Settings', exact: true });
  await expect(gear.locator('svg')).toBeVisible();
  await expect(gear).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Install Skill', exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('proposal-review-wide.png'), fullPage: true });
  await page.getByRole('button', { name: 'View diff', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.proposalReviewComparisons))
    .toEqual([{ candidate: DRAFT, baseline: ORIGINAL }]);
  await expect(page.locator('dialog, iframe')).toHaveCount(0);
  expect(writes).toHaveLength(0);
  const [popup] = await Promise.all([page.waitForEvent('popup'), review.click()]);
  await expect(popup).toHaveURL(reviewUrl);
  await expect(popup.getByRole('heading', { name: 'Proposed heading' })).toBeVisible();
  await popup.close();
  resources.push({ path: '/campaigns/second', status: 200 });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => window.proposalReviewTurnCompleted({ status: 'completed' }));
  await expect(page.locator('article')).toHaveCount(2);
  await expect(page.getByRole('link', { name: 'Open in aem.reviews', exact: true })).toHaveCount(2);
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
