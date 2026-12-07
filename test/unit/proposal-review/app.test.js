import { expect } from '@esm-bundle/chai';
import '../../../tools/proposal-review/proposal-review.js';
import {
  chatTurnSubscribers, comparisonRequests, promptRequests, sdk,
} from './fixtures/sdk.js';
import pageProposalsSkill from '../../../tools/proposal-review/page-proposals.js';

const KEY = '013b3131';
const ID = `ai-change-${KEY}-abc123`;
const BASE = '/snapshot/org/site/main';
const FIRST = `/org/site/.snapshots/${ID}/first.html`;
const { openComparison, setPrompt } = sdk.actions;
const { token } = sdk;

async function until(predicate) {
  for (let count = 0; count < 100; count += 1) {
    if (predicate()) return;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error('Timed out waiting for the review UI.');
}

function click(app, label, parent = app) {
  const button = [...parent.querySelectorAll('button')].find((item) => (
    item.textContent === label || item.getAttribute('aria-label') === label
  ));
  expect(button, label).not.to.equal(undefined);
  expect(button.disabled, `${label} should be enabled`).to.equal(false);
  button.click();
}

function finishChatTurn(status = 'completed') {
  chatTurnSubscribers.forEach((callback) => callback({ status }));
}

describe('AI change snapshots extension UI', () => {
  let app;
  let resources;
  let calls;
  let failListing;

  beforeEach(async () => {
    resources = [{ path: '/first', status: 200 }, { path: '/second', status: 200 }];
    calls = [];
    failListing = false;
    comparisonRequests.length = 0;
    promptRequests.length = 0;
    window.proposalReviewFetch = async (url, options = {}) => {
      const { pathname } = new URL(url);
      calls.push({ pathname, method: options.method || 'GET' });
      if (pathname === BASE) {
        if (failListing) return new Response(null, { status: 500 });
        return Response.json({ snapshots: [ID, 'ai-change-deadbeef-abc123', 'legacy'] });
      }
      if (pathname === `${BASE}/${ID}`) {
        return Response.json({ manifest: {
          id: ID, title: 'AI change by Test Author: Demo edits', resources,
        } });
      }
      return new Response(null, { status: 200 });
    };
    app = document.createElement('proposal-review-app');
    document.body.append(app);
    await until(() => app.querySelectorAll('article').length === 2);
  });

  afterEach(() => {
    app.remove();
    sdk.token = token;
    sdk.capabilities.chatTurnCompleted = 1;
    sdk.actions.openComparison = openComparison;
    sdk.actions.setPrompt = setPrompt;
    delete window.proposalReviewFetch;
  });

  it('groups current-user pages by attributed snapshot and exposes only review actions', () => {
    expect(app.textContent).to.include('org/site');
    expect(app.textContent).to.include('AI change by Test Author: Demo edits');
    expect(app.textContent).to.include('1 snapshot');
    expect(app.querySelectorAll('.snapshot')).to.have.length(1);
    const buttons = [...app.querySelectorAll('button')].map((button) => button.textContent);
    expect(buttons).not.to.include.members(['Discard', 'Apply this change', 'Apply all changes']);
    const link = app.querySelector('article a');
    expect(link.textContent).to.equal('Open in aem.reviews');
    expect(link.href).to.equal(`https://${ID}--main--site--org.aem.reviews/first`);
    expect(link.target).to.equal('_blank');
    expect(link.rel).to.include('noopener');
    expect(calls.every(({ method }) => ['GET', 'HEAD'].includes(method))).to.equal(true);
    expect(calls.some(({ pathname }) => pathname.includes('deadbeef'))).to.equal(false);
  });

  it('refreshes manifests and distinguishes listing errors from an empty snapshot', async () => {
    failListing = true;
    click(app, 'Refresh');
    await until(() => !!app.querySelector('[role="alert"]'));
    expect(app.textContent).not.to.include('No AI change snapshots');
    failListing = false;
    resources.length = 0;
    click(app, 'Refresh');
    await until(() => !app._busy);
    expect(app.querySelector('[role="alert"]')).to.equal(null);
    expect(app.querySelectorAll('article')).to.have.length(0);
    expect(app.textContent).to.include('No readable HTML pages in this snapshot');
  });

  ['completed', 'aborted', 'error'].forEach((status) => {
    it(`refreshes snapshot pages when a chat turn ends with ${status}`, async () => {
      resources.push({ path: '/new', status: 200 });
      finishChatTurn(status);
      await until(() => app.querySelectorAll('article').length === 3);
      expect(app.textContent).to.include('/new');
    });
  });

  it('coalesces chat-turn refreshes while loading', async () => {
    const fetchImpl = window.proposalReviewFetch;
    let release;
    let intercepted = false;
    window.proposalReviewFetch = (url, options) => {
      if (new URL(url).pathname === BASE && !intercepted) {
        intercepted = true;
        return new Promise((resolve) => { release = () => resolve(fetchImpl(url, options)); });
      }
      return fetchImpl(url, options);
    };
    click(app, 'Refresh');
    finishChatTurn();
    finishChatTurn('aborted');
    resources.push({ path: '/new', status: 200 });
    release();
    await until(() => !app._busy && !app._refreshPending);
    expect(calls.filter(({ pathname }) => pathname === BASE)).to.have.length(3);
    expect(app.querySelectorAll('article')).to.have.length(3);
  });

  it('unsubscribes on disconnect and restores a single subscription on reconnect', async () => {
    expect(chatTurnSubscribers.size).to.equal(1);
    app.remove();
    expect(chatTurnSubscribers.size).to.equal(0);
    const count = calls.length;
    resources.push({ path: '/new', status: 200 });
    finishChatTurn();
    expect(calls).to.have.length(count);
    document.body.append(app);
    await until(() => app.querySelectorAll('article').length === 3);
    expect(chatTurnSubscribers.size).to.equal(1);
  });

  it('keeps manual refresh available on older hosts', async () => {
    app.remove();
    sdk.capabilities.chatTurnCompleted = undefined;
    document.body.append(app);
    await until(() => !app._busy);
    expect(chatTurnSubscribers.size).to.equal(0);
    resources.push({ path: '/new', status: 200 });
    click(app, 'Refresh');
    await until(() => app.querySelectorAll('article').length === 3);
  });

  it('compares saved snapshot source against its original through the host', () => {
    const count = calls.length;
    click(app, 'View diff', app.querySelector('article'));
    expect(comparisonRequests).to.deep.equal([{
      candidate: FIRST, baseline: '/org/site/first.html',
    }]);
    expect(calls).to.have.length(count);
    expect(app.querySelector('dialog, iframe')).to.equal(null);
  });

  it('reports an unsupported host comparison without modifying any content', () => {
    sdk.actions.openComparison = undefined;
    click(app, 'View diff', app.querySelector('article'));
    expect(app.querySelector('[role="alert"]').textContent).to.include('Host comparison is unavailable');
    sdk.actions.openComparison = () => { throw new TypeError('invalid-comparison'); };
    click(app, 'View diff', app.querySelector('article'));
    expect(app.querySelector('[role="alert"]').textContent).to.include('?nx=<branch>');
    expect(calls.every(({ method }) => ['GET', 'HEAD'].includes(method))).to.equal(true);
  });

  it('does not request any snapshots when the signed-in user is unknown', async () => {
    app.remove();
    sdk.token = undefined;
    calls.length = 0;
    app = document.createElement('proposal-review-app');
    document.body.append(app);
    await until(() => !!app.querySelector('[role="alert"]'));
    expect(app.querySelector('[role="alert"]').textContent).to.include('signed-in user');
    expect(app.querySelectorAll('article')).to.have.length(0);
    expect(calls).to.have.length(0);
  });

  it('shows settings without checking catalogs or automatically installing skills', () => {
    const gear = app.querySelector('.title').firstElementChild;
    expect(gear.getAttribute('aria-label')).to.equal('Settings');
    expect(gear.getAttribute('aria-expanded')).to.equal('false');
    expect(app.querySelector('.settings-panel')).to.equal(null);
    expect(promptRequests).to.have.length(0);
    expect(calls.every(({ pathname }) => pathname.startsWith('/snapshot/')
      || pathname.startsWith('/source/'))).to.equal(true);
  });

  it('toggles settings and restores keyboard focus when dismissed with Escape', () => {
    click(app, 'Settings');
    const install = app.querySelector('.settings-panel button');
    expect(document.activeElement).to.equal(install);
    install.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(app.querySelector('.settings-panel')).to.equal(null);
    expect(document.activeElement).to.equal(app.querySelector('.settings-toggle'));
    click(app, 'Settings');
    click(app, 'Settings');
    expect(app.querySelector('.settings-panel')).to.equal(null);
  });

  it('installs the snapshot skill personalized to the same user key used by the listing', async () => {
    const count = calls.length;
    click(app, 'Settings');
    click(app, 'Install Skill');
    app._addSkill();
    await until(() => !app._installingSkill);
    expect(promptRequests).to.deep.equal([{
      text: `add or update this personal skill\n\n${pageProposalsSkill.replaceAll('{{AI_CHANGE_USER_KEY}}', KEY)}`,
      options: { autoSend: true },
    }]);
    expect(promptRequests[0].text).not.to.include('{{AI_CHANGE_USER_KEY}}');
    expect(app.querySelector('.settings-panel [role="status"]').textContent).to.include('Request sent to chat');
    expect(calls).to.have.length(count);
    finishChatTurn();
    await until(() => !app._busy);
    expect(promptRequests).to.have.length(1);
  });

  it('retains the install offer after a dispatch failure and permits retry', async () => {
    click(app, 'Settings');
    sdk.actions.setPrompt = () => { throw new Error('Chat is unavailable'); };
    click(app, 'Install Skill');
    expect(app.querySelector('.settings-panel [role="alert"]').textContent).to.include('Chat is unavailable');
    sdk.actions.setPrompt = setPrompt;
    click(app, 'Install Skill');
    await until(() => !app._installingSkill);
    expect(promptRequests).to.have.length(1);
  });

  it('reports missing chat dispatch support and asynchronous dispatch failures', async () => {
    click(app, 'Settings');
    sdk.actions.setPrompt = undefined;
    click(app, 'Install Skill');
    expect(app.querySelector('.settings-panel [role="alert"]').textContent).to.include('Update the Experience Workspace SDK');
    sdk.actions.setPrompt = async () => { throw new Error('Chat send failed'); };
    click(app, 'Install Skill');
    await until(() => !app._installingSkill);
    expect(app.querySelector('.settings-panel [role="alert"]').textContent).to.include('Chat send failed');
    expect(app.querySelector('.settings-panel button').disabled).to.equal(false);
    expect(app.querySelector('.settings-panel [role="status"]')).to.equal(null);
  });
});
