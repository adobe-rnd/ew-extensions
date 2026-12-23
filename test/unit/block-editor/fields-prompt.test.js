import { expect } from '@esm-bundle/chai';
import { fieldsPrompt } from '../../../tools/block-editor/fields-prompt.js';

describe('fields prompt', () => {
  it('describes the selected block variant and where its library lives', () => {
    const prompt = fieldsPrompt({
      org: 'org', site: 'site', name: 'hero', variant: 'dark', multi: false, templateRowCount: 2,
      blockPath: '/library/blocks/hero', librarySources: ['https://library.example/index.json'],
    }, { name: 'Hero', variant: 'dark' });
    expect(prompt).to.include('- Organization/site: org/site')
      .and.include('- Exact block table header: Hero (dark)')
      .and.include('- Library template content rows: 2')
      .and.include('- Matching block library document: /library/blocks/hero')
      .and.include('- https://library.example/index.json')
      .and.include('Find ONLY the "hero" variant "dark"')
      .and.not.include('exactly two rows');
  });
});
