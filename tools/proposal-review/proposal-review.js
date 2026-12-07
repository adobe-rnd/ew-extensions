import { resolveNxOrigin } from '../../blocks/skills/utils/codemirror-loader.js';
import { getUserKey, ProposalReview } from './api.js';
import pageProposalsSkill from './page-proposals.js';

const DA_SDK = import(`${resolveNxOrigin()}/nx/utils/sdk.js`).then((module) => module.default);

// Same glyphs as da-nx's A2UI ActionButton renderer.
const ICONS = {
  Layers: 'm2 7 8-4 8 4-8 4-8-4Zm0 4 8 4 8-4M2 15l8 4 8-4',
  Settings: 'm8 2-.5 2-1.6.9L4 4.3 2 7.7l1.5 1.4v1.8L2 12.3l2 3.4 1.9-.6 1.6.9.5 2h4l.5-2 1.6-.9 1.9.6 2-3.4-1.5-1.4V9.1L18 7.7l-2-3.4-1.9.6-1.6-.9-.5-2H8Zm5 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export class ProposalReviewApp extends HTMLElement {
  connectedCallback() {
    if (this._started) {
      this._subscribeChatTurns();
      this._refresh();
      return;
    }
    this._started = true;
    this._snapshots = [];
    this._busy = true;
    this._message = 'Connecting to Experience Workspace...';
    this._render();
    this._connect();
  }

  async _connect() {
    try {
      const sdk = await DA_SDK;
      this._sdk = sdk;
      const org = sdk.context?.org || sdk.project?.org;
      const site = sdk.context?.site || sdk.context?.repo || sdk.project?.site || sdk.project?.repo;
      const userKey = await getUserKey(sdk.token);
      this._review = new ProposalReview({
        org, site, userKey, daFetch: sdk.actions?.daFetch,
      });
      this._site = `${org}/${site}`;
      this._busy = false;
      this._subscribeChatTurns();
      await this._refresh();
    } catch (error) {
      this._busy = false;
      this._error = error.message;
      this._message = '';
      this._render();
    }
  }

  disconnectedCallback() {
    this._unsubscribeChatTurn?.();
    this._unsubscribeChatTurn = null;
    this._refreshPending = false;
  }

  _subscribeChatTurns() {
    if (!this.isConnected || this._unsubscribeChatTurn
      || this._sdk?.capabilities?.chatTurnCompleted !== 1
      || typeof this._sdk.actions?.subscribeChatTurnCompleted !== 'function') return;
    this._unsubscribeChatTurn = this._sdk.actions.subscribeChatTurnCompleted(() => this._refresh());
  }

  _button(label, action, { disabled = this._busy, accent = false, icon } = {}) {
    const button = element('button', label, accent ? 'accent' : '');
    button.type = 'button';
    button.disabled = disabled;
    if (icon) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      Object.entries({
        viewBox: '0 0 20 20',
        width: '18',
        height: '18',
        'aria-hidden': 'true',
        focusable: 'false',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '1.5',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }).forEach(([name, value]) => svg.setAttribute(name, value));
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', ICONS[icon]);
      svg.append(path);
      button.prepend(svg);
    }
    button.addEventListener('click', action);
    return button;
  }

  async _refresh() {
    if (!this.isConnected || !this._review) return;
    if (this._busy) {
      this._refreshPending = true;
      return;
    }
    this._refreshPending = false;
    this._busy = true;
    this._error = '';
    this._message = 'Loading your AI change snapshots...';
    this._render();
    try {
      this._snapshots = await this._review.list();
      this._message = '';
    } catch (error) {
      this._error = error.message;
      this._message = '';
      this._snapshots = [];
    } finally {
      this._busy = false;
      this._render();
      if (this._refreshPending) this._refresh();
    }
  }

  _compare(page) {
    this._error = '';
    try {
      if (typeof this._sdk.actions?.openComparison !== 'function') {
        throw new Error('Host comparison is unavailable. Use an Experience Workspace host and SDK that support source-path comparisons.');
      }
      this._sdk.actions.openComparison({ candidate: page.path, baseline: page.baseline });
    } catch (error) {
      this._error = error.message === 'invalid-comparison'
        ? 'This SDK does not support source-path comparisons. Use ?nx=<branch> to load a matching SDK and open the extension in an updated Experience Workspace host.'
        : error.message;
    }
    this._render();
  }

  async _addSkill() {
    if (!this._sdk || !this._review || this._busy || this._installingSkill) return;
    this._installingSkill = true;
    this._skillRequested = false;
    this._skillError = '';
    this._render();
    try {
      if (typeof this._sdk.actions?.setPrompt !== 'function') {
        throw new Error('This host cannot send a message to chat. Update the Experience Workspace SDK.');
      }
      const skill = pageProposalsSkill.replaceAll('{{AI_CHANGE_USER_KEY}}', this._review.userKey);
      await this._sdk.actions.setPrompt(`add or update this personal skill\n\n${skill}`, { autoSend: true });
      this._skillRequested = true;
    } catch (error) {
      this._skillError = error.message;
    } finally {
      this._installingSkill = false;
      if (this.isConnected) this._render();
    }
  }

  _toggleSettings() {
    this._settingsOpen = !this._settingsOpen;
    this._render();
    this.querySelector(this._settingsOpen ? '.settings-panel button' : '.settings-toggle')?.focus();
  }

  _renderSettings() {
    if (!this._settingsOpen) return;
    const panel = element('section', null, 'settings-panel');
    panel.setAttribute('aria-label', 'Settings');
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        this._toggleSettings();
      }
    });
    panel.append(element('p', 'Install or update the snapshot-editing personal skill so AI changes are attributed to you and available for review.'));
    panel.append(this._button('Install Skill', () => this._addSkill(), {
      disabled: !this._review || this._busy || this._installingSkill,
      accent: true,
    }));
    if (this._skillRequested) {
      const status = element('p', 'Request sent to chat. Follow its progress there.');
      status.setAttribute('role', 'status');
      panel.append(status);
    }
    if (this._skillError) {
      const error = element('p', this._skillError, 'error');
      error.setAttribute('role', 'alert');
      panel.append(error);
    }
    this.append(panel);
  }

  _render() {
    this.replaceChildren();
    const header = element('header');
    const title = element('div', null, 'title');
    const count = this._snapshots.length;
    const settings = this._button('', () => this._toggleSettings(), { disabled: false, icon: 'Settings' });
    settings.className = 'settings-toggle';
    settings.setAttribute('aria-label', 'Settings');
    settings.setAttribute('aria-expanded', String(!!this._settingsOpen));
    settings.title = 'Settings';
    title.append(settings, element('h1', 'My AI changes'), element('span', `${count} ${count === 1 ? 'snapshot' : 'snapshots'}`, 'badge'));
    header.append(title, this._button('Refresh', () => this._refresh(), { disabled: this._busy || !this._review }));
    this.append(header);
    this._renderSettings();
    const status = element('p', this._message);
    status.setAttribute('role', 'status');
    this.append(status);
    if (this._error) {
      const error = element('p', this._error, 'error');
      error.setAttribute('role', 'alert');
      this.append(error);
    }
    if (!this._busy && !this._error && !count) this.append(element('p', 'No AI change snapshots for your user yet.', 'empty'));
    this._snapshots.forEach((snapshot) => {
      const section = element('section', null, 'snapshot');
      section.dataset.snapshot = snapshot.id;
      section.append(element('h2', snapshot.title), element('p', snapshot.id, 'path'));
      if (!snapshot.pages.length) section.append(element('p', 'No readable HTML pages in this snapshot.', 'help'));
      snapshot.pages.forEach((page) => {
        const article = element('article');
        article.dataset.path = page.path;
        article.append(element('h3', page.webPath));
        const actions = element('div', null, 'actions');
        const review = element('a', 'Open in aem.reviews', 'review-link');
        review.href = page.reviewUrl;
        review.target = '_blank';
        review.rel = 'noopener noreferrer';
        actions.append(this._button('View diff', () => this._compare(page), {
          disabled: this._busy, icon: 'Layers',
        }), review);
        article.append(actions);
        section.append(article);
      });
      this.append(section);
    });
    const footer = element('footer');
    footer.append(element('p', 'Only your AI change snapshots are shown. Diffs compare saved snapshot source with the current saved original, excluding unsaved editor changes. This panel never applies, deletes, previews, or publishes content.', 'help'));
    if (this._site) footer.append(element('p', this._site, 'site'));
    this.append(footer);
  }
}

customElements.define('proposal-review-app', ProposalReviewApp);
