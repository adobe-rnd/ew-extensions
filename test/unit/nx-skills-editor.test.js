/*
 * Copyright 2024 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */
import { expect } from '@esm-bundle/chai';
import '../../blocks/skills/nx-skills-editor.js';
import {
  renderChatDrawer, renderMarketplacePluginDetail, renderMcpForm, renderMcpsCatalog,
} from '../../blocks/skills/renderers.js';
import { setSkillsBackend, setSkillsSite, getSkillsSite } from '../../blocks/skills/skills-editor-api.js';
import { initAuth } from '../../blocks/skills/utils/da-fetch.js';

/**
 * Component-level guard for harness detection: every site uses the CMA bridge
 * (skills, the AEM MCP server) unless `ew.coworker === 'true'` (Coworker on
 * AO), matching da-nx. da-agent is retired; there is no entitlement gate.
 *
 * Drives the real `_reload()` with fetch + IMS stubbed, asserting that the
 * editor flips to the bridge and populates BOTH skills and the AEM MCP server.
 */
describe('NxSkillsEditor._reload — CMA harness detection', () => {
  const realFetch = window.fetch;
  const realAdobeIMS = window.adobeIMS;

  const BRIDGE_SKILLS = {
    skills: [{
      id: 'skill-uuid-1', name: 'my-skill', scope: 'owner', description: 'd', display_name: 'My Skill', lineCount: 2,
    }],
  };
  const BRIDGE_MCP = {
    agent: [{ name: 'AEM', url: 'https://aem-mcp.example/mcp', tools: [{ name: 'list_pages', description: '' }] }],
    org: [],
    user: [],
  };

  // Routes a stubbed response by URL. `orgFlags`/`siteFlags` populate the
  // respective DA config `flags` sheet so each test picks where the flag lives.
  function stubFetch({ orgFlags = [], siteFlags = [] } = {}) {
    const calls = [];
    window.fetch = async (url, opts = {}) => {
      const u = String(url);
      calls.push({ u, method: opts.method || 'GET' });
      const cfg = (flags) => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({ flags: { data: flags }, 'mcp-servers': { data: [] }, agents: { data: [] } }),
        text: async () => '',
      });
      // DA config: site has two path segments after /config/, org has one.
      if (/\/config\/[^/]+\/[^/]+\/$/.test(u)) return cfg(siteFlags);
      if (/\/config\/[^/]+\/$/.test(u)) return cfg(orgFlags);
      // Skills permission HEAD on /source/.../.da/skills/ → 404 (optimistic true).
      if (u.includes('/.da/skills/')) return { ok: false, status: 404, headers: new Headers() };
      // Bridge endpoints.
      if (u.includes('/api/v1/skills')) return { ok: true, status: 200, json: async () => BRIDGE_SKILLS };
      if (u.includes('/api/v1/mcp-servers')) return { ok: true, status: 200, json: async () => BRIDGE_MCP };
      // Anything else: empty-ok.
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '' };
    };
    return calls;
  }

  function makeEditor(org, site) {
    const el = document.createElement('nx-skills-editor');
    // _org/_site are getters off the HashController; stub its resolved value.
    el._hash = { value: { org, site } };
    return el;
  }

  // `entitled` controls whether the IMS profile carries a CMA service code.
  function stubIms({ entitled = true } = {}) {
    window.adobeIMS = {
      getAccessToken: () => ({ token: 'test-ims-token' }),
      getProfile: async () => ({
        userId: 'user-123',
        projectedProductContext: [{
          prodCtx: { owningEntity: 'ORGID123@AdobeOrg', ...(entitled ? { serviceCode: 'dma_tartan' } : {}) },
        }],
      }),
    };
  }

  beforeEach(() => {
    initAuth('test-ims-token');
    stubIms();
  });

  afterEach(() => {
    window.fetch = realFetch;
    window.adobeIMS = realAdobeIMS;
    setSkillsBackend({ harness: 'coworker' });
    initAuth(null);
  });

  it('flips to the bridge when ew.coworker=cma is set ONLY at the org level', async () => {
    const calls = stubFetch({ orgFlags: [{ key: 'ew.coworker', value: 'cma' }], siteFlags: [] });
    const el = makeEditor('ew-org-flagged', 'site-1');

    await el._reload();

    // CMA is proven by its observable effects: the editor talked to the
    // bridge and populated skills + the AEM MCP server from it.
    // Skills came from the CMA bridge catalog, not the empty config sheet.
    expect(Object.keys(el._skills)).to.include('my-skill');
    // MCP "Connected" list is the agent's real AEM server, not a hardcoded preset.
    const aem = (el._builtinMcpServers || []).find((s) => s.id === 'AEM');
    expect(aem, 'AEM bridge MCP server should be present').to.exist;
    expect(aem.tools.map((t) => t.name)).to.include('list_pages');
    expect(el._mcpCma).to.equal(true);
    // Proof it actually talked to the bridge.
    expect(calls.some((c) => c.u.includes('/api/v1/skills'))).to.be.true;
    expect(calls.some((c) => c.u.includes('/api/v1/mcp-servers'))).to.be.true;
  });

  const BRIDGE = 'claudebridge';
  const AO = 'agent-orchestrator';

  it('uses the bridge even when the org is not entitled (da-agent is retired)', async () => {
    stubIms({ entitled: false });
    const calls = stubFetch({ orgFlags: [], siteFlags: [{ key: 'ew.coworker', value: 'cma' }] });
    const el = makeEditor('ew-not-entitled', 'site-1b');

    await el._reload();

    expect(el._mcpCma).to.equal(true);
    expect(calls.some((c) => c.u.includes(BRIDGE))).to.be.true;
    expect(calls.some((c) => c.u.includes(AO))).to.be.false;
  });

  it('ew.coworker=true selects Coworker (AO), never the bridge', async () => {
    const calls = stubFetch({ orgFlags: [], siteFlags: [{ key: 'ew.coworker', value: 'true' }] });
    const el = makeEditor('ew-coworker-true', 'site-1c');

    await el._reload();

    expect(el._mcpCma).to.equal(false);
    expect(calls.some((c) => c.u.includes(AO))).to.be.true;
    expect(calls.some((c) => c.u.includes(BRIDGE))).to.be.false;
  });

  for (const [label, flags] of [
    ['no flag anywhere', []],
    ['a stale ew.altHarness flag', [{ key: 'ew.altHarness', value: 'cma-key' }]],
  ]) {
    it(`uses the bridge, never AO, with ${label}`, async () => {
      const calls = stubFetch({ orgFlags: [], siteFlags: flags });
      const el = makeEditor('ew-default', `site-${label.length}`);

      await el._reload();

      expect(el._mcpCma).to.equal(true);
      expect(calls.some((c) => c.u.includes(BRIDGE))).to.be.true;
      expect(calls.some((c) => c.u.includes(AO))).to.be.false;
    });
  }

  it('ew.coworker=false is the legacy da-agent escape hatch: no bridge, no AO, DA skills only', async () => {
    const calls = stubFetch({ orgFlags: [], siteFlags: [{ key: 'ew.coworker', value: 'false' }] });
    const el = makeEditor('ew-legacy-escape', 'site-legacy');

    await el._reload();

    expect(el._skillsHarness).to.equal('legacy');
    expect(el._mcpCma).to.equal(false);
    expect(calls.some((c) => c.u.includes(BRIDGE))).to.be.false;
    expect(calls.some((c) => c.u.includes(AO))).to.be.false;
  });

  it('switching to a cached site points actions at the new site before its reload finishes', async () => {
    stubFetch();
    const el = makeEditor('ew-switch', 'site-a');
    await el.updated(new Map());
    expect(getSkillsSite()).to.equal('ew-switch/site-a');

    // Site B was visited before (snapshot), and its config fetch hangs.
    sessionStorage.setItem('da-skills-editor-data:ew-switch/site-b', JSON.stringify({ skills: {}, mcpCma: true }));
    window.fetch = () => new Promise(() => {});
    el._hash = { value: { org: 'ew-switch', site: 'site-b' } };
    el.updated(new Map());
    await Promise.resolve();
    expect(getSkillsSite()).to.equal('ew-switch/site-b');
    sessionStorage.removeItem('da-skills-editor-data:ew-switch/site-b');
    setSkillsSite(null, null);
  });

  it('CMA: creating a skill from the form (e.g. a chat suggestion) uploads it to the bridge, never DA', async () => {
    const calls = stubFetch({ orgFlags: [], siteFlags: [] });
    const el = makeEditor('ew-cma-create', 'site-create');
    await el._reload();
    el._setStatus = (msg, type) => { el._lastStatus = { msg, type }; };
    el._formSkillId = 'brand-voice';
    el._formSkillBody = '---\nname: brand-voice\ndescription: d\n---\n# Brand voice';
    el._isFormEdit = false;
    const before = calls.length;
    await el._onSaveSkill('draft');
    const after = calls.slice(before);
    expect(after.some((c) => c.method === 'POST' && c.u.includes(BRIDGE) && c.u.includes('/api/v1/skills'))).to.be.true;
    expect(after.some((c) => c.u.includes('/source/') && c.method === 'PUT')).to.be.false;
    expect(after.some((c) => c.u.includes('/config/') && c.method === 'POST')).to.be.false;
  });

  it('CMA: the site\'s DA MCP servers are read-only (edit and delete stop with a message)', async () => {
    const calls = stubFetch({ orgFlags: [], siteFlags: [] });
    const el = makeEditor('ew-cma-mcp', 'site-mcp');
    await el._reload();
    el._setStatus = (msg, type) => { el._lastStatus = { msg, type }; };
    el._confirm = async () => true;
    el._mcpRows = [{ key: 'site-srv', url: 'https://site.example/mcp' }];
    const before = calls.length;
    el._onEditMcp({ key: 'site-srv', url: 'https://site.example/mcp', scope: 'site' });
    await el._onDeleteMcpDirect({ key: 'site-srv', scope: 'site' });
    el._onEditMcp({ key: 'site-srv', url: 'https://site.example/mcp' });
    expect(el._editingMcpKey).to.not.equal('site-srv');
    expect(calls.slice(before).some((c) => c.method === 'PUT' || c.method === 'POST' || c.method === 'DELETE')).to.be.false;
    expect(el._lastStatus.msg).to.match(/Site MCP servers/);
  });

  it('Coworker site: a refused sheet write on an edit puts the previous SKILL.md back', async () => {
    stubFetch({ orgFlags: [], siteFlags: [{ key: 'ew.coworker', value: 'true' }] });
    // Unique org: a retried test must not reuse the cached config of the first attempt.
    const el = makeEditor(`ew-cw-edit-${Date.now()}`, 'site-edit');
    await el._reload();
    el._setStatus = (msg, type) => { el._lastStatus = { msg, type }; };
    const puts = [];
    window.fetch = async (url, opts = {}) => {
      const u = String(url);
      const method = opts.method || 'GET';
      if (u.endsWith('/.da/skills/brand.md') && method === 'GET') return { ok: true, status: 200, text: async () => '# Old body' };
      if (u.endsWith('/.da/skills/brand.md') && method === 'PUT') {
        puts.push(await opts.body.get('data').text());
        return { ok: true, status: 200 };
      }
      // Unrecognizable config: the guarded sheet write refuses it.
      if (u.includes('/config/')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '{}' };
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '' };
    };
    el._formSkillId = 'brand';
    el._formSkillBody = '---\nname: brand\ndescription: d\n---\n# New body';
    el._isFormEdit = true;
    await el._onSaveSkill('approved');
    // The restore write is fire-and-forget: wait for it.
    for (let i = 0; i < 50 && puts.length < 2; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    expect(puts).to.have.length(2);
    expect(puts[0]).to.include('# New body');
    expect(puts[1]).to.equal('# Old body');
    expect(el._lastStatus.type).to.equal('err');
  });

  it('site skills are read-only: delete and edit never reach the bridge', async () => {
    const calls = stubFetch();
    const el = makeEditor('ew-site-ro', 'site-ro');
    el._setStatus = (msg, type) => { el._lastStatus = { msg, type }; };
    el._confirm = async () => true;
    el._captureTriggerSelector = () => null;
    el._skillScopes = { 'site:brand': 'site' };
    el._skills = { 'site:brand': '# Brand' };
    el._formSkillId = 'site:brand';
    const before = calls.length;
    await el._onDeleteSkill();
    await el._onEditSkill('site:brand');
    expect(calls.slice(before).some((c) => c.method === 'DELETE' || c.method === 'PUT')).to.be.false;
    expect(el._lastStatus.msg).to.match(/Site skills/);
    expect(el._viewingSkillId).to.equal('site:brand');
  });

  it('a folder-based site skill with no body in the list loads its SKILL.md from DA, not the bridge', async () => {
    const calls = stubFetch();
    const el = makeEditor('ew-site-body', 'site-body');
    el._skillScopes = { 'site:seo': 'site' };
    el._siteSkillDaIds = { 'site:seo': 'seo' };
    el._skills = {};
    el._viewingSkillId = 'site:seo';
    window.fetch = async (url, opts = {}) => {
      calls.push({ u: String(url), method: opts.method || 'GET' });
      if (String(url).includes('/.da/skills/seo/skill.md')) return { ok: true, status: 200, text: async () => '# SEO from folder' };
      return { ok: false, status: 404, headers: new Headers(), json: async () => ({}), text: async () => '' };
    };
    await el._ensureSkillBody('site:seo');
    expect(el._skills['site:seo']).to.equal('# SEO from folder');
    expect(calls.some((c) => c.u.includes('claudebridge'))).to.be.false;
  });

});

/**
 * #532 / global escape hatch: ew.coworker=false routes to legacy da-agent (DA
 * skills only, no AO/bridge call ever); 'true' is Coworker (AO); anything
 * else is CMA (bridge). Delete/upload route by harness.
 */
describe('NxSkillsEditor — skills harness routing (ew.coworker=false escape hatch)', () => {
  const realFetch = window.fetch;
  const realAdobeIMS = window.adobeIMS;
  const AO = 'agent-orchestrator';
  const BRIDGE = 'claudebridge';

  // Distinct names per delete test: markSkillDeleted() hides a name module-wide for 15 s.
  const catalog = (name) => ({
    skills: [{
      id: 'skill-uuid-1', name, scope: 'owner', description: 'd', display_name: 'CW', lineCount: 1,
    }],
  });

  function stubFetch({ flag, catalogName = 'cw-skill', skillsRows = [{ key: 'da-skill', content: '# DA', status: 'approved' }] } = {}) {
    const calls = [];
    window.fetch = async (url, opts = {}) => {
      const u = String(url);
      const method = opts.method || 'GET';
      calls.push({ u, method });
      const flags = flag ? [{ key: 'ew.coworker', value: flag }] : [];
      if (/\/config\/[^/]+\/[^/]+\/$/.test(u) && method === 'GET') {
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            ':type': 'multi-sheet',
            ':names': ['flags', 'skills'],
            flags: { data: flags },
            skills: { data: skillsRows },
          }),
          text: async () => '',
        };
      }
      if (/\/config\/[^/]+\/$/.test(u)) {
        return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '' };
      }
      if (u.includes('/list/')) return { ok: true, status: 200, json: async () => [] };
      if (u.includes('/.da/skills/')) {
        return { ok: method !== 'HEAD', status: method === 'HEAD' ? 404 : 200, headers: new Headers(), text: async () => '# DA' };
      }
      if (u.includes('/api/v1/overrides/user') && method === 'GET') {
        return { ok: true, status: 200, json: async () => ({ settings: { skills: { sources: [{ name: 'cw-skill' }] } } }) };
      }
      if (u.includes('/api/v1/skills')) return { ok: true, status: 200, json: async () => catalog(catalogName) };
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '' };
    };
    return calls;
  }

  function stubIms() {
    window.adobeIMS = {
      getAccessToken: () => ({ token: 'test-ims-token' }),
      getProfile: async () => ({
        userId: 'user-123',
        projectedProductContext: [{ prodCtx: { owningEntity: 'ORGID123@AdobeOrg', serviceCode: 'dma_tartan' } }],
      }),
    };
  }

  function makeEditor(org, site) {
    const el = document.createElement('nx-skills-editor');
    el._hash = { value: { org, site } };
    el._confirm = async () => true;
    el._setStatus = (msg, type) => { el._lastStatus = { msg, type }; };
    return el;
  }

  const remote = (calls) => calls.filter((c) => c.u.includes(AO) || c.u.includes(BRIDGE));

  beforeEach(() => {
    initAuth('test-ims-token');
    stubIms();
  });

  afterEach(() => {
    window.fetch = realFetch;
    window.adobeIMS = realAdobeIMS;
    setSkillsBackend({ harness: 'coworker' });
    initAuth(null);
  });

  it('legacy (ew.coworker=false): lists DA skills only, no AO or bridge call', async () => {
    const calls = stubFetch({ flag: 'false' });
    const el = makeEditor('h-org', 'legacy-1');
    await el._reload();
    expect(el._skillsHarness).to.equal('legacy');
    expect(Object.keys(el._skills)).to.deep.equal(['da-skill']);
    expect(remote(calls)).to.have.length(0);
  });

  it('coworker (ew.coworker=true): lists the AO catalog, never the bridge', async () => {
    const calls = stubFetch({ flag: 'true' });
    const el = makeEditor('h-org', 'coworker-1');
    await el._reload();
    expect(el._skillsHarness).to.equal('coworker');
    expect(Object.keys(el._skills)).to.deep.equal(['cw-skill']);
    expect(calls.some((c) => c.u.includes(AO))).to.be.true;
    expect(calls.some((c) => c.u.includes(BRIDGE))).to.be.false;
  });

  it('cma (unset, the default): lists the bridge catalog, never AO', async () => {
    const calls = stubFetch({});
    const el = makeEditor('h-org', 'cma-1');
    await el._reload();
    expect(el._skillsHarness).to.equal('cma');
    expect(Object.keys(el._skills)).to.deep.equal(['cw-skill']);
    expect(calls.some((c) => c.u.includes(BRIDGE))).to.be.true;
    expect(calls.some((c) => c.u.includes(AO))).to.be.false;
  });

  it('legacy delete (card) removes the DA file + config row, no AO/bridge call', async () => {
    const calls = stubFetch({ flag: 'false' });
    const el = makeEditor('h-org', 'legacy-del');
    await el._reload();
    await el._onDeleteSkillById('da-skill');
    expect(calls.some((c) => c.method === 'DELETE' && c.u.endsWith('/.da/skills/da-skill.md'))).to.be.true;
    expect(calls.some((c) => c.method === 'POST' && /\/config\/h-org\/legacy-del\/$/.test(c.u))).to.be.true;
    expect(remote(calls)).to.have.length(0);
  });

  it('legacy delete (form) goes to DA, not AO overrides', async () => {
    const calls = stubFetch({ flag: 'false' });
    const el = makeEditor('h-org', 'legacy-del-form');
    await el._reload();
    el._formSkillId = 'da-skill';
    await el._onDeleteSkill();
    expect(calls.some((c) => c.method === 'DELETE' && c.u.endsWith('/.da/skills/da-skill.md'))).to.be.true;
    expect(remote(calls)).to.have.length(0);
  });

  it('coworker delete of a personal skill rewrites AO overrides', async () => {
    const calls = stubFetch({ flag: 'true' });
    const el = makeEditor('h-org', 'coworker-del');
    await el._reload();
    el._formSkillId = 'cw-skill';
    await el._onDeleteSkill();
    expect(calls.some((c) => c.method === 'PUT' && c.u.includes(`${AO}`) && c.u.includes('/api/v1/overrides/user/settings/skills'))).to.be.true;
    expect(calls.some((c) => c.method === 'DELETE' && c.u.includes('/.da/skills/'))).to.be.false;
  });

  it('cma delete goes to the bridge', async () => {
    const calls = stubFetch({ catalogName: 'cma-skill' });
    const el = makeEditor('h-org', 'cma-del');
    await el._reload();
    await el._onDeleteSkillById('cma-skill');
    expect(calls.some((c) => c.method === 'DELETE' && c.u.includes(BRIDGE) && c.u.includes('/api/v1/skills/skill-uuid-1'))).to.be.true;
  });

  it('legacy upload creates a DA skill instead of an AO personal skill', async () => {
    const calls = stubFetch({ flag: 'false', skillsRows: [] });
    const el = makeEditor('h-org', 'legacy-up');
    await el._reload();
    const file = new File(['---\nname: new-skill\ndescription: d\n---\n# Body'], 'SKILL.md', { type: 'text/markdown' });
    await el._onSkillFileSelected(file);
    expect(calls.some((c) => c.method === 'PUT' && c.u.endsWith('/.da/skills/new-skill.md'))).to.be.true;
    expect(remote(calls)).to.have.length(0);
  });
});

/**
 * The drawer chat is mounted exactly like da-live canvas/browse: import da-nx's
 * nx2/utils/chat.js and mount whatever loadChat() returns (it owns nx-chat vs
 * nx-chat-ao and the harness). A data: URL module stands in for da-nx here.
 */
describe('NxSkillsEditor — chat via da-nx loadChat()', () => {
  const FAKE_CHAT_UTILS = `data:text/javascript,${encodeURIComponent(`
    export const CHAT_EVENT = { SET_PROMPT: 'nx-set-prompt' };
    export const calls = [];
    export async function loadChat(opts) {
      calls.push(opts);
      const el = document.createElement('div');
      el.className = 'fake-chat';
      return el;
    }
  `)}`;

  function makeEditor(org, site) {
    const el = document.createElement('nx-skills-editor');
    el._hash = { value: { org, site } };
    el.chatUtilsUrl = FAKE_CHAT_UTILS;
    el.chatAgentId = 'skills-engineer';
    return el;
  }

  it('mounts nothing when loadChat() returns null (chat switched off for the site)', async () => {
    const offUrl = `data:text/javascript,${encodeURIComponent('export async function loadChat() { return null; }')}`;
    const el = document.createElement('nx-skills-editor');
    el._hash = { value: { org: 'org-off', site: 'site-off' } };
    el.chatUtilsUrl = offUrl;
    el._setStatus = (msg, type) => { el._lastStatus = { msg, type }; };
    await el._ensureChatLoaded();
    expect(el._chatEl).to.equal(null);
    expect(el._lastStatus).to.be.undefined;
  });

  it('mounts the element loadChat() returns, with the org/site context and agent id', async () => {
    const el = makeEditor('org-a', 'site-a');
    await el._ensureChatLoaded();
    const { calls } = await import(FAKE_CHAT_UTILS);
    expect(calls.at(-1)).to.deep.equal({ context: { org: 'org-a', site: 'site-a' } });
    expect(el._chatEl.className).to.equal('fake-chat');
    expect(el._chatEl.getAttribute('agent-id')).to.equal('skills-engineer');
  });

  it('creates the chat once per org/site and again when it changes', async () => {
    const el = makeEditor('org-b', 'site-b');
    const { calls } = await import(FAKE_CHAT_UTILS);
    const before = calls.length;
    await el._ensureChatLoaded();
    await el._ensureChatLoaded();
    expect(calls.length - before).to.equal(1);
    el._hash = { value: { org: 'org-b', site: 'site-c' } };
    await el._ensureChatLoaded();
    expect(calls.length - before).to.equal(2);
    expect(calls.at(-1).context.site).to.equal('site-c');
  });

  it('sends a prompt via the nx-set-prompt document event (same contract as canvas)', async () => {
    const el = makeEditor('org-d', 'site-d');
    el._isChatOpen = true;
    await el._ensureChatLoaded();
    el._formPromptBody = 'Summarize this page';
    el._setStatus = () => {}; // toast needs real Lit; not under test here
    const received = [];
    const listener = (e) => received.push(e.detail);
    document.addEventListener('nx-set-prompt', listener);
    await el._onRunPrompt();
    document.removeEventListener('nx-set-prompt', listener);
    expect(received).to.deep.equal([{ text: 'Summarize this page', autoSend: true }]);
  });
});

describe('renderChatDrawer', () => {
  function values(node) {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(values);
    if (node.values) return [...node.values, ...node.values.flatMap(values)];
    return [];
  }

  const chatEl = document.createElement('div');
  const baseVm = { chatEl, onToggleChat() {} };

  it('renders the loadChat() element while the drawer is open', () => {
    expect(values(renderChatDrawer({ ...baseVm, isChatOpen: true }))).to.include(chatEl);
  });

  it('renders no chat while the drawer is closed', () => {
    expect(values(renderChatDrawer({ ...baseVm, isChatOpen: false }))).to.not.include(chatEl);
  });
});

// ─── Marketplace tab: catalog/installed load, config-write gate, plugin detail ──
describe('NxSkillsEditor — Marketplace tab (list + detail)', () => {
  const realFetch = window.fetch;
  const realAdobeIMS = window.adobeIMS;

  function stubMarketplaceFetch({ write = true, installed = [], catalog } = {}) {
    const plugins = catalog || [{ name: 'web', description: 'Browser automation', version: '1.0.0' }];
    window.fetch = async (url) => {
      const u = String(url);
      if (u.includes('raw.githubusercontent.com')) {
        return { ok: true, status: 200, headers: new Headers(), json: async () => ({ plugins }) };
      }
      if (u.includes('/api/v1/overrides/user')) {
        return { ok: true, status: 200, headers: new Headers(), json: async () => ({ settings: { plugins: { installed } } }) };
      }
      if (u.includes('/config/')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers(write ? { 'x-da-actions': '/s=read,write' } : {}),
          json: async () => ({ flags: { data: [] }, 'marketplace-sources': { data: [] }, 'mcp-servers': { data: [] }, agents: { data: [] } }),
          text: async () => '',
        };
      }
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '' };
    };
  }

  function makeEditor(org, site) {
    const el = document.createElement('nx-skills-editor');
    el._hash = { value: { org, site } };
    el._loadedKey = `${org}/${site}`;
    return el;
  }

  beforeEach(() => {
    initAuth('test-ims-token');
    window.adobeIMS = {
      getAccessToken: () => ({ token: 'test-ims-token' }),
      getProfile: async () => ({ userId: 'user-123', projectedProductContext: [{ prodCtx: { owningEntity: 'ORGID123@AdobeOrg' } }] }),
    };
  });

  afterEach(() => {
    window.fetch = realFetch;
    window.adobeIMS = realAdobeIMS;
    setSkillsBackend({ harness: 'coworker' });
    initAuth(null);
  });

  it('loads the catalog + installed plugins, gates manage on config-write, opens the detail', async () => {
    setSkillsBackend({ harness: 'cma' });
    stubMarketplaceFetch({
      write: true,
      installed: [{
        ref: 'web', enabled: true, manifest: { name: 'web', description: 'Browser automation' }, resolved: { skills: [1], mcpServers: [] },
      }],
      catalog: [
        { name: 'web', description: 'Browser automation', version: '1.0.0' },
        { name: 'commerce', description: 'Commerce ops', version: '2.0.0' },
      ],
    });
    const el = makeEditor('ew-mkt', 'site-mkt');

    await el._ensurePluginsLoaded();

    // catalog loaded from the (built-in) source
    expect(el._marketplaceCatalog.map((e) => e.name)).to.include.members(['web', 'commerce']);
    // installed plugins loaded from the bridge
    expect(el._plugins.map((p) => p.ref)).to.deep.equal(['web']);
    // Add/Remove gated on config-write (x-da-actions granted write)
    expect(el._canManageSources).to.be.true;

    // clicking a plugin opens the detail drill-down
    el._onViewPlugin('web');
    expect(el._viewingPluginName).to.equal('web');
    expect(el._isEditorOpen).to.be.true;
    expect(el._catalogTab).to.equal('marketplace');

    // closing the detail clears it
    el._closeEditor();
    expect(el._viewingPluginName).to.equal(null);
    expect(el._isEditorOpen).to.be.false;
  });

  it('fails the manage gate closed when config-write is not granted', async () => {
    setSkillsBackend({ harness: 'cma' });
    stubMarketplaceFetch({ write: false });
    const el = makeEditor('ew-mkt2', 'site-mkt2');
    await el._ensurePluginsLoaded();
    expect(el._canManageSources).to.be.false;
  });
});

// ─── Marketplace plugin detail render (name/description/source + Adobe logo) ────
describe('renderMarketplacePluginDetail', () => {
  // Templates whose static strings contain `marker`; same `strings` object => Lit reuses the DOM node.
  function findTemplates(node, marker, out = []) {
    if (Array.isArray(node)) node.forEach((n) => findTemplates(n, marker, out));
    else if (node && node.strings) {
      if (node.strings.join('').includes(marker)) out.push(node);
      node.values.forEach((v) => findTemplates(v, marker, out));
    }
    return out;
  }

  it('announces the skills loading/error/empty states from one persistent status node', () => {
    const statusFor = (pluginSkills) => {
      const tpl = findTemplates(renderMarketplacePluginDetail(detailVm({ pluginSkills })), 'role="status"');
      expect(tpl, 'exactly one status node').to.have.length(1);
      return tpl[0];
    };
    const loading = statusFor({ web: { loading: true, skills: [] } });
    const failed = statusFor({ web: { ok: false, loading: false, skills: [] } });
    const empty = statusFor({ web: { ok: true, loading: false, skills: [] } });
    const listed = statusFor({ web: { ok: true, loading: false, skills: [{ name: 'a', description: '' }] } });

    // Same call site in every state, and it is the section template itself (not a per-state child).
    [failed, empty, listed].forEach((t) => expect(t.strings).to.equal(loading.strings));
    expect(loading.strings.join('')).to.include('plugin-detail-skills');

    expect(loading.values).to.include('Loading skills…');
    expect(failed.values).to.include('Couldn\'t load this plugin\'s skills. Try again later.');
    expect(empty.values).to.include('This plugin doesn\'t ship any skills.');
    expect(listed.values).to.include(''); // hidden while the list shows
  });
  // String-flatten a lit-stub template (same approach as the chat-drawer tests).
  function flatten(node) {
    if (node == null || typeof node === 'boolean' || typeof node === 'function') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(flatten).join('');
    if (node.strings) return node.strings.reduce((acc, s, i) => acc + s + flatten(node.values[i]), '');
    return '';
  }

  function detailVm(over = {}) {
    return {
      viewingPluginName: 'web',
      plugins: [],
      marketplaceCatalog: [{
        name: 'web', description: 'Browser automation and web testing', version: '1.0.0',
        sourceOwner: 'adobe', sourceRepo: 'skills', builtIn: true, repository: 'https://github.com/adobe/skills',
      }],
      pluginBusyRef: {},
      onInstallPlugin() {}, onTogglePlugin() {}, onUninstallPlugin() {},
      ...over,
    };
  }

  it('renders full name, description, source, repo link + the Adobe logo for an adobe source', () => {
    const out = flatten(renderMarketplacePluginDetail(detailVm()));
    expect(out).to.include('web');
    expect(out).to.include('Browser automation and web testing');
    expect(out).to.include('adobe/skills');
    expect(out, 'Adobe logo').to.include('plugin-adobe-logo');
    expect(out, 'repo link').to.include('https://github.com/adobe/skills');
  });

  it('shows an Install action when not installed, Uninstall + Disable when installed', () => {
    expect(flatten(renderMarketplacePluginDetail(detailVm()))).to.include('Install');

    const installed = flatten(renderMarketplacePluginDetail(detailVm({
      plugins: [{ ref: 'web', enabled: true, manifest: { name: 'web', description: 'Browser automation and web testing', repository: 'https://github.com/adobe/skills' }, resolved: { skills: [1, 2], mcpServers: [] } }],
    })));
    expect(installed).to.include('Uninstall');
    expect(installed).to.include('Disable');
  });

  it('does NOT show the Adobe logo for a non-adobe source', () => {
    const out = flatten(renderMarketplacePluginDetail(detailVm({
      marketplaceCatalog: [{ name: 'web', description: 'x', sourceOwner: 'acme', sourceRepo: 'plugins', builtIn: false, repository: 'https://github.com/acme/plugins' }],
    })));
    expect(out).to.not.include('plugin-adobe-logo');
    expect(out).to.include('acme/plugins');
  });
});

// The MCPs tab must not flash the da-agent presets on a CMA site while the
// harness/bridge list is still loading.
describe('renderMcpsCatalog — presets vs bridge list', () => {
  function flatten(node) {
    if (node == null || typeof node === 'boolean' || typeof node === 'function') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(flatten).join('');
    if (node.strings) return node.strings.reduce((acc, s, i) => acc + s + flatten(node.values[i]), '');
    return '';
  }
  const vm = (over = {}) => ({
    promptSearch: '',
    catalogFilter: 'all',
    catalogViewMode: 'grid',
    mcpRows: [],
    builtinMcpServers: [],
    mcpCma: null,
    skillDisplayNames: {},
    skillLineCounts: {},
    skillScopes: {},
    setCatalogViewMode() {},
    onDeleteMcpDirect() {},
    ...over,
  });
  const AEM = { id: 'AEM', url: 'https://aem-mcp.example/mcp', description: 'https://aem-mcp.example/mcp', scope: 'agent', tools: [] };

  it('shows a loading placeholder, not the presets, while the harness is unknown', () => {
    const out = flatten(renderMcpsCatalog(vm()));
    expect(out).to.include('Loading');
    expect(out).to.not.include('da-tools');
    expect(out).to.not.include('eds-preview');
  });

  it('CMA: renders the bridge list only, even when it is empty', () => {
    const withAem = flatten(renderMcpsCatalog(vm({ mcpCma: true, builtinMcpServers: [AEM] })));
    expect(withAem).to.include('AEM');
    expect(withAem).to.not.include('da-tools');
    const empty = flatten(renderMcpsCatalog(vm({ mcpCma: true, builtinMcpServers: [] })));
    expect(empty).to.include('Connected (0)');
    expect(empty).to.not.include('da-tools');
  });

  it('CMA: the site\'s DA sheet servers are listed as "Site", with no delete button', () => {
    const row = { key: 'site-srv', url: 'https://site.example/mcp' };
    const out = flatten(renderMcpsCatalog(vm({ mcpCma: true, mcpRows: [row] })));
    expect(out).to.include('site-srv');
    expect(out).to.include('Site');
    expect(out).to.not.include('mcp-delete-btn');
    const legacy = flatten(renderMcpsCatalog(vm({ mcpCma: false, mcpRows: [row] })));
    expect(legacy).to.include('mcp-delete-btn');
  });

  it('not CMA: renders the da-agent presets', () => {
    const out = flatten(renderMcpsCatalog(vm({ mcpCma: false })));
    expect(out).to.include('da-tools');
    expect(out).to.include('eds-preview');
  });
});

describe('renderMcpForm authentication (#602)', () => {
  function flatten(node) {
    if (node == null || typeof node === 'function') return '';
    if (typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(flatten).join('');
    if (node.strings) return node.strings.reduce((acc, str, i) => acc + str + flatten(node.values[i]), '');
    return '';
  }
  const formVm = (over = {}) => ({
    mcpKey: '',
    mcpUrl: '',
    mcpDescription: '',
    mcpHeaders: [],
    mcpAuth: 'none',
    mcpCma: true,
    mcpPassthroughAvailable: false,
    ...over,
  });
  const out = (over) => flatten(renderMcpForm(formVm(over))).replace(/\s+/g, ' ');

  it('CMA: None by default, passthrough offered on a trusted host, other methods disabled, no headers', () => {
    const o = out({ mcpPassthroughAvailable: true });
    expect(o).to.include('<select id="mcp-auth" class="mcp-select" .value=none @change=');
    expect(o).to.include('value="none" ?selected=true');
    expect(o).to.include('value="passthrough" ?selected=false ?disabled=false');
    expect(o).to.include('value="api-key" disabled');
    expect(o).to.include('value="oauth" disabled');
    expect(o).to.not.include('mcp-headers-head');
  });

  it('CMA: passthrough is disabled for an untrusted host', () => {
    const o = out({ mcpUrl: 'https://evil.example/mcp' });
    expect(o).to.include('value="passthrough" ?selected=false ?disabled=true');
    expect(o).to.include('on a trusted Adobe MCP host');
  });

  it('CMA: an edited passthrough entry shows passthrough selected', () => {
    expect(out({ mcpAuth: 'passthrough', mcpPassthroughAvailable: true })).to.include('value="passthrough" ?selected=true');
  });

  it('CMA: the select is bound by .value, so it follows mcpAuth after user changes', () => {
    const t = renderMcpForm(formVm({ mcpAuth: 'passthrough', mcpPassthroughAvailable: true }));
    expect(flatten(t)).to.include('.value=passthrough');
  });

  it('not CMA: keeps the disabled None select and the headers section', () => {
    const o = out({ mcpCma: false });
    expect(o).to.include('<select id="mcp-auth" class="mcp-select" disabled>');
    expect(o).to.include('mcp-headers-head');
  });
});

describe('NxSkillsEditor — MCP harness snapshot', () => {
  afterEach(() => sessionStorage.clear());

  function makeEditor(org, site) {
    const el = document.createElement('nx-skills-editor');
    el._hash = { value: { org, site } };
    return el;
  }

  it('restores the bridge list and harness from the snapshot, so a reload paints them at once', () => {
    const a = makeEditor('snap-org', 'snap-site');
    a._builtinMcpServers = [{ id: 'AEM', scope: 'agent' }];
    a._mcpCma = true;
    a._saveDataSnapshot();

    const b = makeEditor('snap-org', 'snap-site');
    expect(b._mcpCma).to.equal(null);
    expect(b._restoreDataSnapshot()).to.equal(true);
    expect(b._mcpCma).to.equal(true);
    expect(b._builtinMcpServers.map((x) => x.id)).to.deep.equal(['AEM']);
  });

  it('an older snapshot without the harness keeps it unknown (placeholder, not presets)', () => {
    sessionStorage.setItem('da-skills-editor-data:old-org/old-site', JSON.stringify({ mcpRows: [] }));
    const el = makeEditor('old-org', 'old-site');
    expect(el._restoreDataSnapshot()).to.equal(true);
    expect(el._mcpCma).to.equal(null);
  });
});

describe('resolveChatUrl (mirrors da-live getNx)', () => {
  let resolveChatUrl;
  before(async () => { ({ resolveChatUrl } = await import('../../blocks/skills/skills.js')); });
  const at = (href) => new URL(href);
  const P = '/nx2/utils/chat.js';

  it('prod host without ?nx uses da.live', () => {
    expect(resolveChatUrl(P, at('https://da.live/apps/skills'))).to.equal(`https://da.live${P}`);
  });
  it('non-prod host without ?nx uses the main da-nx branch', () => {
    expect(resolveChatUrl(P, at('http://localhost:3000/apps/skills'))).to.equal(`https://main--da-nx--adobe.aem.live${P}`);
    expect(resolveChatUrl(P, at('https://main--da-live--adobe.aem.page/apps/skills'))).to.equal(`https://main--da-nx--adobe.aem.live${P}`);
  });
  it('?nx=local uses localhost:6456 and ?nx=<branch> that branch', () => {
    expect(resolveChatUrl(P, at('http://localhost:3000/x?nx=local'))).to.equal(`http://localhost:6456${P}`);
    expect(resolveChatUrl(P, at('https://da.live/x?nx=feat-a'))).to.equal(`https://feat-a--da-nx--adobe.aem.live${P}`);
  });
  it('ignores an unsafe ?nx value', () => {
    expect(resolveChatUrl(P, at('https://da.live/x?nx=evil.com/%2F'))).to.equal(`https://da.live${P}`);
  });
  it('an unsafe ?nx value on a non-prod host falls back to the main da-nx branch', () => {
    expect(resolveChatUrl(P, at('http://localhost:3000/x?nx=evil.com/%2F'))).to.equal(`https://main--da-nx--adobe.aem.live${P}`);
  });
});

/**
 * Browser history (Back/Forward) for in-app navigation: _navView describes the
 * open detail, _syncHistory pushes one entry per change (or steps back when an
 * in-app close returns to the entry we came from), and _onPopstate replays a
 * popped entry through the same _applyNavView used by the sessionStorage
 * restore. Only items that still exist are reopened.
 */
describe('NxSkillsEditor — browser history', () => {
  let savedState;
  let pushed;
  let backCalls;

  function makeEditor() {
    const el = document.createElement('nx-skills-editor');
    el.attachShadow({ mode: 'open' }); // real Lit does this; _captureTriggerSelector reads shadowRoot
    el._hash = { value: { org: 'org-h', site: 'site-h' } };
    el._loadedKey = 'org-h/site-h';
    el._skills = { alpha: '---\nname: alpha\n---\n' }; // body present: _ensureSkillBody won't fetch
    el._prompts = [{ title: 'Summarize', prompt: 'Summarize this page' }];
    el._mcpRows = [{ key: 'github', url: 'https://mcp.example/mcp' }];
    el._builtinMcpServers = [{ id: 'aem' }];
    return el;
  }

  const popstate = (state) => ({ state: { ...state } });

  beforeEach(() => {
    savedState = history.state;
    pushed = [];
    backCalls = 0;
    history.pushState = (state) => { pushed.push(state); };
    history.back = () => { backCalls += 1; };
    history.replaceState({}, '');
    sessionStorage.removeItem('da-skills-editor-nav:org-h/site-h');
  });

  afterEach(() => {
    delete history.pushState; // drop the own-property stubs; the prototype methods take over again
    delete history.back;
    history.replaceState(savedState, '');
    sessionStorage.removeItem('da-skills-editor-nav:org-h/site-h');
  });

  it('_navView describes the open detail per tab, and null on the list', () => {
    const el = makeEditor();
    expect(el._navView()).to.equal(null);

    el._onViewSkill('alpha');
    expect(el._navView()).to.deep.equal({ type: 'skill-view', id: 'alpha' });

    el._onViewMcpTools('aem');
    expect(el._navView()).to.deep.equal({ type: 'mcp-view', id: 'aem' });

    el._onEditMcp(el._mcpRows[0]);
    expect(el._navView()).to.deep.equal({ type: 'mcp-edit', id: 'github' });

    el._clearForm();
    el._onViewPlugin('web');
    expect(el._navView()).to.deep.equal({ type: 'plugin-view', id: 'web' });

    el._clearForm();
    el._catalogTab = 'prompts';
    el._isEditorOpen = true;
    expect(el._navView()).to.deep.equal({ type: 'new' });
  });

  it('_syncHistory pushes one entry per navigation change, carrying the previous key', () => {
    const el = makeEditor();
    el._historyKey = el._navKey();
    const listKey = el._historyKey;

    el._onViewSkill('alpha');
    el._syncHistory();
    el._syncHistory(); // same view: no duplicate entry

    expect(pushed).to.have.length(1);
    expect(pushed[0]).to.include({ skillsEditorTab: 'skills', skillsEditorPrev: listKey });
    expect(pushed[0].skillsEditorView).to.deep.equal({ type: 'skill-view', id: 'alpha' });
    expect(backCalls).to.equal(0);
  });

  it('_syncHistory steps back instead of pushing when an in-app close returns to the previous entry', () => {
    const el = makeEditor();
    el._historyKey = el._navKey();
    const listKey = el._historyKey;
    el._onViewSkill('alpha');
    el._syncHistory();
    // The browser is now on the pushed entry.
    history.replaceState(pushed[0], '');

    el._isEditorOpen = false; // in-app "back" to the list
    el._viewingSkillId = null;
    el._syncHistory();

    expect(backCalls).to.equal(1);
    expect(pushed).to.have.length(1);
    expect(el._historyKey).to.equal(listKey);
  });

  it('Back/Forward replays a detail view through _applyNavView', async () => {
    const el = makeEditor();
    await el._onPopstate(popstate({ skillsEditorTab: 'skills', skillsEditorView: { type: 'skill-view', id: 'alpha' } }));
    expect(el._catalogTab).to.equal('skills');
    expect(el._isEditorOpen).to.equal(true);
    expect(el._viewingSkillId).to.equal('alpha');

    await el._onPopstate(popstate({ skillsEditorTab: 'mcps', skillsEditorView: { type: 'mcp-edit', id: 'github' } }));
    expect(el._catalogTab).to.equal('mcps');
    expect(el._editingMcpKey).to.equal('github');
    expect(el._viewingSkillId).to.equal(null); // previous detail cleared

    await el._onPopstate(popstate({ skillsEditorTab: 'skills', skillsEditorView: null }));
    expect(el._isEditorOpen).to.equal(false); // list
    expect(el._editingMcpKey).to.equal(null);
  });

  it('Back to an item deleted since lands on the list', async () => {
    const el = makeEditor();
    await el._onPopstate(popstate({ skillsEditorTab: 'skills', skillsEditorView: { type: 'skill-view', id: 'gone' } }));
    expect(el._catalogTab).to.equal('skills');
    expect(el._isEditorOpen).to.equal(false);
    expect(el._viewingSkillId).to.equal(null);

    await el._onPopstate(popstate({ skillsEditorTab: 'mcps', skillsEditorView: { type: 'mcp-view', id: 'unknown' } }));
    expect(el._isEditorOpen).to.equal(false);
    expect(el._viewingMcpServerId).to.equal(null);
  });

  it('keeps an unsaved draft across Back/Forward and drops a blank "new" form', async () => {
    const el = makeEditor();
    el._catalogTab = 'prompts';
    el._isEditorOpen = true;
    el._formPromptTitle = 'my draft';
    el._isFormDirty = true;

    // Leaving snapshots the draft...
    await el._onPopstate(popstate({ skillsEditorTab: 'skills', skillsEditorView: null }));
    expect(el._dirtyForms.prompts.formPromptTitle).to.equal('my draft');
    expect(el._formPromptTitle).to.equal('');

    // ...and Forward to the "new" entry restores it.
    await el._onPopstate(popstate({ skillsEditorTab: 'prompts', skillsEditorView: { type: 'new' } }));
    expect(el._isEditorOpen).to.equal(true);
    expect(el._isFormDirty).to.equal(true);
    expect(el._formPromptTitle).to.equal('my draft');

    // A "new" entry with no draft lands on the list.
    await el._onPopstate(popstate({ skillsEditorTab: 'mcps', skillsEditorView: { type: 'new' } }));
    expect(el._isEditorOpen).to.equal(false);
  });

  it('ignores hidden tabs and entries that match the current view', async () => {
    const el = makeEditor();
    await el._onPopstate(popstate({ skillsEditorTab: 'memory', skillsEditorView: null }));
    expect(el._catalogTab).to.not.equal('memory');

    el._onViewSkill('alpha');
    const before = el._navKey();
    await el._onPopstate(popstate({ skillsEditorTab: 'skills', skillsEditorView: { type: 'skill-view', id: 'alpha' } }));
    expect(el._navKey()).to.equal(before);
    expect(el._historyKey).to.equal(before);
  });

  it('updated() does not push history while a popped entry is being replayed', () => {
    const el = makeEditor();
    el._isHistoryReady = true;
    el._historyKey = el._navKey();
    el._onViewSkill('alpha'); // nav changed since the last entry

    el._isApplyingHistory = true;
    el.updated(new Map());
    expect(pushed).to.have.length(0);

    el._isApplyingHistory = false;
    el.updated(new Map());
    expect(pushed).to.have.length(1);
  });

  it('a reload restores the same detail from sessionStorage (shared item types with history)', async () => {
    const saver = makeEditor();
    saver._onEditMcp(saver._mcpRows[0]);
    saver._saveNavState();
    const saved = JSON.parse(sessionStorage.getItem('da-skills-editor-nav:org-h/site-h'));
    expect(saved).to.include({ tab: 'mcps', itemType: 'mcp-edit', itemId: 'github' });

    const reloaded = makeEditor();
    await reloaded._restoreNavState();
    expect(reloaded._catalogTab).to.equal('mcps');
    expect(reloaded._editingMcpKey).to.equal('github');

    // The same saved item, removed since, lands on the list.
    const removed = makeEditor();
    removed._mcpRows = [];
    await removed._restoreNavState();
    expect(removed._catalogTab).to.equal('mcps');
    expect(removed._isEditorOpen).to.equal(false);
  });

  it('a tab saved before NAV_VIEW (itemType "mcp") still reopens the edit form', async () => {
    sessionStorage.setItem('da-skills-editor-nav:org-h/site-h', JSON.stringify({
      tab: 'mcps', editorOpen: true, itemType: 'mcp', itemId: 'github',
    }));
    const el = makeEditor();
    await el._restoreNavState();
    expect(el._editingMcpKey).to.equal('github');
    expect(el._isEditorOpen).to.equal(true);
  });
});
