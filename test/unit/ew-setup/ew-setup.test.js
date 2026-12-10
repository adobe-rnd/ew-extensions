import { expect } from '@esm-bundle/chai';
import '../../../tools/ew-setup/ew-setup.js';
import { initAuth } from '../../../blocks/skills/utils/da-fetch.js';

// Regression for ew-extensions#114: DA's POST /config replaces the whole config
// and keeps no history. A 404 may be a config that exists but hasn't propagated,
// so the wizard must never build a write on it, and must never mangle a
// single-sheet config.
describe('ew-setup: enable Experience Workspace (site config)', () => {
  const realFetch = window.fetch;
  let stored;
  let status;
  let posts;
  let n = 0;
  let site;
  let el;

  const flagsOf = (cfg) => cfg.flags.data;

  beforeEach(() => {
    n += 1;
    site = `ews-${n}`;
    posts = [];
    status = 200;
    stored = {
      ':names': ['flags', 'skills'],
      ':type': 'multi-sheet',
      flags: { data: [{ key: 'ew.coworker', value: 'true' }] },
      skills: { data: [{ key: 's1', content: 'x' }] },
    };
    window.fetch = async (url, opts = {}) => {
      if (!String(url).includes(`/config/org/${site}`)) return new Response('', { status: 404 });
      if ((opts.method || 'GET') === 'POST') {
        const cfg = JSON.parse(opts.body.get('config'));
        posts.push(cfg);
        stored = cfg;
        status = 200;
        return new Response('{}', { status: 201 });
      }
      if (status !== 200) return new Response('', { status });
      return new Response(JSON.stringify(stored), { status: 200 });
    };
    el = document.createElement('ew-setup-app');
    el._org = 'org';
    el._site = site;
    el._step = 1;
  });

  afterEach(() => {
    window.fetch = realFetch;
    initAuth(null);
  });

  it('a 404 read writes nothing and asks before creating a config', async () => {
    status = 404;
    await el._onEnableEw();
    expect(posts).to.have.length(0);
    expect(el._configStatus).to.equal('missing');
  });

  it('"Create new config" writes a fresh flags config when a fresh re-read is still 404', async () => {
    status = 404;
    await el._onEnableEw();
    await el._onCreateConfig();
    expect(posts).to.have.length(1);
    expect(flagsOf(posts[0])).to.deep.equal([{ key: 'ew.enabled', value: 'true' }]);
    expect(posts[0][':names']).to.deep.equal(['flags']);
    expect(el._configStatus).to.equal('written');
  });

  it('"Create new config" keeps every sheet when the config has appeared since', async () => {
    status = 404;
    await el._onEnableEw();
    status = 200;
    await el._onCreateConfig();
    expect(posts).to.have.length(1);
    expect(posts[0].skills).to.deep.equal({ data: [{ key: 's1', content: 'x' }] });
    expect(flagsOf(posts[0])).to.deep.include({ key: 'ew.coworker', value: 'true' });
    expect(flagsOf(posts[0])).to.deep.include({ key: 'ew.enabled', value: 'true' });
  });

  it('adds ew.enabled to an existing multi-sheet config without dropping sheets', async () => {
    await el._onEnableEw();
    expect(posts).to.have.length(1);
    expect(posts[0][':names']).to.have.members(['flags', 'skills']);
    expect(posts[0].skills.data).to.have.length(1);
    expect(flagsOf(posts[0])).to.deep.include({ key: 'ew.enabled', value: 'true' });
    expect(el._configStatus).to.equal('written');
  });

  it('lists a newly added flags sheet in :names exactly once', async () => {
    stored = { ':names': ['settings'], ':type': 'multi-sheet', settings: { data: [] } };
    await el._onEnableEw();
    expect(posts[0][':names']).to.deep.equal(['settings', 'flags']);
    expect(posts[0][':type']).to.equal('multi-sheet');
  });

  it('a double click writes once', async () => {
    await Promise.all([el._onEnableEw(), el._onEnableEw()]);
    expect(posts).to.have.length(1);
  });

  it('turns a single-sheet config into a valid multi-sheet one instead of corrupting it', async () => {
    stored = {
      ':type': 'sheet',
      ':sheetname': 'prompts',
      total: 1,
      offset: 0,
      limit: 1,
      data: [{ key: 'p1', value: 'hi' }],
    };
    await el._onEnableEw();
    expect(posts).to.have.length(1);
    const [cfg] = posts;
    expect(cfg[':type']).to.equal('multi-sheet');
    expect(cfg[':names']).to.have.members(['prompts', 'flags']);
    expect(cfg).to.not.have.property('data');
    expect(cfg.prompts.data).to.deep.equal([{ key: 'p1', value: 'hi' }]);
  });

  it('recognises ew.enabled in a single "flags" sheet and writes nothing', async () => {
    stored = {
      ':type': 'sheet',
      ':sheetname': 'flags',
      data: [{ key: 'ew.enabled', value: 'true' }],
    };
    await el._onEnableEw();
    expect(posts).to.have.length(0);
    expect(el._configStatus).to.equal('exists');
  });

  it('a 403 read shows the permission message and writes nothing', async () => {
    status = 403;
    await el._onEnableEw();
    expect(posts).to.have.length(0);
    expect(el._configStatus).to.equal('error');
    expect(el._errorMsg).to.equal('permission');
  });

  it('an empty or unrecognisable 200 body is refused, not overwritten', async () => {
    stored = {};
    await el._onEnableEw();
    expect(posts).to.have.length(0);
    expect(el._configStatus).to.equal('error');
  });
});
