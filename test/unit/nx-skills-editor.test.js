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
import { renderChatDrawer, renderMarketplacePluginDetail, renderMcpsCatalog } from '../../blocks/skills/renderers.js';
import { setSkillsBackend } from '../../blocks/skills/skills-editor-api.js';
import { initAuth } from '../../blocks/skills/utils/da-fetch.js';

/**
 * Component-level guard for CMA harness detection: `ew.coworker === 'cma'` (org
 * or site level) + IMS entitlement must flip the editor to the bridge - skills,
 * the AEM MCP server and the drawer chat - matching da-nx's loadChat(). The
 * old `ew.altHarness` activation-key flag is gone (#192); it must NOT select
 * the bridge anymore.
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
    setSkillsBackend({ cma: false });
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

  it('stays on the AO path when ew.coworker=cma is set but the org is not entitled', async () => {
    stubIms({ entitled: false });
    const calls = stubFetch({ orgFlags: [], siteFlags: [{ key: 'ew.coworker', value: 'cma' }] });
    const el = makeEditor('ew-not-entitled', 'site-1b');

    await el._reload();

    expect(el._builtinMcpServers).to.deep.equal([]);
    expect(calls.some((c) => c.u.includes('/api/v1/mcp-servers'))).to.be.false;
  });

  it('ew.coworker=true (Coworker, not CMA) does NOT select the bridge', async () => {
    const calls = stubFetch({ orgFlags: [], siteFlags: [{ key: 'ew.coworker', value: 'true' }] });
    const el = makeEditor('ew-coworker-true', 'site-1c');

    await el._reload();

    expect(calls.some((c) => c.u.includes('/api/v1/mcp-servers'))).to.be.false;
  });

  it('a legacy ew.altHarness value does NOT select the bridge (#192 - the flag is gone)', async () => {
    const calls = stubFetch({ orgFlags: [{ key: 'ew.altHarness', value: 'cma-key' }], siteFlags: [] });
    const el = makeEditor('ew-legacy-flagged', 'site-1d');

    await el._reload();

    expect(el._builtinMcpServers).to.deep.equal([]);
    expect(calls.some((c) => c.u.includes('/api/v1/mcp-servers'))).to.be.false;
  });

  it('stays on the AO/da-agent path (no bridge calls) when no CMA flag anywhere', async () => {
    const calls = stubFetch({ orgFlags: [], siteFlags: [] });
    const el = makeEditor('ew-unflagged', 'site-2');

    await el._reload();

    // No bridge traffic and no bridge-sourced MCP servers on the AO path.
    expect(el._builtinMcpServers).to.deep.equal([]);
    expect(el._mcpCma).to.equal(false);
    expect(calls.some((c) => c.u.includes('/api/v1/mcp-servers'))).to.be.false;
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
    setSkillsBackend({ cma: false });
    initAuth(null);
  });

  it('loads the catalog + installed plugins, gates manage on config-write, opens the detail', async () => {
    setSkillsBackend({ cma: true });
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
    setSkillsBackend({ cma: true });
    stubMarketplaceFetch({ write: false });
    const el = makeEditor('ew-mkt2', 'site-mkt2');
    await el._ensurePluginsLoaded();
    expect(el._canManageSources).to.be.false;
  });
});

// ─── Marketplace plugin detail render (name/description/source + Adobe logo) ────
describe('renderMarketplacePluginDetail', () => {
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

  it('not CMA: renders the da-agent presets', () => {
    const out = flatten(renderMcpsCatalog(vm({ mcpCma: false })));
    expect(out).to.include('da-tools');
    expect(out).to.include('eds-preview');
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
