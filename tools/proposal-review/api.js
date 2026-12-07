const ADMIN = 'https://admin.da.live';
const SNAPSHOTS = 'https://admin.hlx.page/snapshot';

function safeSegments(path) {
  return typeof path === 'string' && !/[%\\?#\s]/.test(path)
    && ![...path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    && path.split('/').every((part) => part && !part.startsWith('.'));
}

export async function getUserKey(token) {
  let userId;
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    userId = JSON.parse(new TextDecoder().decode(bytes)).user_id;
  } catch { /* Missing or opaque tokens cannot identify the current user. */ }
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new Error('Your signed-in user could not be identified. Reopen the extension after signing in.');
  }
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(userId));
  return [...new Uint8Array(hash)].slice(0, 4)
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function mapLimited(items, callback) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      results[index] = await callback(items[index]);
    }
  }));
  return results;
}

export class ProposalReview {
  constructor({
    org, site, userKey, daFetch,
  }) {
    const dnsName = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
    if (!dnsName.test(org) || !dnsName.test(site)
      || typeof org !== 'string' || typeof site !== 'string') {
      throw new Error('Open this extension in an Experience Workspace site.');
    }
    if (!/^[a-f0-9]{8}$/.test(userKey)) throw new Error('A signed-in user key is required.');
    if (typeof daFetch !== 'function') throw new Error('Authenticated fetching is unavailable.');
    this.siteRoot = `/${org}/${site}`;
    this.root = `${this.siteRoot}/.snapshots`;
    this.snapshotBase = `${SNAPSHOTS}/${org}/${site}/main`;
    this.org = org;
    this.site = site;
    this.userKey = userKey;
    this.fetch = daFetch;
  }

  owns(id) {
    return typeof id === 'string'
      && new RegExp(`^ai-change-${this.userKey}-[a-z0-9]{6}$`).test(id)
      && `${id}--main--${this.site}--${this.org}`.length <= 63;
  }

  page(id, webPath) {
    if (!this.owns(id) || typeof webPath !== 'string' || !webPath.startsWith('/')) return null;
    const sourcePath = webPath === '/' ? '/index' : webPath;
    if (!safeSegments(sourcePath.slice(1)) || /\.[^/]+$/.test(sourcePath)) return null;
    return {
      path: `${this.root}/${id}${sourcePath}.html`,
      baseline: `${this.siteRoot}${sourcePath}.html`,
      webPath,
      reviewUrl: `https://${id}--main--${this.site}--${this.org}.aem.reviews${webPath}`,
    };
  }

  async json(url) {
    const response = await this.fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not load snapshots (${response.status}).`);
    return response.json();
  }

  async list() {
    const result = await this.json(this.snapshotBase);
    if (!Array.isArray(result.snapshots)) throw new Error('Invalid snapshot listing.');
    const ids = [...new Set(result.snapshots.filter((id) => this.owns(id)))].sort().reverse();
    return mapLimited(ids, async (id) => {
      const { manifest } = await this.json(`${this.snapshotBase}/${id}`);
      if (manifest?.id !== id || !Array.isArray(manifest.resources)) {
        throw new Error(`Invalid snapshot manifest for ${id}.`);
      }
      const paths = [...new Set(manifest.resources
        .filter((resource) => resource?.status === 200).map((resource) => resource.path))];
      const pages = await mapLimited(paths, async (webPath) => {
        const page = this.page(id, webPath);
        if (!page) return null;
        const response = await this.fetch(`${ADMIN}/source${page.path}`, {
          method: 'HEAD', cache: 'no-store',
        });
        if ([403, 404].includes(response.status)) return null;
        if (!response.ok) throw new Error(`Could not check snapshot source (${response.status}).`);
        return page;
      });
      return {
        id,
        title: typeof manifest.title === 'string' ? manifest.title : id,
        pages: pages.filter(Boolean).sort((a, b) => a.webPath.localeCompare(b.webPath)),
      };
    });
  }
}
