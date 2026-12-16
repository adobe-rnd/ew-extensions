import { normalizeBlockName } from './fields.js';

const models = new Map();

export function resetBlockModelCache() {
  models.clear();
}

export async function loadBlockModel(origin, name) {
  if (!origin) return null;
  const slug = normalizeBlockName(name).replaceAll(' ', '-');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  const url = new URL(`/blocks/${slug}/model.json`, origin).href;
  if (!models.has(url)) {
    const loading = (async () => {
      const response = await fetch(url, { cache: 'no-cache' });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Unable to load ${url}: ${response.status}`);
      const json = await response.json();
      if (!Array.isArray(json) || json.length !== 1 || !json[0]
        || typeof json[0].id !== 'string' || !json[0].id.trim()
        || !Array.isArray(json[0].fields)) {
        throw new Error(`${url} must contain an array with one model with an id and fields array.`);
      }
      return json[0];
    })();
    models.set(url, loading);
    loading.catch(() => { if (models.get(url) === loading) models.delete(url); });
  }
  return models.get(url);
}
