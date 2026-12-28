import { expect } from '@esm-bundle/chai';
import '../../blocks/skills/nx-skills-editor.js';
import {
  canWriteConfig,
  deleteAgentPresetFile,
  fetchDaConfigSheets,
  fetchSiteSourceText,
  loadAgentPresets,
  loadSiteSkillBody,
  loadSkillsWithStatuses,
  saveAgentPresetFile,
  setMcpServerEnabled,
  setSkillsBackend,
  upsertPromptInConfig,
  upsertSkillInConfig,
} from '../../blocks/skills/skills-editor-api.js';
import { initAuth } from '../../blocks/skills/utils/da-fetch.js';

const DA = 'https://admin.da.live';
const PING = 'https://admin.hlx.page/ping';
const API = 'https://api.aem.live';

// Helix 6 has no .md files and keeps the site config as { sheet: rows[] }.
describe('skills editor on a Helix 6 site', () => {
  const realFetch = window.fetch;
  const realAdobeIMS = window.adobeIMS;
  let n = 0;
  let site;
  let base;
  let ping;
  let stored;
  let files;
  let calls;

  const to = (origin) => calls.filter((c) => c.url.startsWith(origin));
  const posts = () => calls.filter((c) => c.method === 'POST');

  beforeEach(() => {
    n += 1;
    site = `h6-${n}`;
    base = `${API}/org/sites/${site}`;
    ping = { status: 200, headers: { 'x-api-upgrade-available': 'true' } };
    stored = {
      data: [{ key: 'editor.path', value: '/org/site=https://da.live/edit#' }],
      flags: [{ key: 'ew.coworker', value: 'false' }],
      skills: [{ key: 'seeded', content: '# Seeded', status: 'approved' }],
    };
    files = {};
    calls = [];
    window.fetch = async (input, opts = {}) => {
      const url = String(input);
      const method = opts.method || 'GET';
      calls.push({ url, method, headers: opts.headers || {}, body: opts.body });
      if (url.startsWith(PING)) {
        if (ping instanceof Error) throw ping;
        return new Response(null, ping);
      }
      if (url === `${base}/config/editor/da.json`) {
        if (method === 'POST') stored = JSON.parse(opts.body);
        return stored ? new Response(JSON.stringify(stored)) : new Response(null, { status: 404 });
      }
      if (url === `${base}/source/.da/agents/`) {
        const items = Object.keys(files).map((name) => ({ name, 'content-type': 'application/json' }));
        return items.length ? new Response(JSON.stringify(items)) : new Response(null, { status: 404 });
      }
      if (url.startsWith(`${base}/source/.da/agents/`)) {
        const name = url.split('/').pop();
        if (method === 'PUT') files[name] = opts.body;
        if (method === 'DELETE') delete files[name];
        if (method === 'GET') return new Response(files[name]);
        return new Response(null, { status: method === 'PUT' ? 201 : 204 });
      }
      if (url === `${DA}/config/org/`) return new Response('{}');
      return new Response(null, { status: 404 });
    };
    window.adobeIMS = { getAccessToken: () => ({ token: 't' }), getProfile: async () => ({}) };
    initAuth('t');
  });

  afterEach(() => {
    window.fetch = realFetch;
    window.adobeIMS = realAdobeIMS;
    setSkillsBackend({ harness: 'coworker' });
    initAuth(null);
  });

  // The org config still lives in DA; the ping tells the site types apart.
  const itWithoutOldHosts = (name, fn) => it(name, async () => {
    await fn();
    const old = calls.filter((c) => c.url !== `${DA}/config/org/` && !c.url.startsWith(PING)
      && /^https:\/\/admin\./.test(c.url));
    expect(old.map((c) => `${c.method} ${c.url}`)).to.deep.equal([]);
  });

  async function openEditor() {
    const el = document.createElement('nx-skills-editor');
    el._hash = { value: { org: 'org', site } };
    el._confirm = async () => true;
    el._captureTriggerSelector = () => null;
    el._setStatus = (msg, type) => { el._lastStatus = { msg, type }; };
    await el._reload();
    return el;
  }

  itWithoutOldHosts('lists the skills of the site config', async () => {
    const el = await openEditor();
    expect(el._skillsHarness).to.equal('legacy');
    expect(el._skills).to.deep.equal({ seeded: '# Seeded' });
    expect(el._canWrite).to.equal(true);
    expect(to(API)[0].headers.Authorization).to.equal('Bearer t');
  });

  itWithoutOldHosts('pings once, without the token', async () => {
    const el = await openEditor();
    await el._reload();
    expect(to(PING)).to.have.length(1);
    expect(to(PING)[0].headers).to.deep.equal({});
  });

  itWithoutOldHosts('adds a skill to the skills sheet and keeps every other sheet', async () => {
    const before = structuredClone(stored);
    const el = await openEditor();
    el._formSkillId = 'greeting';
    el._formSkillBody = '# Greet';
    await el._onSaveSkill();
    expect(el._lastStatus.msg).to.equal('Saved');
    expect(Object.keys(stored)).to.deep.equal(['data', 'flags', 'skills']);
    expect(stored.data).to.deep.equal(before.data);
    expect(stored.flags).to.deep.equal(before.flags);
    expect(stored.skills.map((r) => r.key)).to.deep.equal(['seeded', 'greeting']);
    expect(stored.skills[1].content).to.contain('# Greet');
    expect(posts()[0].headers['Content-Type']).to.equal('application/json');
    expect(Object.keys(el._skills)).to.deep.equal(['seeded', 'greeting']);
  });

  itWithoutOldHosts('edits a skill in place', async () => {
    const el = await openEditor();
    await el._onEditSkill('seeded');
    expect(el._formSkillBody).to.equal('# Seeded');
    el._formSkillBody = '# Changed';
    await el._onSaveSkill();
    expect(el._lastStatus.msg).to.equal('Saved');
    expect(stored.skills).to.have.length(1);
    expect(stored.skills[0].content).to.contain('# Changed');
  });

  itWithoutOldHosts('deletes a skill', async () => {
    const el = await openEditor();
    await el._onDeleteSkillById('seeded');
    expect(el._lastStatus.msg).to.equal('Skill deleted');
    expect(stored.skills).to.deep.equal([]);
    expect(stored.flags).to.have.length(1);
  });

  itWithoutOldHosts('adds a sheet to a config that has one sheet', async () => {
    stored = { flags: [{ key: 'ew.coworker', value: 'false' }] };
    const r = await upsertPromptInConfig('org', site, { title: 'p', prompt: 'x' });
    expect(r.ok).to.equal(true);
    expect(Object.keys(stored)).to.deep.equal(['flags', 'prompts']);
    expect(stored.flags).to.deep.equal([{ key: 'ew.coworker', value: 'false' }]);
    expect(stored.prompts[0].title).to.equal('p');
  });

  itWithoutOldHosts('lists the skills of a config that has only that sheet', async () => {
    stored = { skills: stored.skills };
    expect((await loadSkillsWithStatuses('org', site)).map).to.deep.equal({ seeded: '# Seeded' });
  });

  itWithoutOldHosts('turns an MCP server off and keeps its other values', async () => {
    stored['mcp-servers'] = [{ key: 'm1', url: 'https://m1.example.com/mcp', headers: [{ name: 'a', value: 'b' }] }];
    expect((await setMcpServerEnabled('org', site, 'm1', false)).ok).to.equal(true);
    expect(stored['mcp-servers'][0]).to.deep.include({ url: 'https://m1.example.com/mcp', enabled: false, headers: [{ name: 'a', value: 'b' }] });
    expect(stored.skills).to.have.length(1);
  });

  itWithoutOldHosts('refuses to write over a missing config or one it cannot convert', async () => {
    stored = null;
    expect((await upsertSkillInConfig('org', site, 'a', 'x')).error).to.match(/Nothing was saved/);
    stored = { flags: [{ key: 'k', value: 'v' }], other: 'not rows' };
    expect((await upsertSkillInConfig('org', site, 'a', 'x')).error).to.match(/Nothing was saved/);
    stored = { ':type': 'multi-sheet', ':names': ['flags'], flags: { data: [{ key: 'k', value: 'v' }] } };
    expect((await upsertSkillInConfig('org', site, 'a', 'x')).error).to.match(/Nothing was saved/);
    expect(posts()).to.have.length(0);
  });

  itWithoutOldHosts('reads a site skill from the config row', async () => {
    expect(await loadSiteSkillBody('org', site, 'seeded')).to.deep.equal({ content: '# Seeded', error: false });
    expect(calls.some((c) => c.url.includes('/source/'))).to.equal(false);
  });

  itWithoutOldHosts('saves, lists and deletes agent presets in the site source', async () => {
    expect(await loadAgentPresets('org', site)).to.deep.equal([]);
    expect((await saveAgentPresetFile('org', site, 'writer', { name: 'Writer' })).ok).to.equal(true);
    expect(calls.at(-1)).to.include({ method: 'PUT', url: `${base}/source/.da/agents/writer.json` });
    expect(calls.at(-1).body.type).to.equal('application/json');
    expect(await loadAgentPresets('org', site)).to.deep.equal([{ id: 'writer', preset: { name: 'Writer' }, name: 'Writer' }]);
    expect((await deleteAgentPresetFile('org', site, 'writer')).ok).to.equal(true);
    expect(files).to.deep.equal({});
  });

  itWithoutOldHosts('asks neither host for config rights, which Helix 6 does not report', async () => {
    expect(await canWriteConfig('org', site)).to.equal(false);
    expect(await fetchSiteSourceText('org', site, '.da/agent/memory.md')).to.deep.equal({ text: '' });
  });

  it('a site without a site config (ping 404) stays on DA', async () => {
    ping = { status: 404 };
    await fetchDaConfigSheets('org', site);
    expect(to(DA).map((c) => c.url)).to.deep.equal([`${DA}/config/org/${site}/`]);
    expect(to(API)).to.have.length(0);
  });

  [new Error('offline'), { status: 429 }, { status: 503 }].forEach((failure) => {
    it(`a failed ping (${failure.status || failure.message}) is an error, not a DA site`, async () => {
      ping = failure;
      const el = await openEditor();
      expect(el._configError.message).to.match(/Could not load configuration/);
      el._formSkillId = 'greeting';
      el._formSkillBody = '# Greet';
      await el._onSaveSkill();
      expect(el._lastStatus.type).to.equal('err');
      expect((await saveAgentPresetFile('org', site, 'writer', {})).ok).to.equal(false);
      expect((await deleteAgentPresetFile('org', site, 'writer')).ok).to.equal(false);
      expect(await loadAgentPresets('org', site)).to.deep.equal([]);
      expect(await canWriteConfig('org', site)).to.equal(false);
      expect(to(API)).to.have.length(0);
      expect(to(DA).filter((c) => c.url !== `${DA}/config/org/`)).to.have.length(0);

      ping = { status: 200, headers: { 'x-api-upgrade-available': 'true' } };
      await el._reload();
      expect(el._configError).to.equal(null);
      expect(el._skills).to.deep.equal({ seeded: '# Seeded' });
    });
  });
});
