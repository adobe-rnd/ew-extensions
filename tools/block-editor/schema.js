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

// A small reduce instead of Map.groupBy (ES2024), which needs Safari 17.4+.
export const groupBy = (items, keyOf) => items.reduce((groups, item) => {
  const key = keyOf(item);
  groups.set(key, [...(groups.get(key) ?? []), item]);
  return groups;
}, new Map());

// UE `condition` is JsonLogic. EW evaluates this subset, with json-logic-js's meaning for each operator.
export const CONDITION_OPERATORS = new Set(['var', '==', '===', '!=', '!==', '!', '!!', 'and', 'or', 'in']);
const truthy = (value) => (Array.isArray(value) ? value.length > 0 : !!value);
const argsOf = (rule, op) => [rule[op]].flat();

/** The field names a condition reads; document.js has already rejected anything outside the subset. */
export function conditionVars(rule) {
  if (Array.isArray(rule)) return rule.flatMap(conditionVars);
  if (!rule || typeof rule !== 'object') return [];
  const [op] = Object.keys(rule);
  return op === 'var' ? [argsOf(rule, op)[0]] : argsOf(rule, op).flatMap(conditionVars);
}

/* eslint-disable eqeqeq -- JsonLogic `==` and `!=` are JavaScript's loose comparisons. */
const COMPARE = {
  '==': (a, b) => a == b,
  '===': (a, b) => a === b,
  '!=': (a, b) => a != b,
  '!==': (a, b) => a !== b,
};
/* eslint-enable eqeqeq */

export function evaluateCondition(rule, read) {
  if (Array.isArray(rule)) return rule.map((entry) => evaluateCondition(entry, read));
  if (!rule || typeof rule !== 'object') return rule;
  const [op] = Object.keys(rule);
  const args = argsOf(rule, op);
  if (op === 'var') return read(args[0]);
  const values = args.map((arg) => evaluateCondition(arg, read));
  if (COMPARE[op]) return COMPARE[op](values[0], values[1]);
  if (op === '!') return !truthy(values[0]);
  if (op === '!!') return truthy(values[0]);
  if (op === 'in') return typeof values[1]?.includes === 'function' && values[1].includes(values[0]);
  // `and` returns the first falsy value or the last one; `or` the first truthy value or the last one.
  const stop = values.findIndex((value) => truthy(value) === (op === 'or'));
  return values[stop === -1 ? values.length - 1 : stop];
}

/**
 * Model fields with a `condition` show when it is true. A `var` reads the field with that name in the
 * same item; a hidden field reads as empty, so its dependents hide with it unless the rule says otherwise.
 */
export function projectModelConditions(fields, valueOf) {
  if (!fields.some((field) => field.condition !== undefined)) {
    return { fields, controllers: new Set(), configured: false };
  }
  const scopes = groupBy(fields, (field) => field.itemIndex ?? -1);
  const named = (field, name) => scopes.get(field.itemIndex ?? -1).find((other) => other.name === name);
  const visible = new Map();
  const isVisible = (field, path = new Set()) => {
    if (field.condition === undefined || path.has(field)) return true;
    if (!visible.has(field)) {
      const read = (name) => {
        const other = named(field, name);
        return other && isVisible(other, new Set([...path, field])) ? String(valueOf(other) ?? '').trim() : '';
      };
      visible.set(field, truthy(evaluateCondition(field.condition, read)));
    }
    return visible.get(field);
  };
  const controllers = fields.flatMap((field) => (field.condition === undefined ? [] : conditionVars(field.condition)
    .map((name) => named(field, name)?.key).filter(Boolean)));
  return {
    fields: fields.map((field) => (isVisible(field) ? field : { ...field, hidden: true })),
    controllers: new Set(controllers),
    configured: true,
  };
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
