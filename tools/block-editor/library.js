import { config as libraryConfig, ADMIN_URLS } from './config.js';
import {
  normalizeBlockName, normalizeVariant, isMultiBlockConfigured,
  buildBlockFieldDefinitions, resolveBlockFields, blockFieldStructure, fieldSignature, matchFieldCount,
} from './fields.js';

const libraries = new Map();
const descriptions = new WeakMap();
let dependencies;

export function configureLibrary(actions) {
  dependencies = actions;
}

const firstSheet = (json) => {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.data)) return json.data;
  const name = json?.[':names']?.[0];
  const sheet = name ? json[name] : Object.values(json || {})
    .find((value) => Array.isArray(value?.data));
  if (Array.isArray(sheet?.data)) return sheet.data;
  throw new Error('The block library index does not contain a data sheet.');
};

export function getBlockTableHtml(block) {
  const [name, ...variants] = block.className.split(' ');
  const rows = [...block.children];
  const maxCols = Math.max(1, ...rows.map((row) => row.children.length));
  const table = document.createElement('table');
  table.setAttribute('border', '1');
  const header = table.insertRow().insertCell();
  header.colSpan = maxCols;
  header.textContent = variants.length ? `${name} (${variants.join(', ')})` : name;
  rows.forEach((row) => {
    const tr = table.insertRow();
    [...row.children].forEach((column, index) => {
      const cell = tr.insertCell();
      if (row.children.length < maxCols && index === row.children.length - 1) cell.colSpan = maxCols - index;
      cell.innerHTML = column.innerHTML;
    });
  });
  return table;
}

const CONTENT_ORIGINS = ['https://content.da.live', 'https://stage-content.da.live'];
const AEM_HOST = /^([^.]+)\.(?:aem|hlx)\.(?:page|live)$/;

const isDaContent = (url) => {
  try { return CONTENT_ORIGINS.includes(new URL(url).origin); } catch { return false; }
};

const isAdmin = (url) => {
  try { return new URL(url).origin === libraryConfig.admin; } catch { return false; }
};

function daSource(org, site, path, search, contentOrigin, fallback) {
  const owner = `${org.toLowerCase()}/${site.toLowerCase()}`;
  let file = path.replace(/\.plain\.html$/i, '.html');
  if (!/\.[^/]+$/.test(file)) file += '.html';
  const origin = contentOrigin
    || (libraryConfig.admin === ADMIN_URLS.stage ? CONTENT_ORIGINS[1] : CONTENT_ORIGINS[0]);
  return {
    url: `${libraryConfig.admin}/source/${owner}${file}${search}`,
    contentUrl: `${origin}/${owner}${file}${search}`,
    authenticated: true,
    fallback,
  };
}

export function toLibrarySource(input, { org, site } = {}) {
  const value = input.trim();
  const direct = { url: value, contentUrl: value, authenticated: false, fallback: null };
  if (value.startsWith('/') && !value.startsWith('//')) {
    if (libraryConfig.ref === 'local') return { ...direct, url: `${libraryConfig.live}${value}`, contentUrl: `${libraryConfig.live}${value}` };
    const { pathname, search } = new URL(value, 'https://localhost');
    const host = `${libraryConfig.ref}--${site}--${org}`.toLowerCase();
    return daSource(org, site, pathname, search, null, `https://${host}.aem.live${value}`);
  }
  let url;
  try { url = new URL(value); } catch {
    try {
      const resolved = new URL(value, window.location.href).href;
      return { ...direct, url: resolved, contentUrl: resolved };
    } catch { return direct; }
  }
  if (url.protocol !== 'https:' || url.port) return direct;
  const segments = url.pathname.split('/');
  const owned = (offset, contentOrigin, fallback) => {
    const [owner, repo, ...rest] = segments.slice(offset);
    return owner && repo ? daSource(owner, repo, `/${rest.join('/')}`, url.search, contentOrigin, fallback) : direct;
  };
  if (CONTENT_ORIGINS.includes(url.origin)) return owned(1, url.origin, value);
  if ([libraryConfig.admin, ...Object.values(ADMIN_URLS)].includes(url.origin) && segments[1] === 'source') {
    return owned(2, null, null);
  }
  const [, branch] = url.hostname.match(AEM_HOST) || [];
  const [ref, hostSite, hostOrg, ...extra] = branch?.split('--') || [];
  if (!ref || !hostSite || !hostOrg || extra.length) return direct;
  return daSource(hostOrg, hostSite, url.pathname, url.search, null, value);
}

function resolveDaImage(image, src, path, daRoot, { org, site } = {}) {
  const base = new URL(path);
  const host = image.dataset.daImgHost;
  if (CONTENT_ORIGINS.includes(`https://${host}`)) base.href = `https://${host}${base.pathname}${base.search}`;
  const [, sourceOrg, sourceSite] = daRoot.split('/');
  if (/^\/(?!\/)/.test(src)) {
    image.src = new URL(src.startsWith(`${daRoot}/`) ? src : `${daRoot}${src}`, base).href;
  } else if (src.startsWith('./media_')) {
    const sameSite = org?.toLowerCase() === sourceOrg.toLowerCase() && site?.toLowerCase() === sourceSite.toLowerCase();
    if (!sameSite) image.src = `https://${libraryConfig.ref.toLowerCase()}--${sourceSite}--${sourceOrg}.aem.page/${src.slice(2)}`;
  } else image.src = new URL(src, base).href;
}

export function parseVariants(source, path, context) {
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const daRoot = isDaContent(path) ? new URL(path).pathname.split('/').slice(0, 3).join('/') : null;
  doc.querySelectorAll('img').forEach((image) => {
    const src = image.getAttribute('src');
    if (src && (daRoot || src.startsWith('./'))) {
      try {
        if (daRoot) resolveDaImage(image, src, path, daRoot, context);
        else image.src = new URL(src.slice(2), `${new URL(path).origin}/`).href;
      } catch { /* relative source */ }
      if (daRoot) image.removeAttribute('data-da-img-host');
    }
  });
  const elements = [...doc.querySelectorAll('body > div, main > div')].flatMap((section) => [...section.children]);
  const blocks = [];
  let group;
  elements.forEach((element) => {
    if (element.classList.contains('library-container-start')) {
      group = document.createElement('div');
      group.dataset.isgroup = 'true';
      if (/^H[1-6]$/.test(element.previousElementSibling?.tagName || '')) group.dataset.groupheading = element.previousElementSibling.textContent;
    } else if (element.classList.contains('library-container-end') && group) {
      if (element.nextElementSibling?.classList.contains('library-metadata')) group.append(element.nextElementSibling.cloneNode(true));
      blocks.push(group);
      group = null;
    } else if (group) group.append(element.cloneNode(true));
    else if (element.tagName === 'DIV' && !element.classList.contains('library-metadata')) blocks.push(element);
  });
  return blocks.map((block) => {
    const previous = block.previousElementSibling?.classList.contains('library-metadata')
      ? block.previousElementSibling.previousElementSibling : block.previousElementSibling;
    const [name, ...variants] = block.className.split(' ');
    const item = { name: block.dataset.groupheading || (/^H[1-6]$/.test(previous?.tagName || '') ? previous.textContent : name), variants: variants.join(', ') || undefined };
    const metadata = (block.nextElementSibling?.classList.contains('library-metadata') && block.nextElementSibling)
      || (block.previousElementSibling?.classList.contains('library-metadata') && block.previousElementSibling)
      || block.querySelector('.library-metadata');
    [...(metadata?.children || [])].forEach((row) => {
      const key = row.children[0]?.textContent.trim().toLowerCase();
      const value = row.children[1];
      if (key === 'fields') item.fields = value?.querySelector('table')?.cloneNode(true) ?? value?.textContent.trim();
      else if (key && value?.textContent.trim()) item[key] = value.textContent.trim();
    });
    metadata?.remove();
    if (block.dataset.isgroup) {
      item.dom = document.createElement('div');
      [...block.children].forEach((child) => item.dom.append(child.tagName === 'DIV' ? getBlockTableHtml(child) : child.cloneNode(true)));
    } else item.dom = getBlockTableHtml(block);
    return item;
  });
}

async function fetchLibraryResource(source) {
  if (!source.authenticated || !isAdmin(source.url)) {
    return { response: await fetch(source.url), url: source.url, base: source.contentUrl };
  }
  const response = await dependencies.daFetch(source.url, { noRedirect: true });
  if (response.status !== 404 || !source.fallback) return { response, url: source.url, base: source.contentUrl };
  return {
    response: await fetch(source.fallback), url: source.fallback, base: source.fallback, fellBack: true,
  };
}

async function fetchJson(source) {
  const { response, url, fellBack } = await fetchLibraryResource(source);
  if (!response.ok) throw new Error(`Unable to fetch ${url}: ${response.status}`);
  return { index: await response.json(), document: fellBack ? source.fallback : source.contentUrl };
}

function plainHtml(value) {
  const url = new URL(value);
  if (!/\.(?:aem|hlx)\.(?:page|live)$/.test(url.hostname)) return value;
  url.pathname = `${url.pathname.replace(/(?:\.plain)?\.html$/i, '')}.plain.html`;
  return url.href;
}

async function getBlockVariants(source, context) {
  const {
    response, url, base, fellBack,
  } = await fetchLibraryResource(source.authenticated
    ? { ...source, fallback: source.fallback && plainHtml(source.fallback) }
    : { ...source, url: plainHtml(source.url) });
  if (!response.ok) throw new Error(`Unable to load block template ${url}: ${response.status}`);
  return {
    variants: parseVariants(await response.text(), base, context),
    document: fellBack ? source.fallback : source.contentUrl,
  };
}

async function load(org, site) {
  let sources;
  if (libraryConfig.library) sources = [libraryConfig.library];
  else {
    const { configs: fetched } = await dependencies.getEditorConfig();
    const configs = (fetched || []).filter((config) => config && !config.error).reverse();
    if (!configs.length) throw new Error(`Unable to load library configuration for ${org}/${site}.`);
    const rows = configs.flatMap((config) => config?.library?.data || []);
    const row = rows.find((entry) => entry.title?.trim().toLowerCase() === 'blocks'
      && (!entry.ref || entry.ref === 'main' || libraryConfig.ref === 'local' || entry.ref === libraryConfig.ref));
    if (!row) return { ext: null, blocks: [], options: [], editor: [] };
    sources = (row.path || '').split(',').map((path) => path.trim()).filter(Boolean);
  }
  const context = { org, site };
  const resolved = sources.map((path) => toLibrarySource(path, context));
  const loadedIndexes = await Promise.all(resolved.map(fetchJson));
  const indexes = loadedIndexes.map(({ index }) => index);
  const entries = indexes.flatMap(firstSheet).filter((entry) => entry.name && entry.path);
  const entrySources = entries.map((entry) => toLibrarySource(entry.path, context));
  const blocks = entries.map((entry, index) => ({ ...entry, path: entrySources[index].contentUrl }));
  // All variants are shared by fields, variant picker, and row templates.
  const results = await Promise.allSettled(entrySources.map((source) => getBlockVariants(source, context)));
  const warnings = results.flatMap((result, index) => (result.status === 'rejected' ? [{
    name: blocks[index].name,
    path: blocks[index].path,
    message: result.reason instanceof Error ? result.reason.message : String(result.reason),
  }] : []));
  const availableBlocks = blocks.flatMap((block, index) => (
    results[index].status === 'fulfilled' ? [{
      ...block,
      path: results[index].value.document,
      loadVariants: Promise.resolve(results[index].value.variants),
    }] : []));
  // eslint-disable-next-line no-console -- Recoverable template failures are console-only.
  if (warnings.length) console.warn('Some block templates could not be loaded:', warnings);
  if (blocks.length && !availableBlocks.length) {
    throw new Error(`No block templates could be loaded. ${warnings.map((warning) => warning.message).join('; ')}`);
  }
  return {
    ext: { sources: loadedIndexes.map(({ document }) => document) },
    blocks: availableBlocks,
    warnings,
    options: indexes.flatMap((index) => index.options?.data || []),
    editor: indexes.flatMap((index) => index.editor?.data || []),
  };
}

export function loadBlockLibrary(org, site) {
  if (!org || !site) return Promise.resolve({ ext: null, blocks: [], options: [], editor: [] });
  const key = `${org}/${site}`;
  if (!libraries.has(key)) {
    libraries.set(key, load(org, site).catch((error) => { libraries.delete(key); throw error; }));
  }
  return libraries.get(key);
}
export const loadBlockOptions = async (org, site) => (await loadBlockLibrary(org, site)).options;
export const isMultiBlock = async (org, site, name) => (
  isMultiBlockConfigured((await loadBlockLibrary(org, site)).editor, name)
);
export const resetBlockLibraryCache = () => libraries.clear();
export const resetBlockOptionsCache = resetBlockLibraryCache;

const blockTables = (item) => (item.dom.tagName === 'TABLE' ? [item.dom]
  : [...item.dom.children].filter((child) => child.tagName === 'TABLE'));

function fieldFit(candidate, { block, multi }) {
  if (!('fields' in candidate.item)) return 0;
  let definitions;
  try { definitions = buildBlockFieldDefinitions(candidate, { multi, includeIgnored: true }); } catch { return 1; }
  if (!block) return 2;
  if (!definitions.length) {
    return blockFieldStructure(block, { multi }) === blockFieldStructure(candidate.template, { multi }) ? 5 : 2;
  }
  const fields = resolveBlockFields(block, definitions);
  if (fields.some((field) => field.error)) return 2;
  if (fields.some((field) => field.absent)) return 4;
  const exact = fields.every((field) => {
    const cell = block.rows[field.multi ? 0 : field.rowIndex].cells[field.cellIndex];
    return fieldSignature(field) === field.signature
      && matchFieldCount(cell.fields, field.fieldCount).length === field.fieldCount;
  });
  return exact ? 5 : 3;
}

export async function getBlockFieldTemplate(blocks, name, variant, actions, selection = {}) {
  if (!descriptions.has(actions)) descriptions.set(actions, new Map());
  const cache = descriptions.get(actions);
  const variants = (await Promise.all(blocks.map(async (block) => (
    (await block.loadVariants).map((item) => ({ item, path: block.path }))
  )))).flat();
  const candidates = await Promise.all(variants.flatMap(({ item, path }) => (
    blockTables(item).map((dom) => ({ item: { ...item, dom }, path }))
  ))
    .map(async (candidate) => {
      const html = candidate.item.dom.outerHTML;
      if (!cache.has(html)) {
        cache.set(html, actions.describeBlock({ html }).catch((error) => { cache.delete(html); throw error; }));
      }
      return { ...candidate, template: await cache.get(html) };
    }));
  return candidates.filter(({ template }) => normalizeBlockName(template.name) === normalizeBlockName(name)
    && normalizeVariant(template.variant) === normalizeVariant(variant))
    .map((candidate) => ({ candidate, fit: fieldFit(candidate, selection) }))
    .reduce((best, entry) => (!best || entry.fit > best.fit ? entry : best), null)?.candidate || null;
}

export async function getBlockVariantOptions(blocks, name) {
  const found = new Set();
  (await Promise.all(blocks.map((block) => block.loadVariants))).flat().forEach((item) => {
    const headers = blockTables(item).map((table) => table.rows[0]?.textContent.trim());
    (headers.length ? headers : [null]).forEach((header) => {
      const match = (header || item.name || '').match(/^(.*\S)\s*\(([^)]+)\)\s*$/);
      const base = match?.[1] || (item.variants ? item.name : header || item.name);
      const variant = match?.[2] || item.variants;
      if (variant && normalizeBlockName(base) === normalizeBlockName(name)) found.add(variant);
    });
  });
  return [...found];
}

export async function getBlockVariantChoices(blocks, name) {
  const choices = new Map();
  const items = (await Promise.all(blocks.map((block) => block.loadVariants))).flat();
  items.forEach((item) => {
    const display = item.name?.match(/^(.*\S)\s*\(([^)]+)\)\s*$/);
    const grouped = item.dom.tagName !== 'TABLE';
    blockTables(item).forEach((table) => {
      const header = table.rows[0]?.textContent.trim() || '';
      const source = header.match(/^(.*\S)\s*\(([^)]+)\)\s*$/);
      if (!source || normalizeBlockName(source[1]) !== normalizeBlockName(name)) return;
      const value = source[2].trim();
      const label = grouped && normalizeBlockName(display?.[1]) !== normalizeBlockName(name)
        ? null : display?.[2]?.trim();
      choices.set(value, { value, label: label || value });
    });
  });
  return [...choices.values()];
}

export async function getMultiBlockTemplateRow(org, site, name) {
  const { blocks } = await loadBlockLibrary(org, site);
  const match = (await Promise.all(blocks.map((block) => block.loadVariants))).flat()
    .flatMap(blockTables).find((table) => {
      const header = table.rows[0]?.textContent.trim() || '';
      return normalizeBlockName(header.replace(/\s*\([^)]*\)\s*$/, '')) === normalizeBlockName(name);
    });
  return match?.rows[1] || null;
}
