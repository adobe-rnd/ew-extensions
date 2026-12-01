import { expect } from '@esm-bundle/chai';
import { getMigrationConfig, pollMigration } from '../../../tools/welcome/migration.js';

const EXPERIMENT_ID = '834dd136-d30d-4000-9d51-8925c1dc169c';
const STATUS_URL = `https://aemcoder.adobe.io/api/auto/status/${EXPERIMENT_ID}`;

function report(outcome, attempt = 1, facts = {}) {
  return Response.json({
    json: {
      schemaVersion: 1,
      experimentId: EXPERIMENT_ID,
      attempt,
      facts: { outcome, previewUrl: 'https://main--834dd136--aemcoder.aem.page/', ...facts },
    },
  });
}

function runPoll(responses, onUpdate) {
  const controller = new AbortController();
  const requests = [];
  const config = getMigrationConfig(`?experimentId=${EXPERIMENT_ID}&environment=dev`);
  const daFetch = async (url, options) => {
    requests.push({ url, options });
    return responses.shift();
  };
  pollMigration(config, daFetch, onUpdate, controller.signal);
  return { controller, requests };
}

describe('welcome migration status', () => {
  it('only enables polling with a valid experiment ID', () => {
    expect(getMigrationConfig('?content=https://example.com')).to.be.null;
    expect(() => getMigrationConfig('?experimentId=../test')).to.throw('Invalid migration experiment ID');
    expect(getMigrationConfig(`?experimentId=${EXPERIMENT_ID}`)).to.deep.equal({
      experimentId: EXPERIMENT_ID,
      environment: 'prod',
    });
  });

  it('waits for the ready report to agree with the current run and attempt', async () => {
    const originalTimeout = window.setTimeout;
    window.setTimeout = (callback, delay, ...args) => (
      originalTimeout(callback, delay === 30_000 ? 0 : delay, ...args)
    );
    const responses = [
      new Response(null, { status: 404 }),
      report('running'),
      report('ready'),
      Response.json({ status: 'running', stardustReplicaRun: { attempt: 2 } }),
      report('ready'),
      Response.json({ status: 'ready', stardustReplicaRun: { attempt: 2 } }),
      report('ready', 2),
      Response.json({ status: 'ready', stardustReplicaRun: { attempt: 2 } }),
    ];
    const updates = [];
    let poll;
    try {
      await new Promise((resolve) => {
        poll = runPoll(responses, (update) => {
          updates.push(update);
          if (update.state === 'ready') resolve();
        });
      });

      expect(updates).to.deep.equal([
        { state: 'checking' },
        { state: 'checking' },
        { state: 'checking' },
        { state: 'checking' },
        { state: 'ready', url: 'https://da.live/canvas#/aemcoder/834dd136/index' },
      ]);
      expect(poll.requests.map(({ url }) => url)).to.deep.equal([
        `${STATUS_URL}/report/content?environment=dev`,
        `${STATUS_URL}/report/content?environment=dev`,
        `${STATUS_URL}/report/content?environment=dev`,
        `${STATUS_URL}?environment=dev`,
        `${STATUS_URL}/report/content?environment=dev`,
        `${STATUS_URL}?environment=dev`,
        `${STATUS_URL}/report/content?environment=dev`,
        `${STATUS_URL}?environment=dev`,
      ]);
    } finally {
      poll?.controller.abort();
      window.setTimeout = originalTimeout;
    }
  });

  it('opens the delivered page on the migration branch when the site has no homepage', async () => {
    const previewUrl = 'https://draft--834dd136--aemcoder.aem.page';
    const sourceUrl = 'https://example.com/learn';
    const ready = report('ready', 1, {
      previewUrl,
      sourceUrl,
      pages: [
        { sourceUrl: 'https://example.com/other', previewUrl: `${previewUrl}/other` },
        { sourceUrl, previewUrl: `${previewUrl}/learn/` },
      ],
    });
    const update = await new Promise((resolve) => {
      runPoll([ready, Response.json({ status: 'ready' })], resolve);
    });

    expect(update).to.deep.equal({
      state: 'ready',
      url: 'https://da.live/canvas?ref=draft#/aemcoder/834dd136/learn/index',
    });
  });

  it('stops without a link when the report cannot be accessed', async () => {
    const update = await new Promise((resolve) => {
      runPoll([new Response(null, { status: 403 })], resolve);
    });

    expect(update).to.deep.equal({ state: 'inaccessible' });
  });

  it('ignores a report received after polling is aborted', async () => {
    const controller = new AbortController();
    let finish;
    const daFetch = () => new Promise((resolve) => { finish = resolve; });
    const updates = [];
    pollMigration({ experimentId: EXPERIMENT_ID, environment: 'prod' }, daFetch, (update) => {
      updates.push(update);
    }, controller.signal);

    controller.abort();
    finish(report('running'));
    await new Promise((resolve) => { window.setTimeout(resolve, 0); });

    expect(updates).to.be.empty;
  });
});
