const LABS_ORIGINS = new Map([
  ['prod', 'https://labs.of1.live'],
  ['dev', 'https://dev-labs.of1.live'],
  ['dev-bosschae', 'https://of1-labs-service-dev-bosschae.franklin-prod.workers.dev'],
]);
const POLL_INTERVAL_MS = 30_000;

export function getMigrationConfig(search) {
  const params = new URLSearchParams(search);
  if (!params.has('experimentId')) return null;

  const experimentId = params.get('experimentId');
  if (!/^[\w-]+$/.test(experimentId)) throw new Error('Invalid migration experiment ID');

  const attempt = params.get('attempt');
  if (attempt !== null && !/^[1-9]\d{0,4}$/.test(attempt)) throw new Error('Invalid migration attempt');

  const origin = LABS_ORIGINS.get(params.get('environment') || 'prod');
  if (!origin) throw new Error('Invalid Labs environment');

  const reportUrl = new URL(`/api/experiments/${encodeURIComponent(experimentId)}/replica/report.json`, origin);
  if (attempt) reportUrl.searchParams.set('attempt', attempt);

  return { experimentId, attempt, reportUrl: reportUrl.href };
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

function getSourceHostname(sourceUrl) {
  if (typeof sourceUrl !== 'string') return '';
  try {
    const { protocol, hostname } = new URL(sourceUrl);
    return protocol === 'https:' || protocol === 'http:' ? hostname : '';
  } catch {
    return '';
  }
}

export function pollMigration({ experimentId, attempt, reportUrl }, daFetch, onUpdate, signal) {
  async function check() {
    const response = await daFetch(reportUrl, {
      signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
    });
    if (response.status === 404) {
      const { error } = await response.json();
      return { state: error === 'report_not_found' ? 'checking' : 'inaccessible' };
    }
    if (response.status === 401 || response.status === 403) return { state: 'inaccessible' };
    if (response.status === 400) return { state: 'invalid' };
    if (!response.ok) throw new Error(`Migration report request returned ${response.status}`);

    const report = await response.json();
    const outcome = report?.facts?.outcome;
    if (report?.schemaVersion !== 1 || report.experimentId !== experimentId
      || (attempt && report.attempt !== Number(attempt))
      || !['running', 'ready', 'failed', 'cancelled'].includes(outcome)) {
      throw new Error('Unexpected migration report');
    }
    if (outcome === 'running') {
      return {
        state: outcome,
        sourceHostname: getSourceHostname(report.facts.sourceUrl),
        statusUrl: `https://aemcoder.adobe.io/auto/status/${encodeURIComponent(experimentId)}`,
      };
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
    if (!signal.aborted && ['checking', 'running', 'retrying'].includes(update.state)) {
      timer = window.setTimeout(poll, POLL_INTERVAL_MS);
    }
  }

  if (!signal.aborted) {
    signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
    poll();
  }
}
