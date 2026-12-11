import { loadConfigForWrite, saveDaConfig } from '../../blocks/skills/skills-editor-api.js';

export function parseOrgSite(raw) {
  const normalized = (raw || '').trim().replace(/^\/+/, '').replace(/\/+$/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  return { org: parts[0], site: parts[1] };
}

export function hasEwEnabled(json) {
  if (!json) return false;
  const flagRows = json.flags?.data;
  if (!Array.isArray(flagRows)) return false;
  return flagRows.some((r) => r.key === 'ew.enabled' && String(r.value).toLowerCase() === 'true');
}

export function buildConfigWithEwEnabled(existingJson) {
  const newRow = { key: 'ew.enabled', value: 'true' };
  const result = { ...(existingJson ?? {}) };
  const existingFlags = Array.isArray(result.flags?.data) ? result.flags.data : [];
  const filtered = existingFlags.filter((r) => r.key !== 'ew.enabled');
  result.flags = { ...(result.flags ?? {}), data: [...filtered, newRow] };
  return result;
}

function failure({ missing, status, error }) {
  if (missing) return { status: 'missing' };
  if (status === 401 || status === 403) return { status: 'error', error: 'permission' };
  return { status: 'error', error: error || `Unexpected server error (HTTP ${status})` };
}

// DA's POST /config replaces the whole config and keeps no history (#114), so
// this only writes on top of a fresh, recognisable read (the #96 guard). A 404
// may be a config that hasn't propagated yet: it is reported as 'missing' and a
// fresh config is only created when the user explicitly asks (createIfMissing),
// after yet another fresh read still says 404. Omit `site` for the org config.
export async function enableEwConfig(org, site, { createIfMissing = false } = {}) {
  const loaded = await loadConfigForWrite(org, site);
  if (!loaded.ok && !(loaded.missing && createIfMissing)) return failure(loaded);
  if (loaded.ok && hasEwEnabled(loaded.cfg)) return { status: 'exists' };
  const saved = await saveDaConfig(org, site, buildConfigWithEwEnabled(loaded.cfg));
  return saved.ok ? { status: 'written' } : failure(saved);
}

const SIDEKICK_EDIT_URL = 'https://da.live/canvas#/{{org}}/{{site}}{{pathname}}';

export function hasCorrectSidekickConfig(json) {
  return json?.editUrlPattern === SIDEKICK_EDIT_URL;
}

export function buildUpdatedSidekickConfig(existingJson) {
  if (!existingJson) return { project: 'Experience Workspace Project', editUrlPattern: SIDEKICK_EDIT_URL };
  return { ...existingJson, editUrlPattern: SIDEKICK_EDIT_URL };
}
