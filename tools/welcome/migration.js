const EMA_ORIGIN = 'https://aemcoder.adobe.io';
const POLL_INTERVAL_MS = 30_000;

export function getMigrationConfig(search) {
  const params = new URLSearchParams(search);
  if (!params.has('experimentId')) return null;

  const experimentId = params.get('experimentId');
  if (!/^[\w-]+$/.test(experimentId)) throw new Error('Invalid migration experiment ID');

  return { experimentId, environment: params.get('environment') || 'prod' };
}

function getCanvasUrl({ previewUrl, pages, sourceUrl }) {
  const preview = new URL(previewUrl);
  const site = /^([a-z0-9-]+)--([a-z0-9-]+)--([a-z0-9-]+)\.aem\.(?:page|live)$/.exec(preview.hostname);
  if (!site || preview.protocol !== 'https:') throw new Error('Invalid migration preview URL');

  let { pathname } = preview;
  if (pathname === '/') {
    const delivered = (pages || []).filter((page) => page.previewUrl?.startsWith(`${preview.origin}/`));
    const paths = delivered.map((page) => new URL(page.previewUrl).pathname);
    if (paths.length && !paths.includes('/') && !paths.includes('/index')) {
      const sourceIndex = delivered.findIndex((page) => page.sourceUrl === sourceUrl);
      pathname = paths[Math.max(0, sourceIndex)];
    }
  }

  const [, branch, repo, org] = site;
  const page = pathname.endsWith('/') ? `${pathname}index` : pathname.replace(/(?:\.plain)?\.html$/i, '');
  const url = new URL('https://da.live/canvas');
  if (branch !== 'main' && branch !== 'head') url.searchParams.set('ref', branch);
  url.hash = `/${org}/${repo}${page}`;
  return url.href;
}

export function pollMigration({ experimentId, environment }, daFetch, onUpdate, signal) {
  // The EMA router exchanges the DA SDK's IMS token for a Labs session server-side.
  const statusUrl = new URL(`/api/auto/status/${encodeURIComponent(experimentId)}`, EMA_ORIGIN);
  const reportUrl = new URL(`${statusUrl.pathname}/report/content`, EMA_ORIGIN);
  [statusUrl, reportUrl].forEach((url) => url.searchParams.set('environment', environment));
  const request = (url) => daFetch(url.href, {
    signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
  });

  async function check() {
    const response = await request(reportUrl);
    if (response.status === 404) return { state: 'checking' };
    if (response.status === 401 || response.status === 403) return { state: 'inaccessible' };
    if (response.status === 400) return { state: 'invalid' };
    if (!response.ok) throw new Error(`Migration report request returned ${response.status}`);

    const { json: report, html } = await response.json();
    if (!report && typeof html === 'string') return { state: 'checking' };
    const outcome = report?.facts?.outcome;
    if (report?.schemaVersion !== 1 || report.experimentId !== experimentId
      || !['running', 'ready', 'failed', 'cancelled'].includes(outcome)) {
      throw new Error('Unexpected migration report');
    }
    if (outcome === 'running') return { state: 'checking' };

    // The last report can belong to a prior attempt, or precede the run's terminal status.
    const statusResponse = await request(statusUrl);
    if ([401, 403, 404].includes(statusResponse.status)) return { state: 'inaccessible' };
    if (!statusResponse.ok) throw new Error(`Migration status request returned ${statusResponse.status}`);

    const { status, stardustReplicaRun } = await statusResponse.json();
    const latestAttempt = stardustReplicaRun?.attempt;
    if (status !== outcome || (latestAttempt != null && latestAttempt !== report.attempt)) {
      return { state: 'checking' };
    }
    return outcome === 'ready' ? { state: 'ready', url: getCanvasUrl(report.facts) } : { state: outcome };
  }

  let timer;
  async function poll() {
    let update;
    try {
      update = await check();
    } catch (error) {
      if (signal.aborted) return;
      // eslint-disable-next-line no-console
      console.warn('Could not check migration status:', error);
      update = { state: 'retrying' };
    }
    if (signal.aborted) return;
    onUpdate(update);
    if (!signal.aborted && (update.state === 'checking' || update.state === 'retrying')) {
      timer = window.setTimeout(poll, POLL_INTERVAL_MS);
    }
  }

  if (!signal.aborted) {
    signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
    poll();
  }
}
