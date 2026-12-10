import { normalizeBlockName } from './fields.js';

// Plain signed decimals only: Number() alone would also accept hex, binary, octal and exponents.
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

function parseDecimal(text) {
  const number = typeof text === 'string' && DECIMAL.test(text) ? Number(text) : NaN;
  return Number.isFinite(number) ? number : null;
}

export const splitTokens = (text) => (typeof text === 'string'
  ? text.split(',').map((token) => token.trim()).filter(Boolean) : []);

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

/** Builds a variant group from `{ label, value }` choices, as read from a model's classes fields. */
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

const characters = (n) => `${n} character${n === 1 ? '' : 's'}`;

// Text measures length in code points against whole, non-negative bounds; numbers compare values.
const MEASURES = {
  text: {
    read: (text) => [...text].length,
    bound: (n) => (Number.isInteger(n) && n >= 0 ? n : null),
    min: (n) => `Use at least ${characters(n)}.`,
    max: (n) => `Use ${characters(n)} or fewer.`,
  },
  number: {
    read: (text) => parseDecimal(text.trim()),
    bound: (n) => n,
    min: (n, text) => `Use a number greater than or equal to ${text}.`,
    max: (n, text) => `Use a number less than or equal to ${text}.`,
  },
};

/** Bounds with min > max are ignored. Messages never include the value or its length. */
export function validateValue(value, config) {
  const issue = (message) => ({ severity: config.severity === 'warning' ? 'warning' : 'error', message });
  const text = String(value ?? '');
  if (config.required === true && !text.trim()) return [issue('Required')];
  if (!text) return [];
  const measure = config.type === 'number' ? MEASURES.number : MEASURES.text;
  const size = measure.read(text);
  if (size === null) return [issue('Enter a number.')];
  const min = measure.bound(parseDecimal(config.min));
  const max = measure.bound(parseDecimal(config.max));
  if (min !== null && max !== null && min > max) return [];
  return [
    min !== null && size < min && issue(measure.min(min, config.min)),
    max !== null && size > max && issue(measure.max(max, config.max)),
  ].filter(Boolean);
}
