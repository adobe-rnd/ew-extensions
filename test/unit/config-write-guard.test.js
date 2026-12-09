import { expect } from '@esm-bundle/chai';
import {
  upsertSkillInConfig,
  upsertPromptInConfig,
  deletePromptFromConfig,
  setMcpServerEnabled,
  fetchDaConfigSheets,
  saveDaConfig,
  loadConfigForWrite,
} from '../../blocks/skills/skills-editor-api.js';
import { initAuth } from '../../blocks/skills/utils/da-fetch.js';

// Regression: saving a skill on a new site wiped the site config. DA's
// POST /config replaces the whole config and keeps no history, so no write may
// be built on a 404, empty, stale or single-sheet read.
describe('site config write guard', () => {
  const realFetch = window.fetch;
  let stored;
  let status;
  let posts;
  let n = 0;
  let site;

  function install() {
    window.fetch = async (url, opts = {}) => {
      if (!String(url).includes(`/config/org/${site}/`)) return new Response('', { status: 404 });
      if ((opts.method || 'GET') === 'POST') {
        const cfg = JSON.parse(opts.body.get('config'));
        posts.push(cfg);
        stored = cfg;
        return new Response('{}', { status: 201 });
      }
      if (status !== 200) return new Response('{"error":"not found"}', { status });
      return new Response(JSON.stringify(stored), { status: 200 });
    };
  }

  beforeEach(() => {
    n += 1;
    site = `guard-${n}`;
    posts = [];
    status = 200;
    stored = {
      ':names': ['flags', 'mcp-servers', 'private-acl'],
      ':type': 'multi-sheet',
      flags: { data: [{ key: 'ew.coworker', value: 'true' }] },
      'mcp-servers': { data: [{ key: 'm1', url: 'https://m1.example.com/mcp' }] },
      'private-acl': { data: [{ path: '/x' }] },
    };
    initAuth('t');
    install();
  });

  afterEach(() => {
    window.fetch = realFetch;
    initAuth(null);
  });

  it('a 404 read never POSTs anything (no auto-created {} config)', async () => {
    status = 404;
    const r = await fetchDaConfigSheets('org', site);
    expect(r.missing).to.equal(true);
    expect(posts).to.have.length(0);
  });

  it('saving a skill when the config read 404s refuses and writes nothing', async () => {
    status = 404;
    const r = await upsertSkillInConfig('org', site, 'my-skill', 'body');
    expect(r.ok).to.equal(false);
    expect(r.error).to.match(/Nothing was saved/);
    expect(posts).to.have.length(0);
  });

  it('every other config write path also refuses on a 404 and never POSTs', async () => {
    status = 404;
    const results = [
      await upsertPromptInConfig('org', site, { title: 'p', prompt: 'x' }),
      await deletePromptFromConfig('org', site, 'p'),
      await setMcpServerEnabled('org', site, 'm1', false),
    ];
    results.forEach((r) => expect(r.ok).to.equal(false));
    expect(posts).to.have.length(0);
  });

  it('saving a skill keeps every other sheet and every listed :name', async () => {
    const r = await upsertSkillInConfig('org', site, 'my-skill', 'body');
    expect(r.ok).to.equal(true);
    const saved = posts[0];
    expect(saved.flags).to.deep.equal(stored.flags);
    expect(saved['mcp-servers'].data).to.have.length(1);
    expect(saved['private-acl']).to.exist;
    expect(saved[':names']).to.include.members(['flags', 'mcp-servers', 'private-acl', 'skills']);
  });

  it('writes from a fresh read, not a cached snapshot', async () => {
    await fetchDaConfigSheets('org', site);
    stored = { ...stored, prompts: { data: [{ title: 'added elsewhere' }] }, ':names': [...stored[':names'], 'prompts'] };
    await upsertSkillInConfig('org', site, 'my-skill', 'body');
    expect(posts[0].prompts.data[0].title).to.equal('added elsewhere');
  });

  it('refuses to write over a single-sheet config', async () => {
    stored = { ':type': 'sheet', data: [{ key: 'a', value: 'b' }], total: 1 };
    const r = await upsertSkillInConfig('org', site, 'my-skill', 'body');
    expect(r.ok).to.equal(false);
    expect(posts).to.have.length(0);
  });

  it('saveDaConfig refuses an empty config', async () => {
    const r = await saveDaConfig('org', site, {});
    expect(r.ok).to.equal(false);
    expect(posts).to.have.length(0);
  });

  it('loadConfigForWrite returns a copy of the live config', async () => {
    const r = await loadConfigForWrite('org', site);
    expect(r.ok).to.equal(true);
    expect(r.cfg.flags).to.deep.equal(stored.flags);
  });
});
