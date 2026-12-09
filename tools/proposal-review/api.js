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

  async request(url, options, label, allowMissing = false) {
    const response = await this.fetch(url, { ...options, cache: 'no-store' });
    if (!response.ok && !(allowMissing && response.status === 404)) {
      throw new Error(`${label} (${response.status}).`);
    }
    return response;
  }

  async manifest(id, allowMissing = false) {
    if (!this.owns(id)) throw new Error('This snapshot does not belong to your current user.');
    const response = await this.request(`${this.snapshotBase}/${id}`, {}, 'Could not load snapshot', allowMissing);
    if (response.status === 404) return null;
    const { manifest } = await response.json();
    if (manifest?.id !== id || !Array.isArray(manifest.resources)) {
      throw new Error(`Invalid snapshot manifest for ${id}.`);
    }
    if (manifest.locked) throw new Error('This snapshot is locked. Unlock it through its review workflow before managing it.');
    return manifest;
  }

  capturedPage(manifest, webPath) {
    const page = this.page(manifest.id, webPath);
    if (!page || !manifest.resources.some((resource) => (
      resource?.path === webPath && resource.status === 200
    ))) throw new Error(`Not an editable captured HTML page: ${webPath}.`);
    return page;
  }

  async readSource(path) {
    const response = await this.request(`${ADMIN}/source${path}`, {}, `Could not read ${path}`);
    return response.text();
  }

  async writeSource(path, content) {
    const body = new FormData();
    body.append('data', new Blob([content], { type: 'text/html' }), path.split('/').pop());
    await this.request(`${ADMIN}/source${path}`, { method: 'POST', body }, `Could not save ${path}`);
  }

  async acceptPage(id, webPath) {
    const page = this.capturedPage(await this.manifest(id), webPath);
    await this.writeSource(page.baseline, await this.readSource(page.path));
  }

  async acceptSnapshot(id) {
    const manifest = await this.manifest(id);
    const pages = [...new Map(manifest.resources.map((resource) => {
      const page = this.capturedPage(manifest, resource?.path);
      if (resource.status !== 200) throw new Error(`Cannot accept resource ${resource.path} with status ${resource.status}.`);
      return [page.path, page];
    })).values()];
    if (!pages.length) throw new Error('This snapshot has no captured HTML pages to accept.');
    // Read every candidate before overwriting any original.
    const contents = await mapLimited(pages, (page) => this.readSource(page.path));
    let accepted = 0;
    for (const [index, page] of pages.entries()) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await this.writeSource(page.baseline, contents[index]);
        accepted += 1;
      } catch (error) {
        throw new Error(`${accepted} of ${pages.length} pages accepted before failure. ${error.message} No content was published; the snapshot is retained.`);
      }
    }
    return accepted;
  }

  async resetPage(id, webPath) {
    const page = this.capturedPage(await this.manifest(id), webPath);
    await this.writeSource(page.path, await this.readSource(page.baseline));
    const previewPath = page.path.slice(this.siteRoot.length).replace(/\.html$/, '');
    try {
      await this.request(`https://admin.hlx.page/preview${this.siteRoot}/main${previewPath}`, {
        method: 'POST',
      }, 'Could not refresh snapshot preview');
      this.capturedPage(await this.manifest(id), webPath);
    } catch (error) {
      throw new Error(`Snapshot source was reset, but its review preview could not be verified. Retry Reset page to refresh it. ${error.message}`);
    }
  }

  async scrapSnapshot(id) {
    const manifest = await this.manifest(id, true);
    const paths = [...new Set((manifest?.resources || []).map((resource) => resource?.path))];
    if (paths.some((path) => typeof path !== 'string' || !path.startsWith('/') || path.includes('*')
      || (path !== '/' && !safeSegments(path.slice(1))))) {
      throw new Error('The snapshot contains an unsafe resource path; nothing was deleted.');
    }
    for (let index = 0; index < paths.length; index += 200) {
      // Exact-path batches stay synchronous and also remove orphaned manifest entries.
      // eslint-disable-next-line no-await-in-loop
      await this.request(`${this.snapshotBase}/${id}/*`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: paths.slice(index, index + 200), delete: true }),
      }, 'Could not remove captured snapshot resources');
    }
    const captured = await this.manifest(id, true);
    if (captured?.resources.length) throw new Error('Captured resources remain. Retry Scrap snapshot.');
    const sourceRoot = `${this.root}/${id}`;
    let continuationToken;
    const tokens = new Set();
    do {
      const body = new FormData();
      if (continuationToken) body.append('continuation-token', continuationToken);
      // eslint-disable-next-line no-await-in-loop
      const response = await this.request(`${ADMIN}/source${sourceRoot}`, {
        method: 'DELETE', body,
      }, 'Could not delete snapshot source files', true);
      if (response.status !== 206) break;
      // eslint-disable-next-line no-await-in-loop
      ({ continuationToken } = await response.json());
      if (!continuationToken || tokens.has(continuationToken)) {
        throw new Error('Snapshot source deletion did not finish. Retry Scrap snapshot.');
      }
      tokens.add(continuationToken);
    } while (continuationToken);
    const listing = await this.request(`${ADMIN}/list${sourceRoot}`, {}, 'Could not verify snapshot source deletion', true);
    if (listing.status !== 404) {
      const remaining = await listing.json();
      if (!Array.isArray(remaining) || remaining.length) {
        throw new Error('Some snapshot source files remain. Check your delete permissions and retry Scrap snapshot.');
      }
    }
    const remaining = await this.manifest(id, true);
    if (remaining?.resources.length) throw new Error('Captured resources remain. Retry Scrap snapshot.');
    await this.request(`${this.snapshotBase}/${id}`, { method: 'DELETE' }, 'Could not delete snapshot manifest', true);
    const check = await this.request(`${this.snapshotBase}/${id}`, {}, 'Could not verify snapshot deletion', true);
    if (check.status !== 404) throw new Error('The snapshot still exists. Retry Scrap snapshot.');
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
