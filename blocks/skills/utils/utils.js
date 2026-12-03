/**
 * Shared utilities for the skills editor app.
 * Inlined from da-nx/nx2/utils/utils.js — no external dependencies.
 */

export { DA_ORIGIN, daFetch } from './da-fetch.js';

/** Only allow safe slug characters to prevent path traversal via hash. */
const SAFE_SLUG = /^[a-zA-Z0-9_-]+$/;

function sanitizeSlug(value) {
  return value && SAFE_SLUG.test(value) ? value : undefined;
}

const parse = (location = window.location) => {
  const pathView = location.pathname.slice(1);
  const view = pathView === '' ? 'browse' : pathView;

  const hashPath = location.hash.slice(2);
  const [org, site, ...parts] = hashPath.split('/');
  return {
    view,
    org: sanitizeSlug(org),
    site: sanitizeSlug(site),
    path: parts?.join('/') || undefined,
  };
};

export const hashChange = (() => {
  const listeners = new Set();

  window.addEventListener('hashchange', () => {
    const state = parse();
    listeners.forEach((fn) => fn(state));
  });

  return {
    subscribe(fn) {
      listeners.add(fn);
      fn(parse());
      return () => listeners.delete(fn);
    },
  };
})();

export class HashController {
  constructor(host) {
    this.host = host;
    host.addController(this);
  }

  hostConnected() {
    this._unsubscribe = hashChange.subscribe((state) => {
      this.value = state;
      this.host.requestUpdate();
    });
  }

  hostDisconnected() {
    this._unsubscribe();
  }
}

async function fetchStyleSheet(path) {
  const resp = await fetch(path);
  if (!resp.ok) throw new Error(`Could not load ${path} (${resp.status})`);
  const sheet = new CSSStyleSheet();
  sheet.path = path;
  sheet.replaceSync(await resp.text());
  return sheet;
}

// Safari has no CSS module scripts: the import() rejects (it doesn't throw),
// so the fallback has to hang off the promise, not a try/catch.
export const loadStyle = (() => {
  const cache = {};

  return (supplied) => {
    const path = supplied.replace('.js', '.css');
    if (!cache[path]) {
      let attempt;
      try {
        attempt = import(path, { with: { type: 'css' } }).then(({ default: sheet }) => sheet);
      } catch {
        attempt = Promise.reject();
      }
      cache[path] = attempt.catch(() => fetchStyleSheet(path));
    }
    return cache[path];
  };
})();
