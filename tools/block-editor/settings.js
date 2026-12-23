import { SETTINGS_PATH, loadSiteSettings, siteSettingsUrl } from './library.js';

const SETTINGS = 'Block Editor settings';
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Choices from a list of `{ name, value }` text pairs. `error` is `'pairs'` when the list is empty or malformed,
 * and `'unique'` when a value repeats.
 */
export function parseOptionList(options) {
  const values = Array.isArray(options) ? options.map((option) => {
    if (typeof option?.name !== 'string' || typeof option.value !== 'string') return null;
    const value = option.value.trim();
    return value ? { title: option.name.trim() || value, value } : null;
  }) : [];
  if (!values.length || values.includes(null)) return { error: 'pairs' };
  if (new Set(values.map(({ value }) => value)).size !== values.length) return { error: 'unique' };
  return { values };
}

/**
 * The site's settings file at `codeOrigin` as `{ href, json }`. `json` is `undefined` when there is no file,
 * and `failed` is set when it could not be loaded.
 */
export async function loadSettings(codeOrigin) {
  const href = siteSettingsUrl(codeOrigin);
  if (!href) return { href };
  try {
    return { href, json: await loadSiteSettings(href) };
  } catch {
    return { href, failed: true };
  }
}

/** The option list named `key` under `options` in the settings file, or an error naming the file and the key. */
export function namedOptions(settings, key) {
  const file = settings?.href || SETTINGS_PATH;
  const at = `${SETTINGS}: ${file}`;
  if (settings?.failed) return { error: `${at} could not be loaded, so the option list "${key}" is unavailable.` };
  const { json } = settings ?? {};
  if (json !== undefined && !isObject(json)) return { error: `${at} must hold an object, so "${key}" is unavailable.` };
  const lists = json?.options;
  if (lists !== undefined && !isObject(lists)) {
    return { error: `${at}: options must be an object of named option lists, so "${key}" is unavailable.` };
  }
  if (!lists || !Object.hasOwn(lists, key)) return { error: `${at} has no option list "${key}".` };
  const { values, error } = parseOptionList(lists[key]);
  if (error === 'unique') return { error: `${at}: option list "${key}" repeats a value; values must be unique.` };
  if (error) return { error: `${at}: option list "${key}" must be a non-empty list of { name, value } text pairs.` };
  return { values };
}
