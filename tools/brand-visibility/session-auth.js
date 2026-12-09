const SESSION_CACHE_KEY = 'brand-visibility:spacecat-session:v1';
const EXPIRY_LEEWAY_MS = 30_000;

export const DEFAULT_API_BASE_URL = 'https://llmo.experiencecloud.live/api/v1';

// The IMS access token is posted to `${apiBase}/auth/login`, so the API base must
// never come from an untrusted source (e.g. a crafted `?llmo-api=` link).
const APPROVED_API_ORIGINS = new Set([
  'https://llmo.experiencecloud.live',
  'https://spacecat.experiencecloud.live',
]);
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

function currentPageHostname() {
  try {
    return window.location.hostname;
  } catch {
    return '';
  }
}

/**
 * Returns the normalized API base if it targets an approved origin, otherwise null.
 * Loopback APIs are only accepted when the extension itself is served from
 * loopback (local development), never from a deployed origin.
 */
export function approvedApiBase(apiBase, { pageHostname = currentPageHostname() } = {}) {
  let url;
  try {
    url = new URL(apiBase);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;

  const isLocalDev = LOOPBACK_HOSTNAMES.has(url.hostname)
    && LOOPBACK_HOSTNAMES.has(pageHostname)
    && (url.protocol === 'http:' || url.protocol === 'https:');
  if (!APPROVED_API_ORIGINS.has(url.origin) && !isLocalDev) return null;

  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

function sessionTokenExpiry(sessionToken) {
  try {
    const [, encodedPayload] = sessionToken.split('.');
    if (!encodedPayload) return null;
    const base64 = encodedPayload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const { exp } = JSON.parse(atob(padded));
    return Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

async function fingerprint(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function defaultSessionStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function removeCachedSession(storage) {
  try {
    storage?.removeItem(SESSION_CACHE_KEY);
  } catch {
    // Storage can be disabled or unavailable in a privacy-restricted iframe.
  }
}

function readCachedSession(storage, apiBase, accessTokenHash, now) {
  if (!storage) return null;
  try {
    const cached = JSON.parse(storage.getItem(SESSION_CACHE_KEY));
    if (cached?.apiBase !== apiBase || cached?.accessTokenHash !== accessTokenHash) return null;

    const expiresAt = sessionTokenExpiry(cached.sessionToken);
    if (!expiresAt || expiresAt <= now() + EXPIRY_LEEWAY_MS) {
      removeCachedSession(storage);
      return null;
    }
    return cached.sessionToken;
  } catch {
    removeCachedSession(storage);
    return null;
  }
}

function cacheSession(storage, record) {
  if (!storage) return;
  try {
    storage.setItem(SESSION_CACHE_KEY, JSON.stringify(record));
  } catch {
    // Storage can be disabled or unavailable in a privacy-restricted iframe.
  }
}

/**
 * Exchanges an IMS access token for a SpaceCat session token. The returned JWT
 * is cached for the current browser tab and reused until shortly before expiry.
 */
export async function getSpacecatSessionToken(apiBase, accessToken, {
  fetchImpl = fetch,
  storage = defaultSessionStorage(),
  now = Date.now,
  pageHostname = currentPageHostname(),
} = {}) {
  if (!accessToken) throw new Error('No Experience Workspace access token is available');

  const normalizedApiBase = approvedApiBase(apiBase, { pageHostname });
  if (!normalizedApiBase) throw new Error('The configured LLMO API endpoint is not approved');
  const accessTokenHash = await fingerprint(accessToken);
  const cached = readCachedSession(storage, normalizedApiBase, accessTokenHash, now);
  if (cached) return cached;

  const response = await fetchImpl(`${normalizedApiBase}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken }),
  });
  if (!response.ok) throw new Error(`Session token exchange failed (HTTP ${response.status})`);

  const { sessionToken } = await response.json();
  if (typeof sessionToken !== 'string' || !sessionToken) {
    throw new Error('Session token exchange returned no session token');
  }

  const expiresAt = sessionTokenExpiry(sessionToken);
  if (expiresAt && expiresAt > now() + EXPIRY_LEEWAY_MS) {
    cacheSession(storage, {
      apiBase: normalizedApiBase,
      accessTokenHash,
      sessionToken,
      expiresAt,
    });
  }
  return sessionToken;
}

export { sessionTokenExpiry };
