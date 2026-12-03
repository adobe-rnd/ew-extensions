import { expect } from '@esm-bundle/chai';
import { getMigrationConfig, pollMigration } from '../../../tools/welcome/migration.js';

const EXPERIMENT_ID = '834dd136-d30d-4000-9d51-8925c1dc169c';
const REPORT_PATH = `/api/experiments/${EXPERIMENT_ID}/replica/report.json`;
const STATUS_URL = `https://aemcoder.adobe.io/auto/status/${EXPERIMENT_ID}`;

function report(outcome, attempt = 1, facts = {}) {
  return Response.json({
    schemaVersion: 1,
    experimentId: EXPERIMENT_ID,
    attempt,
    facts: { outcome, previewUrl: 'https://main--834dd136--aemcoder.aem.page/', ...facts },
  });
}

function runPoll(responses, onUpdate, extraParams = '') {
  const controller = new AbortController();
  const requests = [];
  const config = getMigrationConfig(`?experimentId=${EXPERIMENT_ID}${extraParams}`);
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
      attempt: null,
      reportUrl: `https://labs.of1.live${REPORT_PATH}`,
    });
    expect(() => getMigrationConfig(`?experimentId=${EXPERIMENT_ID}&environment=https://example.com`))
      .to.throw('Invalid Labs environment');
  });

  it('distinguishes a missing report from a running attempt and keeps polling until ready', async () => {
    const originalTimeout = window.setTimeout;
    window.setTimeout = (callback, delay, ...args) => (
      originalTimeout(callback, delay === 30_000 ? 0 : delay, ...args)
    );
    const responses = [
      Response.json({ error: 'report_not_found' }, { status: 404 }),
      report('running', 2, { sourceUrl: 'https://www.example.org:8443/catalog?q=books' }),
      report('ready', 2),
    ];
    const updates = [];
    let poll;
    try {
      await new Promise((resolve) => {
        poll = runPoll(responses, (update) => {
          updates.push(update);
          if (update.state === 'ready') resolve();
        }, '&environment=dev-bosschae&attempt=2');
      });

      expect(updates).to.deep.equal([
        { state: 'checking' },
        { state: 'running', sourceHostname: 'www.example.org', statusUrl: STATUS_URL },
        { state: 'ready', url: 'https://da.live/canvas#/aemcoder/834dd136/index' },
      ]);
      const reportUrl = `https://of1-labs-service-dev-bosschae.franklin-prod.workers.dev${REPORT_PATH}?attempt=2`;
      expect(poll.requests.map(({ url }) => url)).to.deep.equal([reportUrl, reportUrl, reportUrl]);
    } finally {
      poll?.controller.abort();
      window.setTimeout = originalTimeout;
    }
  });

  it('still links to a running migration when the report has no web hostname', async () => {
    const update = await new Promise((resolve) => {
      const { controller } = runPoll([report('running', 1, { sourceUrl: 'old site name' })], (state) => {
        controller.abort();
        resolve(state);
      });
    });

    expect(update).to.deep.equal({ state: 'running', sourceHostname: '', statusUrl: STATUS_URL });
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
      runPoll([ready], resolve);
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
    let finish;
    const response = new Promise((resolve) => { finish = resolve; });
    const updates = [];
    const { controller } = runPoll([response], (update) => {
      updates.push(update);
    });

    controller.abort();
    finish(report('running'));
    await new Promise((resolve) => { window.setTimeout(resolve, 0); });

    expect(updates).to.be.empty;
  });
});
