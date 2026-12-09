import { resolveNxOrigin } from '../../blocks/skills/utils/codemirror-loader.js';
import { getUserKey, ProposalReview } from './api.js';
import pageProposalsSkill from './page-proposals.js';

const DA_SDK = import(`${resolveNxOrigin()}/nx/utils/sdk.js`).then((module) => module.default);

// Same glyphs as da-nx's A2UI ActionButton renderer.
const ICONS = {
  Layers: 'm2 7 8-4 8 4-8 4-8-4Zm0 4 8 4 8-4M2 15l8 4 8-4',
  Settings: 'm8 2-.5 2-1.6.9L4 4.3 2 7.7l1.5 1.4v1.8L2 12.3l2 3.4 1.9-.6 1.6.9.5 2h4l.5-2 1.6-.9 1.9.6 2-3.4-1.5-1.4V9.1L18 7.7l-2-3.4-1.9.6-1.6-.9-.5-2H8Zm5 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
};
// S2 "More" glyph (da-nx img/icons/s2-icon-more-20-n.svg), filled rather than stroked.
const MORE = 'M4 8.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const filled = name === 'More';
  Object.entries({
    viewBox: '0 0 20 20',
    width: '18',
    height: '18',
    'aria-hidden': 'true',
    focusable: 'false',
    fill: filled ? 'currentColor' : 'none',
    ...(filled ? {} : {
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  }).forEach(([attribute, value]) => svg.setAttribute(attribute, value));
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', filled ? MORE : ICONS[name]);
  svg.append(path);
  return svg;
}

let menuCount = 0;

export class ProposalReviewApp extends HTMLElement {
  connectedCallback() {
    this._onDocumentPointer ||= (event) => {
      if (this._openMenu && !this._openMenu.wrapper.contains(event.target)) this._closeMenu();
    };
    document.addEventListener('pointerdown', this._onDocumentPointer);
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
    document.removeEventListener('pointerdown', this._onDocumentPointer);
    this._openMenu = null;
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

  _button(label, action, {
    disabled = this._busy, variant = 'nx-action-btn-quiet', icon: name,
  } = {}) {
    const button = element('button', null, variant);
    button.type = 'button';
    button.disabled = disabled;
    if (name) button.append(icon(name));
    if (label) button.append(name ? element('span', label) : label);
    button.addEventListener('click', action);
    return button;
  }

  // Keyboard-operable overflow menu following the WAI-ARIA menu button pattern.
  _menu(label, focusKey, items) {
    menuCount += 1;
    const wrapper = element('div', null, 'nx-menu');
    const trigger = this._button('', () => (
      this._openMenu?.trigger === trigger ? this._closeMenu(true) : this._showMenu(wrapper, 0)
    ), { variant: 'nx-action-btn-icon', icon: 'More' });
    const list = element('ul', null, 'nx-menu-popover');
    list.id = `proposal-review-menu-${menuCount}`;
    list.hidden = true;
    list.setAttribute('role', 'menu');
    list.setAttribute('aria-label', label);
    Object.entries({
      'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': list.id,
    }).forEach(([name, value]) => trigger.setAttribute(name, value));
    trigger.dataset.focus = focusKey;
    trigger.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      this._showMenu(wrapper, event.key === 'ArrowUp' ? -1 : 0);
    });
    items.forEach((item) => {
      if (item.divider) {
        const divider = element('li', null, 'menu-divider');
        divider.setAttribute('role', 'separator');
        list.append(divider);
        return;
      }
      const entry = element('li');
      entry.setAttribute('role', 'none');
      const control = item.href ? element('a', item.label, 'menu-item') : element('button', item.label, 'menu-item');
      if (item.href) {
        Object.assign(control, { href: item.href, target: '_blank', rel: 'noopener noreferrer' });
        control.addEventListener('click', () => this._closeMenu(true));
      } else {
        control.type = 'button';
        control.disabled = this._busy;
        control.addEventListener('click', () => {
          this._closeMenu();
          item.action();
        });
      }
      if (item.negative) control.classList.add('negative');
      control.setAttribute('role', 'menuitem');
      control.tabIndex = -1;
      entry.append(control);
      list.append(entry);
    });
    list.addEventListener('keydown', (event) => this._menuKeydown(event));
    wrapper.addEventListener('focusout', (event) => {
      if (event.relatedTarget && !wrapper.contains(event.relatedTarget)) this._closeMenu();
    });
    wrapper.append(trigger, list);
    return wrapper;
  }

  _showMenu(wrapper, index) {
    if (this._openMenu?.wrapper !== wrapper) this._closeMenu();
    const trigger = wrapper.querySelector('[aria-haspopup]');
    const list = wrapper.querySelector('[role="menu"]');
    if (trigger.disabled) return;
    this._openMenu = { wrapper, trigger, list };
    list.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    trigger.classList.add('is-active');
    list.classList.remove('above');
    const { bottom, height } = list.getBoundingClientRect();
    if (bottom > window.innerHeight && trigger.getBoundingClientRect().top > height) list.classList.add('above');
    const items = [...list.querySelectorAll('[role="menuitem"]:not(:disabled)')];
    items.at(index)?.focus();
  }

  _closeMenu(restoreFocus = false) {
    if (!this._openMenu) return;
    const { trigger, list } = this._openMenu;
    this._openMenu = null;
    list.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.classList.remove('is-active');
    if (restoreFocus) trigger.focus();
  }

  _menuKeydown(event) {
    const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]:not(:disabled)')];
    const index = items.indexOf(document.activeElement);
    const moves = {
      ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: -1,
    };
    if (event.key in moves) {
      event.preventDefault();
      items.at(moves[event.key] % items.length)?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this._closeMenu(true);
    } else if (event.key === 'Tab') {
      this._closeMenu();
    }
  }

  // Re-renders replace the DOM, so focus is tracked by key and retried once a disabled target re-enables.
  _focus(key, exact = false) {
    const target = key && [...this.querySelectorAll('[data-focus]')].find((node) => node.dataset.focus === key);
    const fallback = this.querySelector('header > button');
    const next = target || (exact ? null : fallback);
    if (!next) {
      this._pendingFocus = '';
      return;
    }
    next.focus();
    this._pendingFocus = document.activeElement === next ? '' : key || fallback.dataset.focus;
  }

  async _refresh({ preserveFeedback = false } = {}) {
    if (!this.isConnected || !this._review) return;
    if (this._busy || this._confirmation) {
      this._refreshPending = true;
      return;
    }
    this._refreshPending = false;
    this._busy = true;
    if (!preserveFeedback) {
      this._error = '';
      this._notice = '';
    }
    this._message = 'Loading your AI change snapshots...';
    this._render();
    try {
      this._snapshots = await this._review.list();
      this._message = '';
    } catch (error) {
      this._error = [this._error, error.message].filter(Boolean).join(' ');
      this._message = '';
      this._snapshots = [];
    } finally {
      this._busy = false;
      this._render();
      if (this._refreshPending) this._refresh({ preserveFeedback });
    }
  }

  _requestAction(label, description, run, focusKey) {
    if (this._busy || this._confirmation) return;
    this._confirmation = {
      label, description, run, focusKey,
    };
    this._render();
  }

  _cancelAction() {
    const { focusKey } = this._confirmation || {};
    this._confirmation = null;
    this._render();
    this._focus(focusKey);
    if (this._refreshPending) this._refresh();
  }

  async _runAction() {
    if (this._busy || !this._confirmation) return;
    const { run, focusKey } = this._confirmation;
    this._confirmation = null;
    this._busy = true;
    this._error = '';
    this._notice = '';
    this._message = 'Saving snapshot changes...';
    this._render();
    try {
      this._notice = await run();
    } catch (error) {
      this._error = error.message;
    } finally {
      this._busy = false;
      await this._refresh({ preserveFeedback: true });
      this._focus(focusKey);
    }
  }

  _renderConfirmation() {
    if (!this._confirmation) return;
    const { label, description } = this._confirmation;
    const dialog = element('dialog', null, 'confirmation nx-dialog');
    dialog.setAttribute('aria-labelledby', 'confirmation-title');
    dialog.setAttribute('aria-describedby', 'confirmation-description');
    const heading = element('h2', `${label}?`, 'title');
    heading.id = 'confirmation-title';
    const detail = element('p', description, 'body');
    detail.id = 'confirmation-description';
    const actions = element('div', null, 'actions');
    const cancel = this._button('Cancel', () => this._cancelAction(), { variant: 'nx-form-btn-secondary' });
    actions.append(cancel, this._button(label, () => this._runAction(), { variant: 'nx-form-btn-primary' }));
    dialog.append(heading, detail, actions);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this._cancelAction();
    });
    this.append(dialog);
    dialog.showModal();
    cancel.focus();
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
      variant: 'nx-btn-accent nx-btn-sm',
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
    const active = this.contains(document.activeElement) ? document.activeElement.dataset.focus : '';
    const focusKey = active || this._pendingFocus;
    this._openMenu = null;
    this.replaceChildren();
    this._renderContent();
    if (focusKey && !this._confirmation) this._focus(focusKey, true);
  }

  _renderContent() {
    const header = element('header');
    const title = element('div', null, 'title');
    const count = this._snapshots.length;
    const settings = this._button('', () => this._toggleSettings(), {
      disabled: false, icon: 'Settings', variant: `nx-action-btn-icon settings-toggle${this._settingsOpen ? ' is-active' : ''}`,
    });
    settings.setAttribute('aria-label', 'Settings');
    settings.setAttribute('aria-expanded', String(!!this._settingsOpen));
    settings.dataset.focus = 'settings';
    title.append(settings, element('h1', 'My AI changes'), element('span', `${count} ${count === 1 ? 'snapshot' : 'snapshots'}`, 'badge'));
    const refresh = this._button('Refresh', () => this._refresh(), {
      disabled: this._busy || !this._review, variant: 'nx-action-btn',
    });
    refresh.dataset.focus = 'refresh';
    header.append(title, refresh);
    this.append(header);
    this._renderSettings();
    const status = element('p', this._message, 'message');
    status.setAttribute('role', 'status');
    this.append(status);
    if (this._notice) {
      const notice = element('p', this._notice, 'notice');
      notice.setAttribute('role', 'status');
      this.append(notice);
    }
    if (this._error) {
      const error = element('p', this._error, 'error');
      error.setAttribute('role', 'alert');
      this.append(error);
    }
    if (!this._busy && !this._error && !count) this.append(element('p', 'No AI change snapshots for your user yet.', 'empty'));
    this._snapshots.forEach((snapshot) => {
      const section = element('section', null, 'snapshot');
      section.dataset.snapshot = snapshot.id;
      const pages = snapshot.pages.length;
      const heading = element('div', null, 'snapshot-heading');
      const name = element('h2', snapshot.title);
      name.id = `snapshot-${snapshot.id}`;
      section.setAttribute('aria-labelledby', name.id);
      heading.append(name, element('p', `${snapshot.id} · ${pages} ${pages === 1 ? 'page' : 'pages'}`, 'meta'));
      const acceptKey = `accept:${snapshot.id}`;
      const menuKey = `menu:${snapshot.id}`;
      const accept = this._button('Accept complete snapshot', () => this._requestAction(
        'Accept complete snapshot',
        `Overwrite the saved originals of every captured HTML page in ${snapshot.id}? All pages must be readable. This cannot be undone here. Nothing will be published, and the snapshot will be retained. Unsaved editor changes are not included.`,
        async () => {
          const countAccepted = await this._review.acceptSnapshot(snapshot.id);
          return `Accepted ${countAccepted} pages. Originals saved; nothing published. Snapshot retained.`;
        },
        acceptKey,
      ), { disabled: this._busy || !pages, variant: 'nx-btn-outline nx-btn-sm' });
      accept.dataset.focus = acceptKey;
      const snapshotActions = element('div', null, 'actions');
      snapshotActions.append(accept, this._menu(`More actions for ${snapshot.title}`, menuKey, [{
        label: 'Scrap snapshot',
        negative: true,
        action: () => this._requestAction(
          'Scrap snapshot',
          `Permanently delete ${snapshot.id}, all its captured review content, and its snapshot-specific DA files? Originals will not be changed. This cannot be undone here.`,
          async () => {
            await this._review.scrapSnapshot(snapshot.id);
            return 'Snapshot and its snapshot-specific files deleted. Originals unchanged.';
          },
          menuKey,
        ),
      }]));
      const top = element('div', null, 'snapshot-header');
      top.append(heading, snapshotActions);
      section.append(top);
      if (!pages) section.append(element('p', 'No readable HTML pages in this snapshot.', 'help'));
      snapshot.pages.forEach((page) => {
        const article = element('article');
        article.dataset.path = page.path;
        article.append(element('h3', page.webPath));
        const actions = element('div', null, 'actions');
        const pageKey = `menu:${snapshot.id}:${page.webPath}`;
        const diff = this._button('View diff', () => this._compare(page), { icon: 'Layers', variant: 'nx-action-btn-quiet view-diff' });
        diff.dataset.focus = `diff:${snapshot.id}:${page.webPath}`;
        actions.append(
          diff,
          this._menu(`More actions for ${page.webPath}`, pageKey, [
            { label: 'Open in aem.reviews', href: page.reviewUrl },
            { divider: true },
            {
              label: 'Accept page',
              action: () => this._requestAction(
                'Accept page',
                `Overwrite the saved original of ${page.webPath} with its content from ${snapshot.id}? This cannot be undone here. Nothing will be published, and the snapshot will be retained. Unsaved editor changes are not included.`,
                async () => {
                  await this._review.acceptPage(snapshot.id, page.webPath);
                  return `Accepted ${page.webPath}. Original saved; nothing published. Snapshot retained.`;
                },
                pageKey,
              ),
            },
            {
              label: 'Reset page',
              negative: true,
              action: () => this._requestAction(
                'Reset page',
                `Replace ${page.webPath} in ${snapshot.id} with the current saved original and refresh its review preview? Snapshot edits to this page will be lost. The original will not be changed, and nothing will be published.`,
                async () => {
                  await this._review.resetPage(snapshot.id, page.webPath);
                  return `Reset ${page.webPath} to the current saved original and refreshed its review preview.`;
                },
                pageKey,
              ),
            },
          ]),
        );
        article.append(actions);
        section.append(article);
      });
      this.append(section);
    });
    const footer = element('footer');
    footer.append(element('p', 'Only your AI change snapshots are shown. Diffs and actions use saved DA source, excluding unsaved editor changes. Accept overwrites originals and retains the snapshot. Reset replaces a snapshot page with its current original and refreshes its review preview. Scrap permanently deletes the snapshot and its files. Nothing is published.', 'help'));
    if (this._site) footer.append(element('p', this._site, 'site'));
    this.append(footer);
    this._renderConfirmation();
  }
}

customElements.define('proposal-review-app', ProposalReviewApp);
