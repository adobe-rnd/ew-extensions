import { normalizeBlockName } from './fields.js';

const SCALARS = new Set(['string', 'number', 'boolean']);

export const labelKey = (value) => `${value ?? ''}`.trim().toLowerCase().replace(/\s+/g, ' ');

export const splitTokens = (text) => (typeof text === 'string'
  ? text.split(',').map((token) => token.trim()).filter(Boolean) : []);

const tokens = (value) => [...new Set(splitTokens(value).map(normalizeBlockName).filter(Boolean))];

// A token that normalizes to empty (e.g. `-`) keeps its exact spelling as an opaque identity;
// the leading space can never occur in a normalized name.
const identity = (token) => normalizeBlockName(token) || ` ${token}`;

export const tokenKeys = (variant) => [...new Set(splitTokens(variant).map(identity))];

export function hasToken(variant, token) {
  const key = typeof token === 'string' && normalizeBlockName(token);
  return !!key && tokenKeys(variant).includes(key);
}

export function sameTokens(a, b) {
  const left = new Set(tokenKeys(a));
  const right = tokenKeys(b);
  return left.size === right.length && right.every((key) => left.has(key));
}

/** Added tokens take the place of the first removed one, else go at the end. */
export function replaceTokens(variant, remove = [], add = []) {
  const removed = new Set(remove.map(normalizeBlockName));
  const kept = new Map();
  let anchor;
  for (const token of splitTokens(variant)) {
    const key = identity(token);
    if (removed.has(key)) anchor ??= kept.size;
    else if (!kept.has(key)) kept.set(key, token);
  }
  const added = new Map();
  for (const token of add.map((value) => value.trim())) {
    const key = normalizeBlockName(token);
    if (key && !kept.has(key) && !added.has(key)) added.set(key, token);
  }
  return [...kept.values()].toSpliced(anchor ?? kept.size, 0, ...added.values()).join(', ');
}

function readCells(row) {
  const cells = new Map();
  for (const [header, value] of Object.entries(row)) {
    const name = header.trim().toLowerCase();
    if (!cells.has(name)) cells.set(name, SCALARS.has(typeof value) ? `${value}`.trim() : '');
  }
  return cells;
}

// `variant: <group>` keys reserve the namespace; anything else is a regular option list.
function groupName(key = '') {
  const colon = key.indexOf(':');
  return colon >= 0 && key.slice(0, colon).trimEnd().toLowerCase() === 'variant' ? key.slice(colon + 1).trim() : null;
}

const isRow = (row) => !!row && typeof row === 'object' && !Array.isArray(row);

export const isVariantGroupRow = (row) => isRow(row) && groupName(readCells(row).get('key')) !== null;

function toChoice(entry) {
  const equals = entry.indexOf('=');
  const value = entry.slice(equals + 1).trim();
  return { value, label: (equals < 0 ? '' : entry.slice(0, equals).trim()) || value };
}

/** Builds a variant group from `{ label, value }` choices, as read from the options sheet or a model. */
export function variantGroup(name, type, list) {
  const choices = new Map();
  for (const choice of list) {
    const key = normalizeBlockName(choice.value);
    if (key && !choices.has(key)) choices.set(key, choice);
  }
  if (!choices.size) return null;
  // A comma or closing parenthesis cannot round-trip through `Name (a, b)`.
  const writable = ({ value }) => !value.includes(',') && !value.includes(')');
  const all = [...choices.values()];
  return {
    name, type, options: all.filter(writable), unusable: all.filter((choice) => !writable(choice)),
  };
}

function toGroup(cells, block) {
  const name = groupName(cells.get('key'));
  if (!name || !tokens(cells.get('blocks')).includes(block)) return null;
  const type = cells.get('type')?.toLowerCase() === 'many' ? 'many' : 'one';
  return variantGroup(name, type, (cells.get('values') ?? '').split('|').map(toChoice));
}

/** `all` is no wildcard here, and a later row replaces a group. */
export function getVariantGroups(rows, name) {
  const block = normalizeBlockName(name);
  if (!block) return [];
  const groups = new Map();
  for (const row of rows.filter(isRow)) {
    const group = toGroup(readCells(row), block);
    if (group) groups.set(labelKey(group.name), group);
  }
  return [...groups.values()];
}
