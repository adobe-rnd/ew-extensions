import { expect } from '@esm-bundle/chai';
import {
  setSkillsBackend,
  readRollbackMarker,
  fetchRollbackPlan,
  runRollbackRestore,
  retryRollbackRecord,
  ROLLBACK_MARKER_PATH,
} from '../../blocks/skills/skills-editor-api.js';
import { initAuth } from '../../blocks/skills/utils/da-fetch.js';

// claudebridge #530: CMA -> da-agent rollback restore, against an in-memory
// DA (config sheets, sources, listings) and bridge.
const MARKER = `/org1/site1/${ROLLBACK_MARKER_PATH}`;
let da;
let bridge;
let calls;

function reset({ completeStatus = 201, skillPutStatus = 200, existingSkill = null, existingMcp = null } = {}) {
  da = {
    config: {
      skills: { data: existingSkill ? [{ key: existingSkill, content: 'x', status: 'approved' }] : [] },
      'mcp-servers': { data: existingMcp ? [existingMcp] : [] },
    },
    sources: new Map(),
    skillPutStatus,
  };
  bridge = { completeStatus, posted: [] };
  calls = [];
}

const res = (body, status = 200, headers = {}) => new Response(
  typeof body === 'string' ? body : JSON.stringify(body),
  { status, headers },
);

async function fakeFetch(url, opts = {}) {
  const u = new URL(url);
  const m = opts.method || 'GET';
  calls.push(`${m} ${u.host}${u.pathname}`);
  if (u.host.includes('claudebridge')) {
    if (u.pathname.endsWith('/plan')) return res({ skills: [], mcpServers: [] });
    bridge.posted.push(JSON.parse(opts.body));
    return res({ completedAt: '2026-12-09T12:00:00.000Z' }, bridge.completeStatus);
  }
  const p = u.pathname;
  if (p.startsWith('/config/')) {
    if (m === 'POST') { da.config = JSON.parse(opts.body.get('config')); return res({}); }
    return res(da.config, 200, { 'x-da-actions': '/org1/site1=read,write' });
  }
  if (p.startsWith('/list/')) {
    return res([...da.sources.keys()]
      .filter((k) => k.startsWith('/org1/site1/.da/skills/'))
      .map((k) => ({ name: k.split('/').pop().replace(/\.md$/, ''), ext: 'md', path: k })));
  }
  if (p.startsWith('/source/')) {
    const key = p.slice('/source'.length);
    if (m === 'PUT') {
      if (key.includes('/.da/skills/') && da.skillPutStatus !== 200) return res({}, da.skillPutStatus);
      da.sources.set(key, await opts.body.get('data').text());
      return res({}, 201);
    }
    return da.sources.has(key) ? res(da.sources.get(key)) : res('', 404);
  }
  return res({}, 404);
}

const PLAN = {
  skills: [
    { skillId: 's1', name: 'brand-voice', owner: 'alice', disabled: false, skillMd: '---\nname: brand-voice\n---\nA', extraFiles: 0 },
    { skillId: 's2', name: 'seo-check', owner: 'bob', disabled: true, skillMd: '---\nname: seo-check\n---\nB', extraFiles: 0 },
    { skillId: 's3', name: 'unpicked', owner: 'bob', disabled: false, skillMd: 'x', extraFiles: 0 },
  ],
  mcpServers: [{ key: 'm2', url: 'https://m2.example.com/mcp?k=1', urlSha256: 'h2', enabled: false, owner: 'alice' }],
  excluded: [{ kind: 'skill', id: 'o1', name: 'org-skill', reason: 'org_scope' }],
};
const SEL = () => ({ skills: new Set(['s1', 's2']), mcp: new Set(['h2']) });
const marker = () => JSON.parse(da.sources.get(MARKER));

describe('CMA -> da-agent rollback restore (claudebridge #530)', () => {
  const realFetch = window.fetch;
  const realIMS = window.adobeIMS;

  beforeEach(() => {
    reset();
    initAuth('t');
    window.adobeIMS = {
      getAccessToken: () => ({ token: 't' }),
      getProfile: async () => ({ userId: 'admin-1', projectedProductContext: [{ prodCtx: { owningEntity: 'ORG@AdobeOrg' } }] }),
    };
    window.fetch = fakeFetch;
    setSkillsBackend({ cma: false });
  });

  afterEach(() => {
    window.fetch = realFetch;
    window.adobeIMS = realIMS;
    initAuth(null);
  });

  it('restores the selection into DA, records it on the bridge, writes the marker', async () => {
    expect((await readRollbackMarker('org1', 'site1')).exists).to.equal(false);
    const r = await runRollbackRestore('org1', 'site1', PLAN, SEL());
    expect(r.restored.map((i) => i.id)).to.deep.equal(['s1', 's2', 'h2']);
    expect(r.skipped.find((i) => i.id === 's3').reason).to.equal('not_selected');
    expect(da.sources.get('/org1/site1/.da/skills/brand-voice.md')).to.equal(PLAN.skills[0].skillMd);
    expect(da.config.skills.data.find((x) => x.key === 'seo-check').status).to.equal('draft');
    const row = da.config['mcp-servers'].data.find((x) => x.key === 'm2');
    expect(row.url).to.equal('https://m2.example.com/mcp?k=1');
    expect(String(row.enabled)).to.equal('false');
    expect(bridge.posted[0].restored).to.deep.equal([{ kind: 'skill', id: 's1' }, { kind: 'skill', id: 's2' }, { kind: 'mcp', id: 'h2' }]);
    expect(marker()).to.include({ by: 'admin-1', completedAt: '2026-12-09T12:00:00.000Z', bridgeRecorded: true, declined: false });
    expect((await readRollbackMarker('org1', 'site1')).exists).to.equal(true);
  });

  it('keeps DA on conflicts (same skill name, same MCP url)', async () => {
    reset({ existingSkill: 'brand-voice', existingMcp: { key: 'other', url: 'https://m2.example.com/mcp?k=1' } });
    const r = await runRollbackRestore('org1', 'site1', PLAN, SEL());
    expect(r.skipped.filter((i) => i.reason === 'exists_in_da').map((i) => i.id).sort()).to.deep.equal(['h2', 's1']);
    expect(da.config.skills.data.find((x) => x.key === 'brand-voice').content).to.equal('x');
  });

  it('a failed DA write leaves no marker but records what did land', async () => {
    reset({ skillPutStatus: 500 });
    const r = await runRollbackRestore('org1', 'site1', PLAN, SEL());
    expect(r.failed).to.have.length(2);
    expect(r.markerWritten).to.equal(false);
    expect(da.sources.has(MARKER)).to.equal(false);
    expect(bridge.posted[0].restored).to.deep.equal([{ kind: 'mcp', id: 'h2' }]);
  });

  it('a failed bridge record still writes the marker, flagged, and the retry completes it', async () => {
    reset({ completeStatus: 502 });
    const r = await runRollbackRestore('org1', 'site1', PLAN, SEL());
    expect(r.markerWritten).to.equal(true);
    expect(marker().bridgeRecorded).to.equal(false);
    bridge.completeStatus = 201;
    expect((await retryRollbackRecord('org1', 'site1', marker())).ok).to.equal(true);
    expect(marker().bridgeRecorded).to.equal(true);
  });

  it('declined: writes nothing to DA but the marker, and records everything as skipped', async () => {
    await runRollbackRestore('org1', 'site1', PLAN, SEL(), { declined: true });
    expect(da.sources.has('/org1/site1/.da/skills/brand-voice.md')).to.equal(false);
    expect(marker().declined).to.equal(true);
    expect(bridge.posted[0].skipped).to.have.length(4);
  });

  it('fetches the plan from the bridge rollback path, site encoded', async () => {
    const r = await fetchRollbackPlan('Exp Workspace', 'site1');
    expect(r.ok).to.equal(true);
    expect(calls).to.include('GET aem-sites-claudebridge-va6.adobe.io/api/v1/rollback/sites/Exp%20Workspace/site1/plan');
  });
});
