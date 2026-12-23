import { expect } from '@esm-bundle/chai';
import {
  splitTokens, tokenKeys, hasToken, sameTokens, replaceTokens,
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
