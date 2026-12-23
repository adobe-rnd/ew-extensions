import { expect } from '@esm-bundle/chai';
import {
  splitTokens, tokenKeys, hasToken, sameTokens, replaceTokens, validateValue, evaluateCondition, projectModelConditions,
} from '../../../tools/block-editor/schema.js';

describe('block editor model conditions', () => {
  const read = (values) => (name) => values[name] ?? '';

  it('evaluates the supported JsonLogic operators as json-logic-js does', () => {
    const values = read({ plan: 'team', count: '2', empty: '' });
    expect([
      { '==': [{ var: 'plan' }, 'team'] },
      { '==': [{ var: 'count' }, 2] },
      { '===': [{ var: 'count' }, 2] },
      { '!=': [{ var: 'plan' }, 'solo'] },
      { '!==': [{ var: 'count' }, '2'] },
      { '!': { var: 'empty' } },
      { '!!': [{ var: 'plan' }] },
      { in: [{ var: 'plan' }, ['solo', 'team']] },
      { in: ['ea', { var: 'plan' }] },
      { and: [{ var: 'plan' }, { var: 'empty' }, 'never'] },
      { or: [{ var: 'empty' }, { var: 'count' }] },
      { '!!': [[]] },
    ].map((rule) => evaluateCondition(rule, values))).to.deep.equal([
      true, true, false, true, false, true, true, true, true, '', '2', false,
    ]);
  });

  it('reads vars within the same item, hides dependents of hidden fields and lists controllers', () => {
    const field = (name, value, condition, itemIndex) => ({
      key: `${name}-${itemIndex}`, name, value, condition, itemIndex,
    });
    const fields = [
      field('plan', 'team', undefined, 0), field('seats', '', { '==': [{ var: 'plan' }, 'team'] }, 0),
      field('note', '', { '!!': { var: 'seats' } }, 0), field('always', '', { '!': { var: 'seats' } }, 0),
      field('plan', 'solo', undefined, 1), field('seats', '5', { '==': [{ var: 'plan' }, 'team'] }, 1),
      field('note', '', { '!!': { var: 'seats' } }, 1), field('always', '', { '!': { var: 'seats' } }, 1),
      field('off', '', false, 1),
    ];
    const result = projectModelConditions(fields, ({ value }) => ` ${value} `);
    expect(result.fields.filter(({ hidden }) => hidden).map(({ key }) => key))
      .to.deep.equal(['note-0', 'seats-1', 'note-1', 'off-1']);
    expect([...result.controllers].sort()).to.deep.equal(['plan-0', 'plan-1', 'seats-0', 'seats-1']);
    const plain = [field('plan', 'x')];
    expect(projectModelConditions(plain, () => '')).to.deep.equal({ fields: plain, controllers: new Set(), configured: false });
  });
});

describe('block editor variant tokens', () => {
  it('splits, identifies and compares authored tokens like block names', () => {
    expect(splitTokens(' Dark , ,Text_Start,  dark ,')).to.deep.equal(['Dark', 'Text_Start', 'dark']);
    expect(splitTokens(undefined)).to.deep.equal([]);
    expect(tokenKeys('Dark, LARGE , dark, Text_Start, text start')).to.deep.equal(['dark', 'large', 'text start']);
    expect(hasToken('Dark, Text_Start', ' TEXT-start ')).to.equal(true);
    expect(hasToken('dark-blue', 'dark')).to.equal(false);
    expect(sameTokens('Text_Start, wide', 'wide, text-start, WIDE')).to.equal(true);
    expect(sameTokens('dark', 'dark, wide')).to.equal(false);
  });

  it('keeps normalized-empty tokens as opaque identities that never match', () => {
    expect(hasToken('-, dark', '-')).to.equal(false);
    expect(sameTokens('-, top', 'top')).to.equal(false);
    expect(sameTokens('-, top', 'top, -')).to.equal(true);
    expect(sameTokens('-', '_')).to.equal(false);
  });

  it('replaces tokens in place, keeping the rest in authored spelling and order', () => {
    [
      ['dark, wide, custom', ['dark', 'light'], ['light'], 'light, wide, custom'],
      ['a, dark, b, light, c', ['dark', 'light'], ['dark'], 'a, dark, b, c'],
      ['x, dark, y', ['dark'], ['p', 'q'], 'x, p, q, y'],
      ['custom, dark', ['tall'], ['tall'], 'custom, dark, tall'],
      [undefined, ['dark'], ['tall'], 'tall'],
      ['Dark, WIDE', ['dark', 'wide'], [], ''],
      ['Zeta-Custom, DARK, Text_Start', ['text start'], [], 'Zeta-Custom, DARK'],
      ['-, top, _, glow', ['top', '-'], ['bottom'], '-, bottom, _, glow'],
      ['custom, top, tail', ['top'], ['CUSTOM'], 'custom, tail'],
      ['a', [], [' b ', 'B', '', '-'], 'a, b'],
      ['Dark, wide, DARK', ['wide'], [], 'Dark'],
    ].forEach(([variant, remove, add, expected]) => {
      expect(replaceTokens(variant, remove, add), `${variant} - ${remove} + ${add}`).to.equal(expected);
    });
  });
});

describe('block editor field validation', () => {
  it('keeps tiny and huge decimal bounds enforceable', () => {
    const settings = { type: 'number', min: '0.0000001', max: '1000000000000000000000' };
    expect(validateValue('0', settings).map(({ message }) => message))
      .to.deep.equal(['Use a number greater than or equal to 0.0000001.']);
    expect(validateValue('2000000000000000000000', settings)).to.have.length(1);
  });

  it('validates required, length and numeric rules in order with the configured severity', () => {
    const cases = [
      ['', {}, []],
      ['  ', { required: true }, ['Required']],
      ['', { required: false, min: '3' }, []],
      ['ab', { min: '3', max: '5' }, ['Use at least 3 characters.']],
      ['😀', { min: '1', max: '1' }, []],
      ['abcdef', { max: '1' }, ['Use 1 character or fewer.']],
      ['abc', { min: '1.5', max: '-1' }, []],
      ['abc', { min: '5', max: '2' }, []],
      ['12', { min: '5' }, ['Use at least 5 characters.']],
      [' 12 ', { type: 'number', min: '5' }, []],
      ['4.5', { type: 'number', min: '5', max: '-1' }, []],
      ['-3', { type: 'number', min: '-2.5' }, ['Use a number greater than or equal to -2.5.']],
      ['11', { type: 'number', max: '10' }, ['Use a number less than or equal to 10.']],
      ...['1e3', '0x10', 'Infinity', 'abc', ' '].map((value) => [value, { type: 'number', min: '0' }, ['Enter a number.']]),
    ];
    for (const [value, config, messages] of cases) {
      expect(validateValue(value, config).map(({ message }) => message), JSON.stringify([value, config]))
        .to.deep.equal(messages);
    }
    expect(validateValue('', { required: true, severity: 'warning' }))
      .to.deep.equal([{ severity: 'warning', message: 'Required' }]);
  });
});
