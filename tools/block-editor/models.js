import { normalizeBlockName } from './fields.js';

const models = new Map();
const className = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MODEL_VERSION = 1;

export function resetBlockModelCache() {
  models.clear();
}

const toClass = (value) => normalizeBlockName(value).replaceAll(' ', '-');

// A missing model.json is no model (null); an unreadable or invalid one is an error.
async function fetchModels(url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Unable to load ${url}: ${response.status}`);
  const json = await response.json();
  const ids = new Set();
  const valid = Array.isArray(json) && json.length && json.every((model) => {
    if (typeof model?.id !== 'string' || !Array.isArray(model.fields)
      || model.ew?.version !== MODEL_VERSION) return false;
    const classes = model.id.split('.');
    if (classes.some((token) => !className.test(token))
      || new Set(classes).size !== classes.length || ids.has(model.id)) return false;
    ids.add(model.id);
    return true;
  });
  if (!valid) {
    throw new Error(`${url} must contain a non-empty array of models with unique class-based ids (such as hero.compact), fields arrays and "ew": { "version": ${MODEL_VERSION} }.`);
  }
  return json;
}

export async function loadBlockModel(origin, name, variant = '') {
  if (!origin) return null;
  const slug = toClass(name);
  if (!className.test(slug)) return null;
  const url = new URL(`/blocks/${slug}/model.json`, origin).href;
  if (!models.has(url)) {
    const loading = fetchModels(url);
    models.set(url, loading);
    loading.catch(() => { if (models.get(url) === loading) models.delete(url); });
  }
  const definitions = await models.get(url);
  if (!definitions) return null;
  const variants = new Set((variant || '').split(',').map(toClass).filter(Boolean));
  const matches = definitions.map((model) => ({ model, classes: model.id.split('.') }))
    .filter(({ classes }) => classes[0] === slug && classes.slice(1).every((token) => variants.has(token)))
    .sort((a, b) => b.classes.length - a.classes.length);
  const block = [slug, ...variants].join('.');
  const library = { model: null, notice: `No model matches ${block}; using library fields.` };
  if (!matches.length) return library;
  const best = matches.filter(({ classes }) => classes.length === matches[0].classes.length);
  if (best.length === 1) return { model: best[0].model, notice: '' };
  const ids = best.map(({ model }) => model.id).join(', ');
  const base = definitions.find((model) => model.id === slug);
  return base
    ? { model: base, notice: `Equally specific models match ${block} (${ids}); using ${slug}.` }
    : { ...library, notice: `Equally specific models match ${block} (${ids}); using library fields.` };
}
