import { expect } from '@esm-bundle/chai';
import {
  splitTokens, tokenKeys, hasToken, sameTokens, replaceTokens, isVariantGroupRow, getVariantGroups,
} from '../../../tools/block-editor/schema.js';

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

describe('block editor variant groups', () => {
  const row = (overrides = {}) => ({
    blocks: 'Hero', key: 'variant: Theme', values: 'Dark=dark|Light=light', ...overrides,
  });
  const theme = {
    name: 'Theme',
    type: 'one',
    options: [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }],
    unusable: [],
  };

  it('reserves every key starting with variant:', () => {
    [
      [{ ' KEY ': '  Variant : Theme ' }, true],
      [{ key: 'variant:' }, true],
      [{ key: 'variants: Theme' }, false],
      [{ key: 'my variant: Theme' }, false],
      [{ key: 'Color' }, false],
      ['variant: Theme', false],
    ].forEach(([value, expected]) => expect(isVariantGroupRow(value), JSON.stringify(value)).to.equal(expected));
  });

  it('parses trimmed, case-insensitive headers for blocks listed by name, with all no wildcard', () => {
    expect(getVariantGroups([{
      ' Blocks ': ' Hero-Banner, cards ', KEY: ' Variant :  Theme ', Values: ' Dark = dark | Light=light ', TYPE: ' one ',
    }], 'hero banner')).to.deep.equal([theme]);
    expect(getVariantGroups([row({ blocks: 'all' }), row({ blocks: 'heroes' })], 'Hero')).to.deep.equal([]);
  });

  it('parses labels, types and duplicates, skipping empty and normalized-empty tokens', () => {
    const [group] = getVariantGroups([row({ values: 'dark| =wide|A=b=c|Darker=DARK|Empty=||-', type: ' MANY ' })], 'Hero');
    expect(group.type).to.equal('many');
    expect(group.options).to.deep.equal([
      { value: 'dark', label: 'dark' }, { value: 'wide', label: 'wide' }, { value: 'b=c', label: 'A' },
    ]);
    expect(getVariantGroups([row({ type: 'radio' })], 'Hero')[0].type).to.equal('one');
  });

  it('lets a later valid row replace a group in its first position and ignores malformed rows', () => {
    const result = getVariantGroups([
      null,
      row({ values: 'Dark=dark' }),
      row({ key: 'variant: Size', values: 'S=s' }),
      row({ key: 'Variant:  THEME ', values: 'Dark=dark|Light=light' }),
      row({ key: 'variant:' }),
      row({ values: 'Empty=' }),
    ], 'Hero');
    expect(result.map(({ name }) => name)).to.deep.equal(['THEME', 'Size']);
    expect(result[0].options).to.deep.equal(theme.options);
  });

  it('keeps comma and closing-parenthesis tokens display-only', () => {
    const [group] = getVariantGroups([row({ values: 'a,b|Payload=<img onerror=alert(1)>|Open=a(b' })], 'Hero');
    expect(group.options).to.deep.equal([{ value: 'a(b', label: 'Open' }]);
    expect(group.unusable).to.deep.equal([
      { value: 'a,b', label: 'a,b' }, { value: '<img onerror=alert(1)>', label: 'Payload' },
    ]);
  });
});
