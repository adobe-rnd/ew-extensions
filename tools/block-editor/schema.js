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

// UE `condition` is JsonLogic. EW evaluates this subset, with json-logic-js's meaning for each operator.
const truthy = (value) => (Array.isArray(value) ? value.length > 0 : !!value);
const argsOf = (rule, op) => [rule[op]].flat();

/* eslint-disable eqeqeq -- JsonLogic `==` and `!=` are JavaScript's loose comparisons. */
const OPERATIONS = {
  '==': ([a, b]) => a == b,
  '===': ([a, b]) => a === b,
  '!=': ([a, b]) => a != b,
  '!==': ([a, b]) => a !== b,
  '!': ([value]) => !truthy(value),
  '!!': ([value]) => truthy(value),
  // `and` returns the first falsy value, `or` the first truthy one; with none, both return the last value.
  and: (values) => values.at(values.findIndex((value) => !truthy(value))),
  or: (values) => values.at(values.findIndex(truthy)),
  in: ([item, list]) => typeof list?.includes === 'function' && list.includes(item),
};
/* eslint-enable eqeqeq */

export const CONDITION_OPERATORS = new Set(['var', ...Object.keys(OPERATIONS)]);

/** The field names a condition reads; document.js has already rejected anything outside the subset. */
function conditionVars(rule) {
  if (Array.isArray(rule)) return rule.flatMap(conditionVars);
  if (!rule || typeof rule !== 'object') return [];
  const [op] = Object.keys(rule);
  return op === 'var' ? [argsOf(rule, op)[0]] : argsOf(rule, op).flatMap(conditionVars);
}

/** Evaluates a condition, reading each `var` through `read`. */
export function evaluateCondition(rule, read) {
  if (Array.isArray(rule)) return rule.map((entry) => evaluateCondition(entry, read));
  if (!rule || typeof rule !== 'object') return rule;
  const [op] = Object.keys(rule);
  const args = argsOf(rule, op);
  return op === 'var' ? read(args[0]) : OPERATIONS[op]?.(args.map((arg) => evaluateCondition(arg, read)));
}

/**
 * Model fields with a `condition` show when it is true. A `var` reads the field with that name in the
 * same item; a hidden field reads as empty, so its dependents hide with it unless the rule says otherwise.
 */
export function projectModelConditions(fields, valueOf) {
  if (!fields.some((field) => field.condition !== undefined)) {
    return { fields, controllers: new Set(), configured: false };
  }
  const scopes = Map.groupBy(fields, (field) => field.itemIndex ?? -1);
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

// A number as a plain decimal for a message: `${1e-7}` is "1e-7".
const decimalText = (number) => {
  const [mantissa, exponent] = String(number).split('e');
  if (!exponent) return mantissa;
  const sign = mantissa.startsWith('-') ? '-' : '';
  const [whole, fraction = ''] = mantissa.replace('-', '').split('.');
  const digits = whole + fraction;
  const point = whole.length + Number(exponent);
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
  return point >= digits.length ? `${sign}${digits.padEnd(point, '0')}` : `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
};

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
    min: (n) => `Use a number greater than or equal to ${decimalText(n)}.`,
    max: (n) => `Use a number less than or equal to ${decimalText(n)}.`,
  },
};

/** Messages never include the value or its length. */
export function validateValue(value, config) {
  const issue = (message) => ({ severity: config.severity === 'warning' ? 'warning' : 'error', message });
  const text = String(value ?? '');
  if (config.required === true && !text.trim()) return [issue('Required')];
  if (!text) return [];
  const measure = config.type === 'number' ? MEASURES.number : MEASURES.text;
  const size = measure.read(text);
  if (size === null) return [issue('Enter a number.')];
  const min = Number.isFinite(config.min) ? measure.bound(config.min) : null;
  const max = Number.isFinite(config.max) ? measure.bound(config.max) : null;
  return [
    min !== null && size < min && issue(measure.min(min)),
    max !== null && size > max && issue(measure.max(max)),
  ].filter(Boolean);
}
