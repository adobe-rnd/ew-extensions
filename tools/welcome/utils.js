const EXPIRY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_CONTENT_URL = 'https://main--aemnew--aemsites.aem.live/welcome/welcome-frescopa';

/**
 * Returns the URL to load the welcome content from: the `content` query
 * parameter if it is a valid http(s) URL, otherwise the default.
 */
export function getContentUrl(search = '') {
  const param = new URLSearchParams(search).get('content');
  if (!param) return DEFAULT_CONTENT_URL;
  try {
    const url = new URL(param);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    // invalid URL — fall back to default
  }
  return DEFAULT_CONTENT_URL;
}

export function getTransferUrl({ org, repo, site = repo, branch = 'main' } = {}, search = '') {
  const isHostPart = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9-]*$/i.test(value);
  const ref = typeof branch === 'string' && branch.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  if (![org, site, ref].every(isHostPart)) return null;

  const previewUrl = `https://${ref}--${site.toLowerCase()}--${org.toLowerCase()}.aem.page`;
  const transferUrl = new URL('https://aemcoder.adobe.io/transfer');
  transferUrl.searchParams.set('fromPreviewUrl', previewUrl);
  const params = new URLSearchParams(search);
  const runId = params.get('runId')?.trim() || params.get('experimentId')?.trim();
  if (runId) transferUrl.searchParams.set('runId', runId);
  return transferUrl.href;
}

export function storageKey(url) {
  return `da-onboarding-${url}`;
}

export function loadProgress(url) {
  try {
    const raw = localStorage.getItem(storageKey(url));
    if (!raw) return null;
    const { completedSteps, activeStep, savedAt } = JSON.parse(raw);
    if (Date.now() - savedAt > EXPIRY_MS) {
      localStorage.removeItem(storageKey(url));
      return null;
    }
    return { completedSteps: new Set(completedSteps), activeStep };
  } catch {
    return null;
  }
}

export function saveProgress(url, completedSteps, activeStep) {
  localStorage.setItem(storageKey(url), JSON.stringify({
    completedSteps: [...completedSteps],
    activeStep,
    savedAt: Date.now(),
  }));
}

export function clearProgress(url) {
  localStorage.removeItem(storageKey(url));
}

export function getNextActiveStep(completedSteps, currentActiveStep, totalSteps) {
  for (let i = currentActiveStep + 1; i < totalSteps; i += 1) {
    if (!completedSteps.has(i)) return i;
  }
  for (let i = 0; i < currentActiveStep; i += 1) {
    if (!completedSteps.has(i)) return i;
  }
  return currentActiveStep;
}

export function isComplete(completedSteps, totalSteps) {
  // Use === not >= — a set larger than totalSteps would indicate a bug upstream
  return completedSteps.size === totalSteps;
}

export function parseWelcomeBlock(block) {
  const rows = [...block.children];
  let welcome = null;
  const steps = [];

  rows.forEach((row) => {
    const cols = [...row.children];
    const stepLabelEl = cols[0]?.querySelector('h5');
    const contentEl = cols[1];
    const action = cols[2]?.textContent.trim() || '';

    if (!stepLabelEl) {
      const titleEl = contentEl?.querySelector('h2');
      const paras = [...(contentEl?.querySelectorAll('p') || [])];
      const ctaEl = contentEl?.querySelector('a');
      const descClone = paras[0]?.cloneNode(true);
      descClone?.querySelectorAll('a').forEach((a) => a.remove());
      welcome = {
        title: titleEl?.textContent.trim() || '',
        description: descClone?.textContent.replace(/\s+/g, ' ').trim() || '',
        ctaText: ctaEl?.textContent.trim() || 'Start the tour',
      };
    } else {
      const titleEl = contentEl?.querySelector('h3');
      const paras = [...(contentEl?.querySelectorAll('p') || [])];
      const descPara = paras.find((p) => !p.querySelector('strong > a'));
      steps.push({
        label: stepLabelEl.textContent.trim(),
        title: titleEl?.textContent.trim() || '',
        description: descPara?.textContent.trim() || '',
        action,
      });
    }
  });

  return { welcome, steps };
}
