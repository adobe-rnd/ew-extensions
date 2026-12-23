import { expect } from '@esm-bundle/chai';
import { namedOptions, parseOptionList } from '../../../tools/block-editor/settings.js';

describe('block editor settings: named option lists', () => {
  const href = 'https://main--site--org.preview.da.live/tools/block-editor/settings.json';
  const at = `Block Editor settings: ${href}`;
  const icons = [{ name: 'Checkmark', value: ' :checkmark: ' }, { name: '', value: ':magnifying-glass:' }];

  it('returns a named list as choices, trimming values and using the value when the name is blank', () => {
    expect(namedOptions({ href, json: { options: { 'tout-icon': icons } } }, 'tout-icon')).to.deep.equal({
      values: [{ title: 'Checkmark', value: ':checkmark:' }, { title: ':magnifying-glass:', value: ':magnifying-glass:' }],
    });
  });

  it('reports a missing file, a non-object file and inherited keys as no list, naming the file and key', () => {
    expect(namedOptions({ href }, 'icons').error).to.equal(`${at} has no option list "icons".`);
    expect(namedOptions({ href, json: { options: {} } }, 'constructor').error)
      .to.equal(`${at} has no option list "constructor".`);
    expect(namedOptions({ href, json: [] }, 'icons').error).to.equal(`${at} must hold an object, so "icons" is unavailable.`);
    expect(namedOptions({ href: '' }, 'icons').error)
      .to.equal('Block Editor settings: /tools/block-editor/settings.json has no option list "icons".');
  });

  it('validates a list like inline options', () => {
    [[], 'a', [{ name: 'A' }], [{ name: 'A', value: ' ' }], [null]].forEach((list) => {
      expect(parseOptionList(list), JSON.stringify(list)).to.deep.equal({ error: 'pairs' });
    });
    expect(parseOptionList([{ name: 'A', value: 'a' }, { name: 'B', value: ' a ' }])).to.deep.equal({ error: 'unique' });
  });
});
