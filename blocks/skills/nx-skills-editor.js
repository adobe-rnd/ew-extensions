import { LitElement, html, nothing } from 'da-lit';
import { loadStyle, HashController } from './utils/utils.js';
import { toSafeId } from './utils/sheet-utils.js';
import './shared/tabs/tabs.js';
import './shared/card/card.js';
import './shared/popover/popover.js';
import { showToast, VARIANT_SUCCESS, VARIANT_ERROR, VARIANT_WARNING } from './shared/toast/toast.js';
import {
  fetchDaConfigSheets,
  fetchEwFlags,
  loadSkillsFromAo,
  fetchSkillFileResultFromAo,
  uploadSkillFileToAo,
  updateSkillOnAo,
  removePersonalSkillSource,
  markSkillDeleted,
  setSkillsBackend,
  setSkillsSite,
  AO_SCOPE_SITE,
  loadSiteSkillBody,
  isSkillsBackendCma,
  getSkillsHarness,
  resolveHarness,
  HARNESS_CMA,
  HARNESS_COWORKER,
  HARNESS_LEGACY,
  fetchMcpServersFromBridge,
  getMcpTokenHosts,
  isMcpTokenHost,
  MCP_AUTH_PASSTHROUGH,
  AO_SCOPE_PERSONAL,
  upsertSkillInConfig,
  deleteSkillFromConfig,
  writeSkillMdFile,
  readSkillMdFile,
  deleteSkillMdFile,
  upsertPromptInConfig,
  deletePromptFromConfig,
  loadAgentPresets,
  saveAgentPresetFile,
  deleteAgentPresetFile,
  fetchMcpToolsFromAgent,
  extractToolRefs,
  consumeSuggestionHandoff,
  clearSuggestionSession,
  registerMcpServer,
  setMcpServerEnabled,
  deleteMcpServer,
  fetchMarketplaceCatalog,
  fetchMarketplacePluginSkills,
  mergeMarketplacePluginView,
  loadInstalledPlugins,
  loadMarketplaceSources,
  addMarketplaceSource,
  removeMarketplaceSource,
  canWriteConfig,
  BUILT_IN_MARKETPLACE_SOURCES,
  installPlugin,
  setPluginEnabled,
  uninstallPlugin,
  setToolOverride,
  deleteToolOverride,
  skillRowStatus,
  skillRowEnabled,
  rowHeadersToArray,
  fetchSiteSourceText,
  DA_SKILLS_EDITOR_SUGGESTION_HANDOFF,
  DA_SKILLS_EDITOR_CLEAR_FORM_FROM_CHAT,
  DA_SKILLS_LAB_SUGGESTION_HANDOFF,
  DA_SKILLS_LAB_CLEAR_FORM_FROM_CHAT,
  fetchSkillsPermission,
} from './skills-editor-api.js';
import {
  BUILTIN_AGENTS,
  BUILTIN_MCP_SERVERS,
  BUILTIN_TOOL_IDS,
  FRESH_FORM_STATE,
  HIDDEN_TABS,
  LEGACY_NAV_ITEM_TYPES,
  MCP_SCOPE_SITE,
  NAV_VIEW,
  SITE_MCP_READ_ONLY,
  SITE_SKILL_READ_ONLY,
  STATUS,
  STATUS_TYPE,
  TAB_AGENTS,
  TAB_CONTEXT,
  TAB_MARKETPLACE,
  TAB_MCPS,
  TAB_MEMORY,
  TAB_PROMPTS,
  TAB_SKILLS,
} from './constants.js';
import {
  renderTopNav,
  renderChatDrawer,
  renderListCol,
} from './renderers.js';
import { ensureSkillFrontmatter, parseFrontmatter } from './utils/skill-frontmatter.js';
import {
  createReadOnlyViewer, createEditor, replaceDoc, destroyEditor,
} from './utils/codemirror-loader.js';
import { setupEgovBridge } from './utils/egov-bridge.js';
import {
  resolveEgovApiUrl, resolveEgovMfeEnv, resolveEgovPath, setEgovPath,
} from './utils/egov-embed.js';
import { getToken } from './utils/da-fetch.js';
import {
  onMessage,
  sendMessage,
  consumeSuggestionFromStorage,
  onStorageSuggestion,
} from './utils/skills-channel.js';

const [styles, catalogStyles, editorStyles, toolsStyles] = await Promise.all([
  loadStyle(import.meta.url),
  loadStyle(new URL('./catalog.css', import.meta.url).href),
  loadStyle(new URL('./editor-panel.css', import.meta.url).href),
  loadStyle(new URL('./tools.css', import.meta.url).href),
]);

class NxSkillsEditor extends LitElement {
  static properties = {
    _isLoading: { state: true },
    _refreshingCount: { state: true },
    _catalogTab: { state: true },
    _catalogFilter: { state: true },
    _skills: { state: true },
    _skillStatuses: { state: true },
    _skillScopes: { state: true },
    _skillsHarness: { state: true },
    _siteSkillDaIds: { state: true },
    _skillDescriptions: { state: true },
    _skillDisplayNames: { state: true },
    _skillLineCounts: { state: true },
    _skillIds: { state: true },
    _prompts: { state: true },
    _agents: { state: true },
    _plugins: { state: true },
    _marketplaceCatalog: { state: true },
    _marketplaceCatalogError: { state: true },
    _marketplaceSources: { state: true },
    _marketplaceSourceInput: { state: true },
    _marketplaceSourceBusy: { state: true },
    _viewingPluginName: { state: true },
    _pluginSkills: { state: true },
    _canManageSources: { state: true },
    _pluginBusyRef: { state: true },
    _agentRows: { state: true },
    _mcpRows: { state: true },
    _builtinMcpServers: { state: true },
    // null until known: true = bridge list, false = da-agent presets.
    _mcpCma: { state: true },
    _mcpAuth: { state: true },
    _mcpTokenHosts: { state: true },
    _mcpTools: { state: true },
    _configuredMcpServers: { state: true },
    _configuredMcpServerHeaders: { state: true },
    _formSkillId: { state: true },
    _formSkillBody: { state: true },
    _isFormEdit: { state: true },
    _formPromptTitle: { state: true },
    _formPromptCategory: { state: true },
    _formPromptBody: { state: true },
    _formPromptIcon: { state: true },
    _formPromptOriginalTitle: { state: true },
    _isFormPromptEdit: { state: true },
    _isSaveBusy: { state: true },
    _statusMsg: { state: true },
    _statusType: { state: true },
    _hasSuggestion: { state: true },
    _mcpKey: { state: true },
    _mcpUrl: { state: true },
    _mcpDescription: { state: true },
    _mcpHeaders: { state: true },
    _editingMcpKey: { state: true },
    _viewingSkillId: { state: true },
    _skillMdModalOpen: { state: true },
    _selectedAgentId: { state: true },
    _viewingMcpServerId: { state: true },
    _mcpEnableBusy: { state: true },
    _activeToolRefs: { state: true },
    _toolOverrides: { state: true },
    _memory: { state: true },
    _isEditorOpen: { state: true },
    _isAgentViewTools: { state: true },
    _isFormDirty: { state: true },
    _promptSearch: { state: true },
    _toolsSearch: { state: true },
    _toolsGroupCollapsed: { state: true },
    _showDepTree: { state: true },
    _catalogViewMode: { state: true },
    _agentFilter: { state: true },
    _formPromptTools: { state: true },
    _newAgentId: { state: true },
    _newAgentName: { state: true },
    _isChatOpen: { state: true },
    _gateOrg: { state: true },
    _gateSite: { state: true },
    _canWrite: { state: true },
    _confirmDialog: { state: true },
    _configError: { state: true },
    chatUtilsUrl: { type: String, attribute: 'chat-utils-url' },
    _chatEl: { state: true },
    chatAgentId: { type: String, attribute: 'chat-agent-id' },
  };

  // ─── non-reactive instance fields (simple inits, not LitElement state) ────
  _loadedKey = null;

  _canWriteKey = null;

  _statusTimer = null;

  _dirtyForms = {}; // non-reactive: { [tabId]: snapshot }

  _editorTriggerSelector = null; // CSS selector for the element that opened the drawer

  _chatUtils = null; // da-nx nx2/utils/chat.js module, once imported

  _chatKey = null; // org/site the mounted chat element was created for

  _historyKey = null; // [tab, view] key of the current history entry

  _isHistoryReady = false;

  _isApplyingHistory = false;

  // Marketplace/plugins are bridge-only: true only on the CMA harness (set in _reload()).
  _marketplaceAvailable = false;

  _agentsLoadInFlight = false;

  _pluginsLoadInFlight = false;

  _mcpToolsLoadInFlight = false;

  /** Count of in-flight operations that want the refresh indicator shown. */
  _refreshingCount = 0;

  _resolveConfirm = null;

  // ─── stable event-handler references (class fields so connect/disconnect are symmetric) ────
  _onSuggestionHandler = () => this._applySuggestion();

  _onClearFormHandler = () => this._clearForm();

  _onSkillsChangedHandler = () => this._loadSkills({ silent: true, showRefreshIndicator: true });

  _onPopstateHandler = (e) => this._onPopstate(e);

  constructor() {
    super();
    this._hash = new HashController(this);
    this._isLoading = true;
    this._refreshingCount = 0;
    this._configError = null;
    this._catalogTab = 'skills';
    this._catalogFilter = 'all';
    this._skills = {};
    this._skillStatuses = {};
    this._skillScopes = {};
    this._skillsHarness = HARNESS_LEGACY;
    this._siteSkillDaIds = {};
    this._skillDescriptions = {};
    this._skillDisplayNames = {};
    this._skillLineCounts = {};
    this._skillIds = {};
    this._prompts = [];
    this._agents = [];
    this._plugins = [];
    this._marketplaceCatalog = [];
    this._marketplaceCatalogError = false;
    this._marketplaceSources = [];
    this._marketplaceSourceInput = '';
    this._marketplaceSourceBusy = false;
    this._viewingPluginName = null;
    this._pluginSkills = {};
    this._canManageSources = false;
    this._pluginBusyRef = {};
    this._agentRows = [];
    this._mcpRows = [];
    this._builtinMcpServers = [];
    this._mcpCma = null;
    this._mcpAuth = 'none';
    this._mcpTokenHosts = [];
    this._mcpTools = null;
    this._configuredMcpServers = {};
    this._configuredMcpServerHeaders = {};
    this._clearForm();
    this._gateOrg = '';
    this._gateSite = '';
    this._canWrite = true;
    this._mcpEnableBusy = {};
    this._viewingSkillId = null;
    this._skillMdModalOpen = false;
    this._selectedAgentId = null;
    this._activeToolRefs = null;
    this._toolOverrides = {};
    this._memory = null;
    this._isEditorOpen = false;
    this._isAgentViewTools = false;
    this._isFormDirty = false;
    this._promptSearch = '';
    this._toolsSearch = '';
    this._toolsGroupCollapsed = { DA: false, MCP: false };
    this._showDepTree = false;
    this._catalogViewMode = 'grid';
    this._agentFilter = 'all';
    this._formPromptTools = [];
    this._isChatOpen = false;
  }

  get _org() { return this._hash.value?.org; }

  get _site() { return this._hash.value?.site; }

  /**
   * Promise-based replacement for window.confirm().
   * @param {string} itemType - e.g. "skill", "prompt", "MCP server"
   * @param {string} itemId   - the identifier shown to the user
   * @param {object} [options]
   * @param {'delete'|'install'|'enable'|'disable'} [options.action='delete']
   * @returns {Promise<boolean>}
   */
  _confirm(itemType, itemId, options = {}) {
    const action = options.action || 'delete';
    return new Promise((resolve) => {
      this._resolveConfirm = resolve;
      this._confirmDialog = { itemType, itemId, action };
    });
  }

  _closeConfirm(accepted) {
    this._resolveConfirm?.(accepted);
    this._resolveConfirm = null;
    this._confirmDialog = null;
  }

  /**
   * Copy + button styling for the confirm dialog, keyed by `action`.
   * `delete` keeps the original destructive ("cannot be undone", red confirm
   * button) framing. `install`/`enable`/`disable` are reversible plugin
   * mutations that still touch the user's live sessions (skills/MCP access),
   * so they get a neutral (non-red) confirm button and accurate, non-scary
   * copy instead of reusing the delete framing verbatim.
   */
  _confirmCopy({ itemType, action }) {
    switch (action) {
      case 'install':
        return {
          heading: `Install ${itemType}:`,
          warning: 'This adds its skills and MCP server access to your sessions. You can uninstall it later.',
          confirmLabel: 'Install',
          tone: 'primary',
        };
      case 'enable':
        return {
          heading: `Enable ${itemType}:`,
          warning: 'This makes its skills and MCP server access available in your sessions again.',
          confirmLabel: 'Enable',
          tone: 'primary',
        };
      case 'disable':
        return {
          heading: `Disable ${itemType}:`,
          warning: 'This removes its skills and MCP server access from your sessions until re-enabled.',
          confirmLabel: 'Disable',
          tone: 'default',
        };
      case 'register':
        return {
          heading: `Add ${itemType}:`,
          // eslint-disable-next-line max-len
          warning: 'Anyone can publish a GitHub repo. Any skills or MCP servers this source lists can be installed into users\' sessions for this whole site. Only add sources you trust.',
          confirmLabel: 'Add anyway',
          tone: 'danger',
        };
      default:
        return {
          heading: `You're about to delete ${itemType}:`,
          warning: 'This action cannot be undone',
          confirmLabel: 'Confirm',
          tone: 'danger',
        };
    }
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles, catalogStyles, editorStyles, toolsStyles];
    this._isChatOpen = this.chatUtilsUrl
      ? sessionStorage.getItem('nx-skills-editor-chat-open') === '1'
      : false;
    // The chat mounts after _reload (org/site known), via da-nx loadChat().

    // BroadcastChannel listeners (future da-nx + cross-tab)
    this._unsubBC = [
      onMessage('suggestion-handoff', (payload) => this._onSuggestionFromChannel(payload)),
      onMessage('clear-form', () => this._onClearFormHandler()),
    ];

    // Legacy: window events for same-document compat (testing, fallback)
    window.addEventListener(DA_SKILLS_EDITOR_SUGGESTION_HANDOFF, this._onSuggestionHandler);
    window.addEventListener(DA_SKILLS_LAB_SUGGESTION_HANDOFF, this._onSuggestionHandler);
    window.addEventListener(DA_SKILLS_EDITOR_CLEAR_FORM_FROM_CHAT, this._onClearFormHandler);
    window.addEventListener(DA_SKILLS_LAB_CLEAR_FORM_FROM_CHAT, this._onClearFormHandler);
    window.addEventListener('da-skills-changed', this._onSkillsChangedHandler);

    // Cross-tab: listen for storage events (legacy chat writes to sessionStorage)
    this._unsubStorage = onStorageSuggestion((data) => this._onSuggestionFromChannel(data));

    // Check sessionStorage for a suggestion left before we loaded
    const pending = consumeSuggestionFromStorage();
    if (pending) this._onSuggestionFromChannel(pending);

    window.addEventListener('popstate', this._onPopstateHandler);
    // Restore the active tab synchronously BEFORE the first paint so a reload
    // lands directly on the previous tab instead of flashing Skills first
    // (history.state survives a reload and carries the last tab - see
    // _onTabChange/_onPopstate). The fuller sessionStorage restore
    // (_restoreNavState, which also reopens a detail/item) still runs later in
    // updated(); this just prevents the visible Skills→tab jump.
    const savedTab = history.state?.skillsEditorTab;
    if (savedTab && !HIDDEN_TABS.has(savedTab) && savedTab !== this._catalogTab) this._catalogTab = savedTab;
    history.replaceState({ ...history.state, skillsEditorTab: this._catalogTab }, '');
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    clearTimeout(this._statusTimer);
    this._unsubBC?.forEach((unsub) => unsub());
    this._unsubStorage?.();
    window.removeEventListener(DA_SKILLS_EDITOR_SUGGESTION_HANDOFF, this._onSuggestionHandler);
    window.removeEventListener(DA_SKILLS_LAB_SUGGESTION_HANDOFF, this._onSuggestionHandler);
    window.removeEventListener(DA_SKILLS_EDITOR_CLEAR_FORM_FROM_CHAT, this._onClearFormHandler);
    window.removeEventListener(DA_SKILLS_LAB_CLEAR_FORM_FROM_CHAT, this._onClearFormHandler);
    window.removeEventListener('da-skills-changed', this._onSkillsChangedHandler);
    window.removeEventListener('popstate', this._onPopstateHandler);
    this._disposeCMModal();
    this._disposeMemoryCM();
    this._disposeSkillCM();
    this._disposeEgovBridge();
  }

  async updated(changed) {
    if (!this._org || !this._site) return;
    const key = `${this._org}/${this._site}`;
    if (key !== this._loadedKey) {
      this._loadedKey = key;
      // Before the cached UI is restored, so actions on it can't carry the previous site.
      setSkillsSite(this._org, this._site);
      this._memory = null;
      this._builtinMcpServers = [];
      this._mcpCma = null;
      const restored = this._restoreDataSnapshot();
      if (restored) {
        this._isLoading = false;
        await this._reload({
          silent: true,
          showRefreshIndicator: true,
        });
      } else {
        await this._reload();
      }
      // Restore panel state after data is available (must come after _reload)
      await this._restoreNavState();
      this._historyKey = this._navKey();
      history.replaceState(this._historyState(), '');
      this._isHistoryReady = true;
    }
    if (changed?.has('_catalogTab') && this._catalogTab === 'memory' && this._memory === null) {
      this._loadMemory();
    }
    if (changed?.has('_catalogTab') && this._catalogTab !== 'memory') {
      this._disposeMemoryCM();
    }
    if ((changed?.has('_memory') || changed?.has('_catalogTab')) && this._catalogTab === 'memory' && this._memory) {
      this.updateComplete.then(() => this._mountMemoryCM());
    }
    if (changed?.has('_catalogTab') && this._catalogTab === TAB_CONTEXT && !this._egovBridge) {
      this.updateComplete.then(() => this._mountEgovBridge());
    }
    // The `_egovBridge` check narrows this to a genuine tab exit. No bridge
    // exists on the initial tab assignment, where clearing `?egovPath=` would
    // wipe an incoming deep link before it is read.
    if (changed?.has('_catalogTab') && this._catalogTab !== TAB_CONTEXT && this._egovBridge) {
      this._disposeEgovBridge();
      setEgovPath('/');
    }
    // ── Skill body CM: mount when skill form appears, dispose when it hides ──
    const skillFormVisible = this._isEditorOpen && this._catalogTab === 'skills'
      && !(this._viewingSkillId && !this._isFormEdit);
    if (changed?.has('_catalogTab') && this._catalogTab !== 'skills') {
      this._disposeSkillCM();
    }
    if (changed?.has('_isEditorOpen') && !this._isEditorOpen) {
      this._disposeSkillCM();
    }
    if (skillFormVisible && !this._skillCM
      && (changed?.has('_isEditorOpen') || changed?.has('_catalogTab')
        || changed?.has('_isFormEdit') || changed?.has('_viewingSkillId'))) {
      this.updateComplete.then(() => this._mountSkillCM());
    }
    if (changed?.has('_formSkillBody') && this._skillCM && !this._isSkillCMUpdating) {
      replaceDoc(this._skillCM, this._formSkillBody || '');
    }
    this._isSkillCMUpdating = false;

    if (changed?.has('_catalogTab') && this._catalogTab === 'agents') {
      this._ensureAgentsLoaded();
    }
    if (changed?.has('_catalogTab') && this._catalogTab === 'marketplace' && this._marketplaceAvailable) {
      this._ensurePluginsLoaded();
    }
    if (changed?.has('_catalogTab') && this._catalogTab === 'mcps') {
      this._ensureMcpToolsLoaded();
    }
    // Move focus into the detail view on open; restore it to the trigger on close.
    if (changed?.has('_isEditorOpen')) {
      if (this._isEditorOpen) {
        this.updateComplete.then(() => {
          const firstFocusable = this.shadowRoot.querySelector(
            '.detail-view input:not([disabled]), .detail-view textarea:not([disabled]), .detail-view .cm-content, .detail-view button:not([disabled])',
          );
          firstFocusable?.focus();
        });
      } else if (this._editorTriggerSelector) {
        this.updateComplete.then(() => {
          const trigger = this.shadowRoot.querySelector(this._editorTriggerSelector);
          trigger?.focus();
          this._editorTriggerSelector = null;
        });
      }
    }
    if (this._isHistoryReady && !this._isApplyingHistory) this._syncHistory();
    // Persist navigation state when structural nav properties change.
    // We skip this during the initial load cycle (before _loadedKey is set) to
    // avoid overwriting a saved state with the blank initial state.
    if (changed && this._loadedKey) {
      const itemChanged = (changed.has('_formSkillId') && this._isFormEdit)
        || (changed.has('_formPromptTitle') && this._isFormPromptEdit)
        || changed.has('_editingMcpKey')
        || changed.has('_viewingMcpServerId');
      if (changed.has('_isEditorOpen') || changed.has('_catalogTab') || itemChanged) {
        this._saveNavState();
      }
    }
  }

  // ─── nav state persistence ────────────────────────────────────────────────

  _navStorageKey() {
    return `da-skills-editor-nav:${this._org}/${this._site}`;
  }

  _dataSnapshotStorageKey() {
    return `da-skills-editor-data:${this._org}/${this._site}`;
  }

  _saveDataSnapshot() {
    if (!this._org || !this._site) return;
    const snapshot = {
      skills: this._skills,
      skillStatuses: this._skillStatuses,
      skillScopes: this._skillScopes,
      skillDescriptions: this._skillDescriptions,
      skillDisplayNames: this._skillDisplayNames,
      skillLineCounts: this._skillLineCounts,
      skillIds: this._skillIds,
      siteSkillDaIds: this._siteSkillDaIds,
      prompts: this._prompts,
      agentRows: this._agentRows,
      mcpRows: this._mcpRows,
      builtinMcpServers: this._builtinMcpServers,
      mcpCma: this._mcpCma,
      configuredMcpServers: this._configuredMcpServers,
      configuredMcpServerHeaders: this._configuredMcpServerHeaders,
      toolOverrides: this._toolOverrides,
      agents: this._agents,
      plugins: this._plugins,
      marketplaceCatalog: this._marketplaceCatalog,
      marketplaceSources: this._marketplaceSources,
    };
    try {
      sessionStorage.setItem(this._dataSnapshotStorageKey(), JSON.stringify(snapshot));
    } catch { /* best effort */ }
  }

  _restoreDataSnapshot() {
    if (!this._org || !this._site) return false;
    try {
      const raw = sessionStorage.getItem(this._dataSnapshotStorageKey());
      if (!raw) return false;
      const snap = JSON.parse(raw);
      if (!snap || typeof snap !== 'object') return false;
      this._skills = snap.skills || {};
      this._skillStatuses = snap.skillStatuses || {};
      this._skillScopes = snap.skillScopes || {};
      this._skillDescriptions = snap.skillDescriptions || {};
      this._skillDisplayNames = snap.skillDisplayNames || {};
      this._skillLineCounts = snap.skillLineCounts || {};
      this._skillIds = snap.skillIds || {};
      this._siteSkillDaIds = snap.siteSkillDaIds || {};
      this._prompts = Array.isArray(snap.prompts) ? snap.prompts : [];
      this._agentRows = Array.isArray(snap.agentRows) ? snap.agentRows : [];
      this._mcpRows = Array.isArray(snap.mcpRows) ? snap.mcpRows : [];
      this._builtinMcpServers = Array.isArray(snap.builtinMcpServers) ? snap.builtinMcpServers : [];
      this._mcpCma = typeof snap.mcpCma === 'boolean' ? snap.mcpCma : null;
      // The cached UI is live until _reload finishes: route its actions to this site's backend.
      // Cache stores only CMA vs not; _reload() resolves the real harness before any AO call.
      if (this._mcpCma !== null) {
        setSkillsBackend({ harness: this._mcpCma ? HARNESS_CMA : HARNESS_COWORKER });
      }
      this._configuredMcpServers = snap.configuredMcpServers || {};
      this._configuredMcpServerHeaders = snap.configuredMcpServerHeaders || {};
      this._toolOverrides = snap.toolOverrides || {};
      this._agents = Array.isArray(snap.agents) ? snap.agents : [];
      this._plugins = Array.isArray(snap.plugins) ? snap.plugins : [];
      this._marketplaceCatalog = Array.isArray(snap.marketplaceCatalog) ? snap.marketplaceCatalog : [];
      this._marketplaceSources = Array.isArray(snap.marketplaceSources) ? snap.marketplaceSources : [];
      return true;
    } catch {
      return false;
    }
  }

  _saveNavState() {
    if (!this._org || !this._site) return;
    const tab = this._catalogTab;
    const payload = { tab, editorOpen: this._isEditorOpen };

    if (this._isEditorOpen) {
      if ((tab === TAB_SKILLS || tab === TAB_AGENTS) && this._viewingSkillId && !this._isFormEdit) {
        payload.itemType = NAV_VIEW.SKILL_VIEW;
        payload.itemId = this._viewingSkillId;
      } else if ((tab === TAB_SKILLS || tab === TAB_AGENTS) && this._isFormEdit && this._formSkillId) {
        payload.itemType = NAV_VIEW.SKILL_EDIT;
        payload.itemId = this._formSkillId;
      } else if (tab === TAB_PROMPTS && this._isFormPromptEdit && this._formPromptTitle) {
        payload.itemType = NAV_VIEW.PROMPT;
        payload.itemId = this._formPromptTitle;
      } else if (tab === TAB_MCPS && this._editingMcpKey) {
        payload.itemType = NAV_VIEW.MCP_EDIT;
        payload.itemId = this._editingMcpKey;
      } else if (tab === TAB_MCPS && this._viewingMcpServerId) {
        payload.itemType = NAV_VIEW.MCP_VIEW;
        payload.itemId = this._viewingMcpServerId;
      }
    }

    try {
      sessionStorage.setItem(this._navStorageKey(), JSON.stringify(payload));
    } catch { /* quota / private browsing */ }
  }

  async _restoreNavState() {
    if (!this._org || !this._site) return;
    let payload;
    try {
      const raw = sessionStorage.getItem(this._navStorageKey());
      if (!raw) return;
      payload = JSON.parse(raw);
    } catch { return; }

    const { tab, editorOpen, itemType, itemId } = payload;

    if (tab && !HIDDEN_TABS.has(tab)) this._catalogTab = tab;

    if (!editorOpen) return;

    if (tab === TAB_MEMORY) {
      this._isEditorOpen = true;
      return;
    }

    // Reopen only an item that still exists; a blank "new" form or an item
    // that was added/removed since lands on the list instead.
    if (!itemId) return;

    await this._applyNavView(LEGACY_NAV_ITEM_TYPES[itemType] ?? itemType, itemId);
  }

  // ─── data loading ─────────────────────────────────────────────────────────

  async _reload(options = {}) {
    if (!this._org || !this._site) return;
    setSkillsSite(this._org, this._site);
    const {
      silent = false,
      showRefreshIndicator = false,
    } = options;
    if (!silent) this._isLoading = true;
    if (showRefreshIndicator) this._refreshingCount += 1;

    try {
      const configResult = await fetchDaConfigSheets(this._org, this._site);
      // Flags live in the `flags` sheet, keyed `ew.*`, read merged across
      // ORG + SITE config (site overrides org), same as da-nx's getEWFlags -
      // a flag set only at the org level would otherwise be missed here
      // while the chat still sees it.
      const ewFlags = await fetchEwFlags(this._org, this._site, configResult);
      const harness = await resolveHarness(ewFlags);
      setSkillsBackend({ harness });
      this._skillsHarness = harness;
      const cma = harness === HARNESS_CMA;
      this._marketplaceAvailable = cma;

      const permKey = `${this._org}/${this._site}`;
      const [skillsResult, hasWritePermission] = await Promise.all([
        loadSkillsFromAo(this._org, this._site, configResult),
        this._canWriteKey === permKey
          ? Promise.resolve(this._canWrite)
          : fetchSkillsPermission(this._org, this._site),
      ]);

      if (this._canWriteKey !== permKey) {
        this._canWriteKey = permKey;
        this._canWrite = hasWritePermission;
      }

      this._configError = configResult.ok ? null : {
        status: configResult.status,
        message: configResult.status === 401 || configResult.status === 403
          ? "You don't have access to this organization or site."
          : 'Could not load configuration for this organization or site.',
      };

      // On failure, keep whatever was previously loaded instead of collapsing it to empty.
      if (configResult.ok) {
        this._skills = skillsResult.map;
        this._skillStatuses = skillsResult.statuses;
        this._skillScopes = skillsResult.scopes || {};
        this._skillDescriptions = skillsResult.descriptions || {};
        this._skillDisplayNames = skillsResult.displayNames || {};
        this._skillLineCounts = skillsResult.lineCounts || {};
        this._skillIds = skillsResult.skillIds || {};
        this._siteSkillDaIds = skillsResult.siteSkillDaIds || {};
        this._prompts = configResult.json?.prompts?.data || [];
        this._agentRows = configResult.agentRows || [];
        this._mcpRows = configResult.mcpRows || [];
        this._configuredMcpServers = configResult.configuredMcpServers || {};
        this._configuredMcpServerHeaders = configResult.configuredMcpServerHeaders || {};
        this._toolOverrides = configResult.toolOverrides || {};
        // CMA: the agent's servers from the bridge (a failed fetch keeps the
        // last known list); otherwise the da-agent presets. Set together so
        // the presets never flash on a CMA site.
        const bridgeMcp = cma ? await fetchMcpServersFromBridge() : null;
        this._builtinMcpServers = cma ? (bridgeMcp || this._builtinMcpServers) : [];
        if (bridgeMcp) this._mcpTokenHosts = getMcpTokenHosts();
        this._mcpCma = cma;
        this._saveDataSnapshot();

        this._applySuggestion();
      }
    } finally {
      if (!silent) this._isLoading = false;
      if (showRefreshIndicator) this._refreshingCount = Math.max(0, this._refreshingCount - 1);
      // Mount a restored-open chat even if the config load above threw;
      // da-nx's loadChat() picks the element and harness. Idempotent.
      if (this._isChatOpen) this._ensureChatLoaded();
    }
  }

  async _ensureAgentsLoaded() {
    if (this._agentsLoadInFlight || this._agents.length) return;
    const loadKey = this._loadedKey;
    this._agentsLoadInFlight = true;
    this._refreshingCount += 1;
    try {
      const presets = await loadAgentPresets(this._org, this._site);
      if (`${this._org}/${this._site}` === loadKey) {
        this._agents = presets;
        this._saveDataSnapshot();
      }
    } catch {
      // non-fatal: agent presets unavailable
    } finally {
      this._agentsLoadInFlight = false;
      this._refreshingCount = Math.max(0, this._refreshingCount - 1);
    }
  }

  /**
   * Loads the Marketplace tab's three lists in parallel-ish: the site's
   * registered marketplace sources (built-in + custom, from the `.da`
   * config), the caller's personally-installed plugins (bridge-backed, per-
   * site like everything else here even though the data itself is personal/
   * global to the user - same org/site change-guard as _ensureAgentsLoaded
   * so a slow load from a since-abandoned org/site never clobbers a newer
   * one), and the catalog fetched from those sources.
   */
  async _ensurePluginsLoaded() {
    if (this._pluginsLoadInFlight || this._plugins.length || this._marketplaceCatalog.length) return;
    const loadKey = this._loadedKey;
    this._pluginsLoadInFlight = true;
    this._refreshingCount += 1;
    try {
      const [sources, canManage] = await Promise.all([
        loadMarketplaceSources(this._org, this._site),
        canWriteConfig(this._org, this._site),
      ]);
      const [installed, catalog] = await Promise.all([
        loadInstalledPlugins(),
        fetchMarketplaceCatalog([...BUILT_IN_MARKETPLACE_SOURCES, ...sources]),
      ]);
      if (`${this._org}/${this._site}` === loadKey) {
        this._marketplaceSources = sources;
        this._canManageSources = canManage;
        this._plugins = installed;
        this._marketplaceCatalog = catalog.entries;
        this._marketplaceCatalogError = catalog.hadError;
        this._saveDataSnapshot();
      }
    } catch {
      if (`${this._org}/${this._site}` === loadKey) this._marketplaceCatalogError = true;
    } finally {
      this._pluginsLoadInFlight = false;
      this._refreshingCount = Math.max(0, this._refreshingCount - 1);
    }
  }

  async _ensureMcpToolsLoaded() {
    if (
      this._mcpToolsLoadInFlight
      || this._mcpTools
      || !Object.keys(this._configuredMcpServers).length
    ) return;
    const loadKey = this._loadedKey;
    this._mcpToolsLoadInFlight = true;
    this._refreshingCount += 1;
    try {
      const tools = await fetchMcpToolsFromAgent(
        this._configuredMcpServers,
        this._configuredMcpServerHeaders,
      );
      if (`${this._org}/${this._site}` === loadKey) this._mcpTools = tools;
    } catch {
      // non-fatal: MCP tool listing unavailable
    } finally {
      this._mcpToolsLoadInFlight = false;
      this._refreshingCount = Math.max(0, this._refreshingCount - 1);
    }
  }

  _applySuggestion() {
    const suggestion = consumeSuggestionHandoff();
    if (suggestion) this._onSuggestionFromChannel(suggestion);
  }

  _onSuggestionFromChannel(suggestion) {
    if (!suggestion) return;
    this._formSkillId = suggestion.id || '';
    this._formSkillBody = suggestion.body || '';
    this._isFormEdit = false;
    this._hasSuggestion = true;
    this._catalogTab = 'skills';
    this._isEditorOpen = true;
  }

  // ─── form helpers ─────────────────────────────────────────────────────────

  _clearForm() {
    Object.entries(FRESH_FORM_STATE).forEach(([key, val]) => {
      const prop = `_${key}`;
      this[prop] = Array.isArray(val)
        ? val.map((v) => (v && typeof v === 'object' ? { ...v } : v))
        : val;
    });
    this._isSaveBusy = false;
    this._statusMsg = '';
    this._statusType = '';
    this._hasSuggestion = false;
    this._viewingSkillId = null;
    this._skillMdModalOpen = false;
    this._selectedAgentId = null;
    this._viewingPluginName = null;
  }

  _dismissForm() {
    this._clearDirty();
    this._clearForm();
    this._isEditorOpen = false;
    sendMessage('form-dismiss');
  }

  _closeEditor() {
    if (this._isFormEdit && this._viewingSkillId) {
      this._isFormEdit = false;
      this._isFormDirty = false;
      return;
    }
    this._viewingPluginName = null;
    this._isEditorOpen = false;
    if (!this._isFormDirty) this._clearForm();
  }

  // Mount the chat exactly like da-live canvas/browse: da-nx's loadChat()
  // returns nx-chat or nx-chat-ao with the resolved harness (legacy /
  // coworker / cma, ?nx-chat-ao override). Re-created when org/site changes.
  async _ensureChatLoaded() {
    const url = this.chatUtilsUrl;
    const key = this._org && this._site ? `${this._org}/${this._site}` : null;
    if (!url || !key || this._chatKey === key) return;
    this._chatKey = key;
    try {
      this._chatUtils ??= await import(url);
      const chat = await this._chatUtils.loadChat({ context: { org: this._org, site: this._site } });
      if (this._chatKey !== key) return;
      // null: chat is switched off for this site (ew.disableChat).
      if (!chat) {
        this._chatEl = null;
        return;
      }
      if (this.chatAgentId) chat.setAttribute('agent-id', this.chatAgentId);
      this._chatEl = chat;
    } catch {
      this._chatKey = null;
      this._setStatus('Chat is not available', STATUS_TYPE.ERR);
    }
  }

  async _toggleChat() {
    this._isChatOpen = !this._isChatOpen;
    sessionStorage.setItem('nx-skills-editor-chat-open', this._isChatOpen ? '1' : '0');
    if (this._isChatOpen) await this._ensureChatLoaded();
  }

  _setStatus(msg, type = STATUS_TYPE.OK) {
    clearTimeout(this._statusTimer);
    this._statusMsg = msg;
    this._statusType = type;
    if (msg) {
      let variant = VARIANT_SUCCESS;
      if (type === STATUS_TYPE.ERR) variant = VARIANT_ERROR;
      else if (type === STATUS_TYPE.WARN) variant = VARIANT_WARNING;
      showToast({ text: msg, variant });
    }
    if (type === 'ok') {
      this._statusTimer = setTimeout(() => { this._statusMsg = ''; }, 3000);
    }
  }

  // ─── dirty form tracking ─────────────────────────────────────────────────

  /** Snapshot current in-flight form fields, keyed by the active tab. */
  _captureForm() {
    const snap = { tab: this._catalogTab };
    Object.keys(FRESH_FORM_STATE).forEach((key) => {
      const val = this[`_${key}`];
      snap[key] = Array.isArray(val)
        ? val.map((v) => (v && typeof v === 'object' ? { ...v } : v))
        : val;
    });
    return snap;
  }

  /** Restore form fields from a previously captured snapshot. */
  _restoreForm(snapshot) {
    if (!snapshot) return;
    Object.keys(FRESH_FORM_STATE).forEach((key) => {
      if (key in snapshot) {
        const val = snapshot[key];
        this[`_${key}`] = Array.isArray(val)
          ? val.map((v) => (v && typeof v === 'object' ? { ...v } : v))
          : val;
      }
    });
    this._isEditorOpen = true;
  }

  /** Called on every form keystroke — marks the form as edited and keeps snapshot current. */
  _markDirty() {
    this._isFormDirty = true;
    this._dirtyForms[this._catalogTab] = this._captureForm();
  }

  /** Called after a successful save or explicit discard — removes stored draft. */
  _clearDirty() {
    this._isFormDirty = false;
    delete this._dirtyForms[this._catalogTab];
  }

  // ─── tab navigation with state preservation ──────────────────────────────

  _onTabChange(newTab) {
    if (newTab === this._catalogTab) return;

    // If the form wasn't touched, don't preserve it (clean switch).
    // If it was dirty, the snapshot is already up-to-date in _dirtyForms.
    if (!this._isFormDirty) delete this._dirtyForms[this._catalogTab];

    this._isFormDirty = false;
    this._statusMsg = '';
    this._catalogTab = newTab;
    this._promptSearch = '';
    this._catalogFilter = 'all'; // filter is tab-local; reset on every switch

    const saved = this._dirtyForms[newTab];
    if (saved) {
      this._restoreForm(saved);
      this._isFormDirty = true;
    } else {
      this._clearForm();
      this._isEditorOpen = newTab === 'memory' || newTab === TAB_CONTEXT;
    }
  }

  // ─── browser history ──────────────────────────────────────────────────────
  // One entry per tab/detail the user opens; Back/Forward replay them.

  _navView() {
    if (!this._isEditorOpen) return null;
    const tab = this._catalogTab;
    if (tab === TAB_SKILLS) {
      if (this._viewingSkillId && !this._isFormEdit) return { type: NAV_VIEW.SKILL_VIEW, id: this._viewingSkillId };
      if (this._isFormEdit && this._formSkillId) return { type: NAV_VIEW.SKILL_EDIT, id: this._formSkillId };
      return { type: NAV_VIEW.NEW };
    }
    if (tab === TAB_AGENTS) {
      if (this._isAgentViewTools && this._selectedAgentId) {
        return { type: NAV_VIEW.AGENT_VIEW, id: this._selectedAgentId };
      }
      return { type: NAV_VIEW.NEW };
    }
    if (tab === TAB_PROMPTS) {
      return this._isFormPromptEdit
        ? { type: NAV_VIEW.PROMPT, id: this._formPromptOriginalTitle }
        : { type: NAV_VIEW.NEW };
    }
    if (tab === TAB_MCPS) {
      if (this._editingMcpKey) return { type: NAV_VIEW.MCP_EDIT, id: this._editingMcpKey };
      if (this._viewingMcpServerId) return { type: NAV_VIEW.MCP_VIEW, id: this._viewingMcpServerId };
      return { type: NAV_VIEW.NEW };
    }
    if (tab === TAB_MARKETPLACE && this._viewingPluginName) {
      return { type: NAV_VIEW.PLUGIN_VIEW, id: this._viewingPluginName };
    }
    return null;
  }

  _navKey() {
    return JSON.stringify([this._catalogTab, this._navView()]);
  }

  _historyState(prev) {
    return {
      ...history.state,
      skillsEditorTab: this._catalogTab,
      skillsEditorView: this._navView(),
      skillsEditorPrev: prev ?? null,
    };
  }

  _syncHistory() {
    const key = this._navKey();
    if (key === this._historyKey) return;
    // In-app "back" to the entry we came from: step history back instead of
    // stacking a duplicate (popstate then re-applies the same state).
    if (!this._navView() && history.state?.skillsEditorPrev === key) {
      this._historyKey = key;
      history.back();
      return;
    }
    history.pushState(this._historyState(this._historyKey), '');
    this._historyKey = key;
  }

  // Reopens a detail view for reload and Back/Forward; a missing item stays on the list.
  async _applyNavView(type, id) {
    switch (type) {
      case NAV_VIEW.SKILL_VIEW:
        if (id in this._skills) this._onViewSkill(id);
        break;
      case NAV_VIEW.SKILL_EDIT:
        if (id in this._skills) await this._onEditSkill(id);
        break;
      case NAV_VIEW.AGENT_VIEW: {
        const agent = [...BUILTIN_AGENTS, ...(this._agents || [])].find((a) => a.id === id);
        if (agent) this._onSelectAgent(agent);
        break;
      }
      case NAV_VIEW.PROMPT: {
        const row = (this._prompts || []).find((p) => p.title === id);
        if (row) this._openEditor(row);
        break;
      }
      case NAV_VIEW.MCP_EDIT: {
        const row = (this._mcpRows || []).find((r) => r.key === id);
        if (row) this._onEditMcp(row);
        break;
      }
      case NAV_VIEW.MCP_VIEW:
        if (this._isKnownMcpServerId(id)) this._onViewMcpTools(id);
        break;
      case NAV_VIEW.PLUGIN_VIEW:
        this._onViewPlugin(id);
        break;
      default:
        break;
    }
  }

  _isKnownMcpServerId(id) {
    return (this._builtinMcpServers || []).some((s) => s.id === id) || BUILTIN_MCP_SERVERS.some((s) => s.id === id);
  }

  async _applyHistoryView(view) {
    if (view?.type === NAV_VIEW.NEW) {
      // Only an unsaved draft is worth replaying; a blank form lands on the list.
      const saved = this._dirtyForms[this._catalogTab];
      if (saved) {
        this._restoreForm(saved);
        this._isFormDirty = true;
        this._isEditorOpen = true;
      }
      return;
    }
    await this._applyNavView(view?.type, view?.id);
  }

  async _onPopstate(e) {
    const { skillsEditorTab, skillsEditorView } = e.state || {};
    if (!skillsEditorTab || HIDDEN_TABS.has(skillsEditorTab)) return;
    if (JSON.stringify([skillsEditorTab, skillsEditorView ?? null]) === this._navKey()) {
      this._historyKey = this._navKey();
      return;
    }
    this._isApplyingHistory = true;
    try {
      // Snapshot current dirty edits before leaving
      if (this._isFormDirty) this._dirtyForms[this._catalogTab] = this._captureForm();

      this._isFormDirty = false;
      this._statusMsg = '';
      if (skillsEditorTab !== this._catalogTab) {
        this._promptSearch = '';
        this._catalogFilter = 'all'; // filter is tab-local; reset on back/forward
      }
      this._catalogTab = skillsEditorTab;
      this._clearForm();
      this._clearMcpForm();
      this._isAgentViewTools = false;
      this._isEditorOpen = skillsEditorTab === TAB_CONTEXT;
      await this._applyHistoryView(skillsEditorView);
    } finally {
      this._historyKey = this._navKey();
      await this.updateComplete;
      this._isApplyingHistory = false;
    }
  }

  /** Derive a stable CSS selector for the active trigger element. */
  _captureTriggerSelector() {
    const el = this.shadowRoot.activeElement;
    if (!el) return null;
    if (el.dataset?.skillId) return `[data-skill-id="${el.dataset.skillId}"]`;
    if (el.dataset?.mcpKey) return `[data-mcp-key="${el.dataset.mcpKey}"]`;
    if (el.dataset?.promptTitle) return `[data-prompt-title="${el.dataset.promptTitle}"]`;
    if (el.getAttribute('aria-label')) return `[aria-label="${el.getAttribute('aria-label')}"]`;
    if (el.classList?.contains('new-btn')) return '.new-btn';
    return null;
  }

  // ─── editor open helpers ──────────────────────────────────────────────────

  _openEditor(row) {
    this._editorTriggerSelector = this._captureTriggerSelector();
    // If this exact prompt already has dirty edits in memory, restore them.
    const saved = this._dirtyForms.prompts;
    if (saved?.formPromptTitle === (row.title || '')) {
      this._restoreForm(saved);
      this._isFormDirty = true;
      return;
    }

    this._formPromptTitle = row.title || '';
    this._formPromptBody = row.prompt || '';
    this._formPromptCategory = row.category || '';
    this._formPromptIcon = row.icon || '';
    this._formPromptOriginalTitle = row.title || '';
    this._formPromptTools = extractToolRefs(row.prompt || '');
    this._isFormPromptEdit = true;
    this._statusMsg = '';
    this._isEditorOpen = true;
    this._isFormDirty = false;
    delete this._dirtyForms.prompts;
    this._catalogTab = 'prompts';
  }

  _openNewEditor() {
    this._editorTriggerSelector = this._captureTriggerSelector();
    this._clearForm();
    this._catalogTab = 'prompts';
    this._isEditorOpen = true;
  }

  _onPickSkillFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.md,text/markdown';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) this._onSkillFileSelected(file);
    }, { once: true });
    input.click();
  }

  async _onSkillFileSelected(file) {
    if (getSkillsHarness() === HARNESS_LEGACY) {
      await this._createDaSkillFromFile(file);
      return;
    }
    this._isSaveBusy = true;
    const result = await uploadSkillFileToAo(file);
    this._isSaveBusy = false;

    if (!result.ok) {
      this._setStatus(result.error || 'Failed to upload skill', STATUS_TYPE.ERR);
      return;
    }
    this._viewingSkillId = null;
    this._isEditorOpen = false;
    await this._reload();
    this._setStatus('Skill uploaded');
  }

  // Legacy da-agent: an uploaded SKILL.md goes through the DA create path
  // (same as the sheet/config skills manager), not AO personal skills.
  async _createDaSkillFromFile(file) {
    let body = '';
    try { body = await file.text(); } catch { /* handled below */ }
    const name = String(parseFrontmatter(body)?.fields?.name || '').trim()
      || String(file?.name || '').replace(/\.md$/i, '');
    this._clearForm();
    this._isFormEdit = false;
    this._formSkillId = name;
    this._formSkillBody = body;
    this._catalogTab = 'skills';
    await this._onSaveSkill();
  }

  _openNewMcpEditor() {
    this._editorTriggerSelector = this._captureTriggerSelector();
    this._clearMcpForm();
    this._editingMcpKey = null;
    this._catalogTab = 'mcps';
    this._isEditorOpen = true;
  }

  _customAgentMcpServers(agent) {
    if (Array.isArray(agent?.mcpServers)) return agent.mcpServers;
    if (Array.isArray(agent?.preset?.mcpServers)) return agent.preset.mcpServers;
    return [];
  }

  _agentToolIds(agent, isBuiltin = false) {
    const ids = new Set(BUILTIN_TOOL_IDS);
    const mcpServers = isBuiltin ? (agent?.mcpServers || []) : this._customAgentMcpServers(agent);
    const servers = this._mcpTools?.servers || [];
    servers.forEach((server) => {
      if (!mcpServers.includes(server.id) || !server.tools) return;
      server.tools.forEach((tool) => ids.add(`mcp__${server.id}__${tool.name}`));
    });
    return [...ids];
  }

  // ─── skill CRUD ───────────────────────────────────────────────────────────

  async _onSaveSkill(status = STATUS.APPROVED) {
    const rawId = this._formSkillId.trim();
    if (!rawId) {
      this._setStatus('Skill ID is required', STATUS_TYPE.ERR);
      return;
    }
    const id = this._isFormEdit ? rawId : toSafeId(rawId);
    if (!id) {
      this._setStatus('Skill ID must contain at least one alphanumeric character', STATUS_TYPE.ERR);
      return;
    }
    if (!this._isFormEdit && id !== rawId) {
      this._formSkillId = id;
    }
    let body = this._formSkillBody;
    if (!body.trim()) {
      this._setStatus('Skill body is required', STATUS_TYPE.ERR);
      return;
    }

    // Duplicate ID guard — only applies when creating a new skill, not editing.
    if (!this._isFormEdit && this._skills && id in this._skills) {
      this._setStatus(`A skill with ID "${id}" already exists. Edit it from the list.`, STATUS_TYPE.ERR);
      return;
    }

    // Frontmatter — inject if missing, then validate against Anthropic's requirements.
    const { markdown: withFm, injected, warnings } = ensureSkillFrontmatter(body, id, status);
    body = withFm;
    if (injected) {
      this._formSkillBody = body;
      this._setStatus(
        'Frontmatter added — fill in description to help the agent discover this skill.',
        STATUS_TYPE.WARN,
      );
    } else if (warnings.length) {
      this._setStatus(warnings[0], STATUS_TYPE.WARN);
    }

    this._isSaveBusy = true;
    this._statusMsg = '';

    // CMA: an edit is a new Managed Agents version, a create is an upload
    // (e.g. a chat suggestion), never the .da config sheet.
    if (isSkillsBackendCma()) {
      const result = this._isFormEdit
        ? await updateSkillOnAo(this._skillIds[id], body, this._skillDisplayNames?.[id] || id)
        : await uploadSkillFileToAo(new File([body], 'SKILL.md', { type: 'text/markdown' }));
      if (!result.ok) {
        this._setStatus(result.error || 'Failed to save skill', STATUS_TYPE.ERR);
        this._isSaveBusy = false;
        return;
      }
      this._setStatus('Saved');
      this._clearDirty();
      this._isSaveBusy = false;
      this._hasSuggestion = false;
      clearSuggestionSession();
      this._viewingSkillId = null;
      this._clearForm();
      this._isEditorOpen = false;
      await this._reload();
      return;
    }

    // Edits: keep the previous body so a refused sheet write can't leave them split.
    const previous = this._isFormEdit ? (await readSkillMdFile(this._org, this._site, id)).text : '';

    // Write the .md file first — if it fails we don't touch the config sheet.
    const fileResult = await writeSkillMdFile(this._org, this._site, id, body);
    if (!fileResult.ok) {
      this._setStatus('Failed to write skill file', STATUS_TYPE.ERR);
      this._isSaveBusy = false;
      return;
    }

    const configResult = await upsertSkillInConfig(this._org, this._site, id, body, { status });
    if (!configResult.ok) {
      // Rollback so the file and the sheet don't disagree.
      if (previous) {
        writeSkillMdFile(this._org, this._site, id, previous).catch(() => {});
      } else {
        deleteSkillMdFile(this._org, this._site, id).catch(() => {});
      }
      this._setStatus(configResult.error || 'Failed to save skill config', STATUS_TYPE.ERR);
      this._isSaveBusy = false;
      return;
    }

    this._setStatus(status === STATUS.DRAFT ? 'Saved as draft' : 'Saved');
    this._clearDirty();
    this._isSaveBusy = false;
    this._hasSuggestion = false;
    clearSuggestionSession();

    this._viewingSkillId = null;
    this._clearForm();
    this._isEditorOpen = false;
    await this._reload();
  }

  _isSiteSkill(id) {
    return this._skillScopes[id] === AO_SCOPE_SITE;
  }

  async _onDeleteSkill() {
    const id = this._formSkillId.trim();
    if (!id) return;
    if (this._isSiteSkill(id)) {
      this._setStatus(SITE_SKILL_READ_ONLY, STATUS_TYPE.WARN);
      return;
    }
    if (!await this._confirm('skill', id)) return;
    this._isSaveBusy = true;

    // CMA: Managed Agents via the bridge. Coworker personal skills: AO
    // overrides. Everything else (legacy da-agent, sheet-backed): DA.
    if (this._isRemoteSkill(id)) {
      const result = await removePersonalSkillSource(id, this._skillIds[id]);
      this._isSaveBusy = false;
      if (!result.ok) {
        this._setStatus(result.error || 'Failed to delete skill', STATUS_TYPE.ERR);
        return;
      }
      // Guard against the bridge's eventual consistency resurrecting the skill
      // on the immediate reload: hide it locally until the catalog catches up.
      markSkillDeleted(id);
      this._viewingSkillId = null;
      this._clearForm();
      this._isEditorOpen = false;
      await this._reload();
      this._setStatus('Skill deleted');
      return;
    }

    const ok = await this._deleteDaSkill(id);
    this._isSaveBusy = false;
    if (!ok) return;

    this._viewingSkillId = null;
    this._clearForm();
    this._isEditorOpen = false;
    await this._reload();
  }

  _isRemoteSkill(id) {
    const harness = getSkillsHarness();
    if (harness === HARNESS_CMA) return true;
    return harness === HARNESS_COWORKER && this._skillScopes[id] === AO_SCOPE_PERSONAL;
  }

  // Deletes .da/skills/<id>.md then the config row; restores the file if the row delete fails.
  async _deleteDaSkill(id) {
    const { text: rollbackBody } = await readSkillMdFile(this._org, this._site, id);

    const fileResult = await deleteSkillMdFile(this._org, this._site, id);
    if (!fileResult.ok) {
      this._setStatus('Failed to delete skill file', STATUS_TYPE.ERR);
      return false;
    }

    const configResult = await deleteSkillFromConfig(this._org, this._site, id);
    if (!configResult.ok) {
      if (rollbackBody) {
        writeSkillMdFile(this._org, this._site, id, rollbackBody).catch(() => {});
      }
      this._setStatus(configResult.error || 'Failed to delete skill from config', STATUS_TYPE.ERR);
      return false;
    }
    return true;
  }

  async _onDeleteSkillById(id) {
    const legacy = getSkillsHarness() === HARNESS_LEGACY;
    if (!legacy && this._skillScopes[id] !== AO_SCOPE_PERSONAL) return;
    if (!await this._confirm('skill', id)) return;
    this._isSaveBusy = true;

    if (legacy) {
      const ok = await this._deleteDaSkill(id);
      this._isSaveBusy = false;
      if (!ok) return;
      this._viewingSkillId = null;
      this._clearForm();
      this._isEditorOpen = false;
      await this._reload();
      this._setStatus('Skill deleted');
      return;
    }

    const result = await removePersonalSkillSource(id, this._skillIds[id]);
    this._isSaveBusy = false;

    if (!result.ok) {
      this._setStatus(result.error || 'Failed to delete skill', STATUS_TYPE.ERR);
      return;
    }
    // Guard against the bridge's eventual consistency resurrecting the skill
    // on the immediate reload: hide it locally until the catalog catches up.
    markSkillDeleted(id);
    this._viewingSkillId = null;
    this._clearForm();
    this._isEditorOpen = false;
    await this._reload();
    this._setStatus('Skill deleted');
  }

  _openSkillMenu(e, id) {
    const article = this.shadowRoot.querySelector(`[data-skill-id="${id}"]`);
    article?.querySelector('nx-popover')?.show({ anchor: e.currentTarget });
  }

  _closeSkillMenu(id) {
    const article = this.shadowRoot.querySelector(`[data-skill-id="${id}"]`);
    article?.querySelector('nx-popover')?.close();
  }

  _openMcpMenu(e, key) {
    const article = this.shadowRoot.querySelector(`[data-mcp-key="${key}"]`);
    article?.querySelector('nx-popover')?.show({ anchor: e.currentTarget });
  }

  _closeMcpMenu(key) {
    const article = this.shadowRoot.querySelector(`[data-mcp-key="${key}"]`);
    article?.querySelector('nx-popover')?.close();
  }

  _onViewSkill(skillId) {
    this._editorTriggerSelector = this._captureTriggerSelector();
    this._viewingSkillId = skillId;
    this._skillMdModalOpen = false;
    this._isFormEdit = false;
    this._catalogTab = 'skills';
    this._isEditorOpen = true;
    // Lazily pull the SKILL.md so the detail view can parse the real
    // description locally — the bridge-stored description can be a degenerate
    // YAML block-scalar indicator (e.g. a bare ">") for multi-line fields.
    this._ensureSkillBody(skillId);
  }

  // Site skills come from DA (folder, then sheet); everything else from the bridge/AO.
  _fetchSkillBody(id) {
    if (this._isSiteSkill(id)) return loadSiteSkillBody(this._org, this._site, this._siteSkillDaIds[id]);
    return fetchSkillFileResultFromAo(id, 'SKILL.md', this._skillIds[id]);
  }

  async _ensureSkillBody(id) {
    if (!id || this._skills[id]) return;
    const result = await this._fetchSkillBody(id);
    const body = result?.content || '';
    if (body && this._viewingSkillId === id) {
      this._skills = { ...this._skills, [id]: body };
    }
  }

  _openSkillMdModal() {
    this._skillMdModalOpen = true;
    this._mountCMModal();
  }

  _closeSkillMdModal() {
    this._skillMdModalOpen = false;
    this._disposeCMModal();
  }

  async _mountCMModal() {
    const id = this._viewingSkillId;
    let body = this._skills[id] || '';
    let loadError = false;
    if (!body) {
      const result = await this._fetchSkillBody(id);
      body = result.content || '';
      loadError = result.error;
      if (body) this._skills = { ...this._skills, [id]: body };
    }

    this._cmPortal = document.createElement('div');
    this._cmPortal.className = 'skill-md-portal';

    const backdrop = document.createElement('div');
    backdrop.className = 'skill-md-backdrop';
    backdrop.addEventListener('click', () => this._closeSkillMdModal());

    const modal = document.createElement('div');
    modal.className = 'skill-md-modal';
    modal.addEventListener('click', (e) => e.stopPropagation());

    const header = document.createElement('div');
    header.className = 'skill-md-modal-header';
    header.innerHTML = '<span class="skill-md-modal-title">SKILL.md</span>';
    const closeX = document.createElement('button');
    closeX.className = 'skill-md-modal-close';
    closeX.setAttribute('aria-label', 'Close');
    closeX.textContent = '\u00d7';
    closeX.addEventListener('click', () => this._closeSkillMdModal());
    header.appendChild(closeX);

    const editorHost = document.createElement('div');
    editorHost.className = 'skill-md-modal-body skill-md-cm-host';

    const footer = document.createElement('div');
    footer.className = 'skill-md-modal-footer';
    const meta = document.createElement('span');
    meta.className = 'skill-md-modal-meta';
    const hasBody = body.trim().length > 0;
    let metaText = 'No content';
    if (hasBody) metaText = `${(body.length / 1024).toFixed(1)}KB \u00b7 Markdown`;
    else if (loadError) metaText = 'Content unavailable';
    meta.textContent = metaText;
    const closeBtn = document.createElement('button');
    closeBtn.className = 'skill-md-modal-close-btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => this._closeSkillMdModal());
    footer.append(meta, closeBtn);

    modal.append(header, editorHost, footer);
    backdrop.appendChild(modal);
    this._cmPortal.appendChild(backdrop);

    const styleLink = document.createElement('link');
    styleLink.rel = 'stylesheet';
    styleLink.href = new URL('./editor-panel.css', import.meta.url).href;
    this._cmPortal.appendChild(styleLink);

    document.body.appendChild(this._cmPortal);

    if (!hasBody) {
      // Either the skill genuinely has no body (frontmatter-only) or its content
      // could not be loaded (e.g. a bridge/service error) — show an honest,
      // distinct message instead of a blank viewer.
      editorHost.classList.add('skill-md-empty');
      editorHost.textContent = loadError
        ? "Content unavailable \u2014 couldn't load this skill's content (service error). Please try again."
        : 'This skill has no content yet.';
      return;
    }

    try {
      this._cmEditor = await createReadOnlyViewer(editorHost, body);
    } catch {
      editorHost.textContent = body;
      editorHost.style.whiteSpace = 'pre-wrap';
      editorHost.style.padding = '16px';
      editorHost.style.fontFamily = 'monospace';
    }
  }

  async _mountMemoryCM() {
    this._disposeMemoryCM();
    const host = this.shadowRoot.querySelector('.memory-cm-host');
    if (!host || !this._memory) return;
    try {
      this._memoryCM = await createReadOnlyViewer(host, this._memory);
    } catch {
      host.textContent = this._memory;
      host.style.whiteSpace = 'pre-wrap';
      host.style.padding = '16px';
      host.style.fontFamily = 'monospace';
    }
  }

  _disposeMemoryCM() {
    destroyEditor(this._memoryCM);
    this._memoryCM = null;
  }

  async _mountEgovBridge() {
    this._disposeEgovBridge();
    const iframe = this.shadowRoot.querySelector('.egov-mfe-iframe');
    if (!iframe) return;
    let imsOrg;
    try { imsOrg = (await window.adobeIMS?.getProfile?.())?.ownerOrg; } catch { /* anonymous session */ }
    this._egovBridge = setupEgovBridge({
      iframe,
      getProps: () => ({
        path: resolveEgovPath(),
        env: resolveEgovMfeEnv(),
        apiUrl: resolveEgovApiUrl(),
        imsToken: getToken(),
        imsOrg,
      }),
      // The MFE says whether each navigation deserves its own history entry.
      // We ignore that and always replace, so Back never lands inside this tab.
      // Adding entries first needs a popstate listener that feeds the path back
      // into the MFE. Without one, Back would change the URL while the iframe
      // kept showing the same screen.
      onNavigate: (path) => setEgovPath(path),
    });
  }

  /**
   * Tears down the bridge only. Clearing `?egovPath=` is the caller's job (see
   * `updated`), since this also runs defensively from `_mountEgovBridge`, which
   * is about to read that param.
   */
  _disposeEgovBridge() {
    this._egovBridge?.destroy();
    this._egovBridge = null;
  }

  async _mountSkillCM() {
    this._disposeSkillCM();
    const host = this.shadowRoot.querySelector('.skill-body-cm-host');
    if (!host) return;
    try {
      this._skillCM = await createEditor(
        host,
        this._formSkillBody || '',
        (text) => {
          this._isSkillCMUpdating = true;
          this._formSkillBody = text;
          this._markDirty();
        },
      );
    } catch {
      const ta = document.createElement('textarea');
      ta.placeholder = 'Write or revise skill markdown';
      ta.value = this._formSkillBody || '';
      ta.addEventListener('input', (e) => {
        this._formSkillBody = e.target.value;
        this._markDirty();
      });
      host.appendChild(ta);
    }
  }

  _disposeSkillCM() {
    destroyEditor(this._skillCM);
    this._skillCM = null;
    this._isSkillCMUpdating = false;
  }

  _disposeCMModal() {
    destroyEditor(this._cmEditor);
    this._cmEditor = null;
    if (this._cmPortal) {
      this._cmPortal.remove();
      this._cmPortal = null;
    }
  }

  async _onEditSkill(skillId) {
    if (this._isSiteSkill(skillId)) {
      this._onViewSkill(skillId);
      this._setStatus(SITE_SKILL_READ_ONLY, STATUS_TYPE.WARN);
      return;
    }
    this._editorTriggerSelector = this._captureTriggerSelector();
    const tab = this._catalogTab !== 'agents' ? 'skills' : 'agents';
    this._catalogTab = tab;

    // If this skill already has dirty edits, restore them instead of fetching fresh.
    const saved = this._dirtyForms[tab];
    if (saved?.formSkillId === skillId) {
      this._restoreForm(saved);
      this._isFormDirty = true;
      return;
    }

    this._formSkillId = skillId;
    this._formSkillBody = this._skills[skillId] || '';
    this._isFormEdit = true;
    this._statusMsg = '';
    this._activeToolRefs = null;
    this._isEditorOpen = true;
    this._isFormDirty = false;
    delete this._dirtyForms[tab];

    // Capture the context at the time of the request to guard against stale responses.
    const requestedId = skillId;
    const requestedTab = tab;
    // On the CMA/bridge path SKILL.md comes from Managed Agents
    // (fetchSkillFileResultFromAo has a bridge branch); the config-sheet read
    // has no content there.
    const { text } = isSkillsBackendCma()
      ? { text: (await fetchSkillFileResultFromAo(skillId, 'SKILL.md', this._skillIds[skillId])).content || '' }
      : await readSkillMdFile(this._org, this._site, skillId);
    // Discard the response if the user navigated away before it resolved.
    if (text && !this._isFormDirty
      && this._formSkillId === requestedId
      && this._catalogTab === requestedTab) {
      this._formSkillBody = text;
    }
  }

  _onSelectAgent(agent) {
    this._selectedAgentId = agent?.id || null;
    this._formPromptTools = this._agentToolIds(agent, agent?.id === BUILTIN_AGENTS[0]?.id);
    this._isAgentViewTools = true;
    this._catalogTab = 'agents';
    this._isEditorOpen = true;
  }

  _openNewAgentEditor() {
    this._editorTriggerSelector = this._captureTriggerSelector();
    this._clearForm();
    this._isAgentViewTools = false;
    this._catalogTab = 'agents';
    this._isEditorOpen = true;
  }

  _onSelectMcp(row) {
    this._ensureMcpToolsLoaded();
    const serverId = String(row?.key || '').trim();
    if (!serverId || !this._mcpTools?.servers) return;
    const server = this._mcpTools.servers.find((s) => s.id === serverId);
    const refs = (server?.tools || []).map((t) => `mcp__${serverId}__${t.name}`);
    this._setActiveToolRefs(refs);
  }

  // ─── prompt CRUD ──────────────────────────────────────────────────────────

  async _onSavePrompt(status = STATUS.APPROVED) {
    const title = this._formPromptTitle.trim();
    const prompt = this._formPromptBody.trim();
    if (!title || !prompt) {
      this._setStatus('Title and prompt are required', STATUS_TYPE.ERR);
      return;
    }

    this._isSaveBusy = true;
    const result = await upsertPromptInConfig(
      this._org,
      this._site,
      {
        title,
        prompt,
        category: this._formPromptCategory,
        icon: this._formPromptIcon,
      },
      {
        status,
        originalTitle: this._formPromptOriginalTitle || undefined,
      },
    );

    if (!result.ok) {
      this._setStatus(result.error || 'Failed to save prompt', STATUS_TYPE.ERR);
      this._isSaveBusy = false;
      return;
    }

    this._setStatus('Prompt saved');
    this._clearDirty();
    this._isSaveBusy = false;
    this._clearForm();
    this._isEditorOpen = false;
    await this._reload();
  }

  async _onDeletePrompt() {
    const title = this._formPromptTitle.trim();
    if (!title) return;
    if (!await this._confirm('prompt', title)) return;
    this._isSaveBusy = true;

    const result = await deletePromptFromConfig(this._org, this._site, title);

    this._isSaveBusy = false;

    if (!result.ok) {
      this._setStatus(result.error || 'Failed to delete prompt', STATUS_TYPE.ERR);
      return;
    }

    this._clearForm();
    this._isEditorOpen = false;
    await this._reload();
  }

  async _duplicatePrompt(row) {
    const title = `${row.title || 'Untitled'} (copy)`;
    const result = await upsertPromptInConfig(
      this._org,
      this._site,
      { title, prompt: row.prompt || '', category: row.category || '' },
      { status: STATUS.APPROVED },
    );
    if (!result.ok) {
      this._setStatus(result.error || 'Failed to duplicate prompt', STATUS_TYPE.ERR);
    }
    await this._reload();
  }

  async _deletePromptDirect(row) {
    const title = row.title || '';
    if (!title) return;
    if (!await this._confirm('prompt', title)) return;
    const result = await deletePromptFromConfig(this._org, this._site, title);
    if (!result.ok) {
      this._setStatus(result.error || 'Failed to delete prompt', STATUS_TYPE.ERR);
      return;
    }
    if (this._isFormPromptEdit && this._formPromptTitle === title) this._closeEditor();
    await this._reload();
  }

  async _onRunPrompt() {
    const prompt = this._formPromptBody.trim();
    if (!prompt) return;
    // The chat we render lives in the drawer inside this component's shadow
    // root, so document.querySelector never reaches it. Open the drawer if it's
    // closed (that also imports + mounts nx-chat), wait for Lit to render, then
    // prefer the shadow-DOM chat and fall back to a document-level one
    // (canvas/browse mount nx-chat at the document level).
    if (this.chatUtilsUrl && !this._isChatOpen) await this._toggleChat();
    await this.updateComplete;
    const setPromptEvent = this._chatUtils?.CHAT_EVENT?.SET_PROMPT;
    if (!this._chatEl || !setPromptEvent) {
      this._setStatus('Chat is not available', STATUS_TYPE.ERR);
      return;
    }
    // Same contract canvas uses; whichever chat element is mounted handles it.
    document.dispatchEvent(new CustomEvent(setPromptEvent, { detail: { text: prompt, autoSend: true } }));
    this._setStatus('Sent to chat');
  }

  // ─── MCP register ─────────────────────────────────────────────────────────

  async _onRegisterMcp() {
    // CMA: headers are hidden and never sent (the bridge never used them).
    if (this._mcpCma === true) this._mcpHeaders = [];
    const filledHeaders = this._mcpHeaders.filter((h) => h.name.trim());
    const namesSeen = new Set();
    const dupes = [];
    filledHeaders.forEach((h) => {
      const lower = h.name.trim().toLowerCase();
      if (namesSeen.has(lower)) dupes.push(h.name.trim());
      namesSeen.add(lower);
    });
    if (dupes.length) {
      this._setStatus(`Duplicate header name: ${dupes[0]}`, STATUS_TYPE.ERR);
      return;
    }
    // Reject malformed registrations up front. A server with no name, or no
    // usable http(s) URL, produces a nameless/tool-less card that can't be
    // managed (and makes the bridge reject session-create). Validate before we
    // persist it.
    if (!String(this._mcpKey || '').trim()) {
      this._setStatus('MCP server name is required', STATUS_TYPE.ERR);
      return;
    }
    const trimmedUrl = String(this._mcpUrl || '').trim();
    let parsedUrl = null;
    try { parsedUrl = new URL(trimmedUrl); } catch { parsedUrl = null; }
    if (!parsedUrl || !/^https?:$/.test(parsedUrl.protocol)) {
      this._setStatus('Enter a valid http(s) URL for the MCP server', STATUS_TYPE.ERR);
      return;
    }
    const passthrough = this._mcpCma === true && this._mcpAuth === MCP_AUTH_PASSTHROUGH;
    if (passthrough && !isMcpTokenHost(trimmedUrl, this._mcpTokenHosts)) {
      this._setStatus('Adobe sign-in is only available for trusted Adobe MCP hosts', STATUS_TYPE.ERR);
      return;
    }
    this._isSaveBusy = true;
    const isUpdate = Boolean(this._editingMcpKey);
    const result = await registerMcpServer(
      this._org,
      this._site,
      this._mcpKey,
      // The bridge requires the canonical url form for passthrough.
      passthrough ? parsedUrl.toString() : this._mcpUrl,
      this._mcpDescription,
      this._mcpHeaders,
      passthrough ? MCP_AUTH_PASSTHROUGH : 'none',
    );
    if (!result.ok) this._setStatus(result.error || 'Failed', STATUS_TYPE.ERR);
    else {
      this._mcpKey = '';
      this._mcpUrl = '';
      this._mcpDescription = '';
      this._mcpHeaders = [];
      this._mcpAuth = 'none';
      this._editingMcpKey = null;
      this._clearDirty();
      this._clearMcpForm();
      this._isEditorOpen = false;
      this._setStatus(isUpdate ? 'MCP server updated' : 'MCP server registered');
    }
    this._isSaveBusy = false;
    await this._reload();
  }

  async _onDeleteMcpDirect(row) {
    const key = String(row?.key || '').trim();
    if (!key) return;
    if (this._isSiteMcpRow(row)) {
      this._setStatus(SITE_MCP_READ_ONLY, STATUS_TYPE.WARN);
      return;
    }
    if (!await this._confirm('MCP server', key)) return;
    this._isSaveBusy = true;
    const result = await deleteMcpServer(this._org, this._site, key);
    this._isSaveBusy = false;
    if (!result.ok) {
      this._setStatus(result.error || 'Failed to remove MCP server', STATUS_TYPE.ERR);
      return;
    }
    if (this._editingMcpKey === key || this._viewingMcpServerId === key) {
      this._clearMcpForm();
      this._isEditorOpen = false;
    }
    await this._reload();
    this._setStatus('MCP server removed');
  }

  async _onRetryMcpTools() {
    // Re-run the load so bridge MCP servers (and their resolved tools) are
    // re-fetched; a server that was unreachable may now connect.
    await this._reload({ showRefreshIndicator: true });
  }

  async _reloadPlugins() {
    // Unlike _reload() (the whole-config reload), the Marketplace tab's own
    // lists are loaded lazily on first visit (_ensurePluginsLoaded) and kept
    // in memory after that - so a mutation here re-fetches just the installed
    // list directly rather than clearing state and waiting for the tab-switch
    // guard to fire again (which wouldn't re-fire on an already-active tab).
    try {
      this._plugins = await loadInstalledPlugins();
    } catch {
      // non-fatal: keep whatever was previously loaded
    }
  }

  async _onInstallPlugin(entry) {
    const ref = String(entry?.name || '').trim();
    if (!ref || this._pluginBusyRef[ref]) return;
    if (!await this._confirm('plugin', ref, { action: 'install' })) return;
    this._pluginBusyRef = { ...this._pluginBusyRef, [ref]: true };
    const result = await installPlugin(entry);
    this._pluginBusyRef = { ...this._pluginBusyRef, [ref]: false };
    if (!result.ok) {
      this._setStatus(result.error || 'Failed to install plugin', STATUS_TYPE.ERR);
      return;
    }
    this._setStatus(`${ref} installed`);
    await this._reloadPlugins();
  }

  async _onTogglePlugin(ref, enabled) {
    if (!ref || this._pluginBusyRef[ref]) return;
    if (!await this._confirm('plugin', ref, { action: enabled ? 'enable' : 'disable' })) return;
    this._pluginBusyRef = { ...this._pluginBusyRef, [ref]: true };
    const result = await setPluginEnabled(ref, enabled);
    this._pluginBusyRef = { ...this._pluginBusyRef, [ref]: false };
    if (!result.ok) {
      this._setStatus(result.error || 'Could not update plugin state', STATUS_TYPE.ERR);
      return;
    }
    await this._reloadPlugins();
  }

  async _onUninstallPlugin(ref) {
    if (!ref || this._pluginBusyRef[ref]) return;
    if (!await this._confirm('plugin', ref)) return;
    this._pluginBusyRef = { ...this._pluginBusyRef, [ref]: true };
    const result = await uninstallPlugin(ref);
    this._pluginBusyRef = { ...this._pluginBusyRef, [ref]: false };
    if (!result.ok) {
      this._setStatus(result.error || 'Failed to uninstall plugin', STATUS_TYPE.ERR);
      return;
    }
    this._setStatus(`${ref} uninstalled`);
    await this._reloadPlugins();
  }

  async _onRetryMarketplace() {
    await this._reloadMarketplace();
  }

  /**
   * Re-loads registered sources + catalog (not the installed-plugins list,
   * which _reloadPlugins already handles separately) after a source is
   * added/removed, or as the Retry action's full refresh.
   */
  async _reloadMarketplace() {
    // Same org/site change-guard as _ensurePluginsLoaded: a slow reload from a
    // since-abandoned org/site must not clobber the now-current view (e.g. the
    // user adds a source then navigates away before the refetch lands).
    const loadKey = this._loadedKey;
    try {
      const sources = await loadMarketplaceSources(this._org, this._site);
      const catalog = await fetchMarketplaceCatalog([...BUILT_IN_MARKETPLACE_SOURCES, ...sources]);
      if (`${this._org}/${this._site}` !== loadKey) return;
      this._marketplaceSources = sources;
      this._marketplaceCatalog = catalog.entries;
      this._marketplaceCatalogError = catalog.hadError;
    } catch {
      if (`${this._org}/${this._site}` === loadKey) this._marketplaceCatalogError = true;
    }
  }

  _onMarketplaceSourceInput(value) {
    this._marketplaceSourceInput = value;
  }

  async _onAddMarketplaceSource() {
    const input = this._marketplaceSourceInput.trim();
    if (!input || this._marketplaceSourceBusy || !this._canManageSources) return;
    if (!await this._confirm('marketplace source', input, { action: 'register' })) return;
    this._marketplaceSourceBusy = true;
    const result = await addMarketplaceSource(this._org, this._site, input);
    this._marketplaceSourceBusy = false;
    if (!result.ok) {
      this._setStatus(result.error || 'Could not add marketplace source', STATUS_TYPE.ERR);
      return;
    }
    this._marketplaceSourceInput = '';
    this._setStatus(`${input} added to Marketplace`);
    await this._reloadMarketplace();
  }

  async _onRemoveMarketplaceSource(owner, repo) {
    const label = `${owner}/${repo}`;
    if (this._marketplaceSourceBusy || !this._canManageSources) return;
    if (!await this._confirm('marketplace source', label)) return;
    this._marketplaceSourceBusy = true;
    const result = await removeMarketplaceSource(this._org, this._site, owner, repo);
    this._marketplaceSourceBusy = false;
    if (!result.ok) {
      this._setStatus(result.error || 'Could not remove marketplace source', STATUS_TYPE.ERR);
      return;
    }
    this._setStatus(`${label} removed`);
    await this._reloadMarketplace();
  }

  _onViewPlugin(name) {
    const ref = String(name || '').trim();
    if (!ref) return;
    this._viewingPluginName = ref;
    this._catalogTab = 'marketplace';
    this._isEditorOpen = true;
    this._loadPluginSkills(ref);
  }

  async _loadPluginSkills(ref) {
    if (this._pluginSkills[ref]?.ok || this._pluginSkills[ref]?.loading) return;
    const view = mergeMarketplacePluginView(ref, this._plugins, this._marketplaceCatalog);
    if (!view) return;
    this._pluginSkills = { ...this._pluginSkills, [ref]: { loading: true, skills: [] } };
    const result = await fetchMarketplacePluginSkills(view);
    this._pluginSkills = { ...this._pluginSkills, [ref]: { ...result, loading: false } };
  }

  _openMarketplaceTab() {
    this._onTabChange('marketplace');
  }

  _clearMcpForm() {
    this._mcpKey = '';
    this._mcpUrl = '';
    this._mcpDescription = '';
    this._mcpHeaders = [];
    this._mcpAuth = 'none';
    this._editingMcpKey = null;
    this._viewingMcpServerId = null;
  }

  // On CMA, the site's DA mcp-servers rows are read-only: changes there go to the bridge.
  _isSiteMcpRow(row) {
    if (this._mcpCma !== true || !row) return false;
    if (row.scope === MCP_SCOPE_SITE) return true;
    // A DA row reached without the list's tag (e.g. restored navigation).
    return !row.scope && (this._mcpRows || []).some((r) => r.key === row.key);
  }

  _onEditMcp(row) {
    if (this._isSiteMcpRow(row)) {
      this._setStatus(SITE_MCP_READ_ONLY, STATUS_TYPE.WARN);
      return;
    }
    this._editorTriggerSelector = this._captureTriggerSelector();
    // If this MCP already has dirty edits, restore them.
    const saved = this._dirtyForms.mcps;
    if (saved?.editingMcpKey === row.key) {
      this._catalogTab = 'mcps';
      this._restoreForm(saved);
      this._isFormDirty = true;
      return;
    }

    this._editingMcpKey = row.key;
    this._viewingMcpServerId = row.key;
    this._mcpKey = row.key;
    this._mcpUrl = row.url || row.value || '';
    this._mcpDescription = row.description || '';
    this._mcpHeaders = rowHeadersToArray(row);
    this._mcpAuth = row.auth === MCP_AUTH_PASSTHROUGH ? MCP_AUTH_PASSTHROUGH : 'none';
    this._catalogTab = 'mcps';
    this._isEditorOpen = true;
    this._isFormDirty = false;
    delete this._dirtyForms.mcps;
  }

  async _onToggleMcpEnabled(row) {
    if (!row?.key || skillRowStatus(row) !== STATUS.APPROVED) return;
    if (this._isSiteMcpRow(row)) {
      this._setStatus(SITE_MCP_READ_ONLY, STATUS_TYPE.WARN);
      return;
    }
    const key = String(row.key);
    const token = `mcp:${key}`;
    const nextEnabled = !skillRowEnabled(row);
    this._mcpEnableBusy = { ...this._mcpEnableBusy, [token]: true };
    const res = await setMcpServerEnabled(this._org, this._site, key, nextEnabled);
    this._mcpEnableBusy = { ...this._mcpEnableBusy, [token]: false };
    if (!res.ok) {
      this._setStatus(res.error || 'Could not update MCP state', STATUS_TYPE.ERR);
      return;
    }
    await this._reload();
  }

  _onViewMcpTools(serverId) {
    this._ensureMcpToolsLoaded();
    this._editorTriggerSelector = this._captureTriggerSelector();
    this._clearMcpForm();
    this._viewingMcpServerId = serverId;
    this._toolsSearch = '';
    this._catalogTab = 'mcps';
    this._isEditorOpen = true;
  }

  _isEventFromNestedInteractiveControl(e) {
    const currentTarget = e?.currentTarget;
    const target = e?.target;
    if (!(currentTarget instanceof Element) || !(target instanceof Element)) return false;
    const INTERACTIVE_SELECTOR = [
      'button',
      '[role="button"]',
      '[role="menuitem"]',
      'input',
      'select',
      'textarea',
      'a[href]',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    const nestedInteractive = target.closest(INTERACTIVE_SELECTOR);
    return Boolean(nestedInteractive && nestedInteractive !== currentTarget);
  }

  _onCardClick(e, onActivate) {
    if (this._isEventFromNestedInteractiveControl(e)) return;
    onActivate();
  }

  _onCardKeydown(e, onActivate) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (this._isEventFromNestedInteractiveControl(e)) return;
    e.preventDefault();
    onActivate();
  }

  _onMcpCardClick(e, onActivate) {
    this._onCardClick(e, onActivate);
  }

  _onMcpCardKeydown(e, onActivate) {
    this._onCardKeydown(e, onActivate);
  }

  async _onToggleToolEnabled(serverId, toolName, enabled, onRollback) {
    const key = `${serverId}/${toolName}`;
    const previous = this._toolOverrides[key];
    this._toolOverrides = { ...this._toolOverrides, [key]: enabled };
    try {
      if (enabled) {
        await deleteToolOverride(this._org, this._site, serverId, toolName);
        this._setStatus(`Tool enabled: ${toolName}`);
      } else {
        await setToolOverride(this._org, this._site, serverId, toolName, false);
        this._setStatus(`Tool disabled — ${toolName} won't be available until re-enabled.`, STATUS_TYPE.WARN);
      }
    } catch {
      // Persist failed — roll back the optimistic update so the UI stays truthful.
      const rolled = { ...this._toolOverrides };
      if (previous === undefined) delete rolled[key];
      else rolled[key] = previous;
      this._toolOverrides = rolled;
      onRollback?.();
      this._setStatus(`Failed to ${enabled ? 'enable' : 'disable'} ${toolName}`, STATUS_TYPE.ERR);
    }
  }

  /**
   * Parse a display tool ID (e.g. "mcp__browser__search" or "da_get_source")
   * into the {serverId, toolName} pair used by the tool-overrides sheet.
   */
  _parseToolId(toolId) {
    if (toolId.startsWith('mcp__')) {
      const [, serverId, ...rest] = toolId.split('__');
      return { serverId, toolName: rest.join('__') };
    }
    return { serverId: 'da', toolName: toolId };
  }

  // ─── prompt → chat dispatch ───────────────────────────────────────────────

  _dispatchPromptToChat(eventName, prompt) {
    const type = eventName.includes('send') ? 'prompt-send' : 'prompt-add';
    sendMessage(type, { prompt: String(prompt || '') });
  }

  async _onSaveAgent() {
    const rawId = this._newAgentId.trim().replace(/\.json$/i, '');
    if (!rawId) {
      this._setStatus('Agent id required', STATUS_TYPE.ERR);
      return;
    }
    const id = toSafeId(rawId);
    if (!id) {
      this._setStatus('Agent ID must contain at least one alphanumeric character', STATUS_TYPE.ERR);
      return;
    }
    if (id !== rawId) this._newAgentId = id;
    const name = this._newAgentName.trim() || id;
    this._isSaveBusy = true;
    const preset = {
      name,
      description: '',
      systemPrompt: '',
      skills: [],
      mcpServers: [],
    };
    const result = await saveAgentPresetFile(this._org, this._site, id, preset);
    this._isSaveBusy = false;
    if (!result.ok) {
      this._setStatus(result.error || 'Failed to save agent file', STATUS_TYPE.ERR);
      return;
    }
    this._newAgentId = '';
    this._newAgentName = '';
    this._clearDirty();
    this._setStatus('Agent file saved');
    await this._reload();
  }

  async _onDeleteAgent(agent) {
    const id = agent?.id || agent?.preset?.id;
    if (!id) return;
    if (!await this._confirm('agent', id)) return;
    this._isSaveBusy = true;
    const result = await deleteAgentPresetFile(this._org, this._site, id);
    this._isSaveBusy = false;
    if (!result.ok) {
      this._setStatus(result.error || 'Failed to delete agent', STATUS_TYPE.ERR);
      return;
    }
    this._closeEditor();
    this._setStatus('Agent deleted');
    this._agentsLoadInFlight = false;
    this._agents = [];
    await this._reload();
  }

  // ─── tool references ──────────────────────────────────────────────────────

  get _toolRefs() {
    if (this._activeToolRefs !== null) return this._activeToolRefs;
    return extractToolRefs(this._formSkillBody);
  }

  _setActiveToolRefs(refs) {
    this._activeToolRefs = refs;
  }

  async _loadMemory() {
    const got = await fetchSiteSourceText(this._org, this._site, '.da/agent/memory.md');
    // null signals a fetch error; '' signals a successful fetch of an empty/non-existent file
    this._memory = got.error ? null : (got.text || '');
  }

  _onGateSubmit(e) {
    e.preventDefault();
    const org = this._gateOrg.trim();
    const site = this._gateSite.trim();
    if (!org || !site) return;
    window.location.hash = `#/${org}/${site}`;
  }

  // ─── render: top level ────────────────────────────────────────────────────

  /**
   * Build a plain ViewModel object for renderers.
   * All private state and event handlers are exposed under public names so
   * renderers never access `host._xxx` directly, satisfying no-underscore-dangle.
   */
  _buildViewModel() {
    return {
      // ── state ──────────────────────────────────────────────────────────────
      canWrite: this._canWrite,
      skillsHarness: this._skillsHarness,
      catalogTab: this._catalogTab,
      catalogFilter: this._catalogFilter,
      isChatOpen: this._isChatOpen,
      chatAgentId: this.chatAgentId,
      chatEl: this._chatEl,
      marketplaceAvailable: this._marketplaceAvailable,
      isEditorOpen: this._isEditorOpen,
      isFormDirty: this._isFormDirty,
      isFormEdit: this._isFormEdit,
      isFormPromptEdit: this._isFormPromptEdit,
      isAgentViewTools: this._isAgentViewTools,
      isSaveBusy: this._isSaveBusy,
      hasSuggestion: this._hasSuggestion,
      statusMsg: this._statusMsg,
      statusType: this._statusType,
      promptSearch: this._promptSearch,
      skills: this._skills,
      skillStatuses: this._skillStatuses,
      skillScopes: this._skillScopes,
      skillDescriptions: this._skillDescriptions,
      skillDisplayNames: this._skillDisplayNames,
      skillLineCounts: this._skillLineCounts,
      prompts: this._prompts,
      agents: this._agents,
      plugins: this._plugins,
      marketplaceCatalog: this._marketplaceCatalog,
      marketplaceCatalogError: this._marketplaceCatalogError,
      marketplaceSources: this._marketplaceSources,
      marketplaceSourceInput: this._marketplaceSourceInput,
      marketplaceSourceBusy: this._marketplaceSourceBusy,
      canManageSources: this._canManageSources,
      viewingPluginName: this._viewingPluginName,
      pluginSkills: this._pluginSkills,
      pluginBusyRef: this._pluginBusyRef,
      agentRows: this._agentRows,
      mcpRows: this._mcpRows,
      builtinMcpServers: this._builtinMcpServers,
      mcpCma: this._mcpCma,
      mcpTools: this._mcpTools,
      mcpEnableBusy: this._mcpEnableBusy,
      configuredMcpServers: this._configuredMcpServers,
      viewingSkillId: this._viewingSkillId,
      skillMdModalOpen: this._skillMdModalOpen,
      selectedAgentId: this._selectedAgentId,
      viewingMcpServerId: this._viewingMcpServerId,
      editingMcpKey: this._editingMcpKey,
      toolOverrides: this._toolOverrides,
      toolsSearch: this._toolsSearch,
      toolsGroupCollapsed: this._toolsGroupCollapsed,
      showDepTree: this._showDepTree,
      catalogViewMode: this._catalogViewMode,
      agentFilter: this._agentFilter,
      formSkillId: this._formSkillId,
      formSkillBody: this._formSkillBody,
      newAgentId: this._newAgentId,
      newAgentName: this._newAgentName,
      formPromptTitle: this._formPromptTitle,
      formPromptCategory: this._formPromptCategory,
      formPromptIcon: this._formPromptIcon,
      formPromptBody: this._formPromptBody,
      formPromptTools: this._formPromptTools,
      mcpKey: this._mcpKey,
      mcpUrl: this._mcpUrl,
      mcpDescription: this._mcpDescription,
      mcpHeaders: this._mcpHeaders,
      mcpAuth: this._mcpAuth,
      mcpPassthroughAvailable: isMcpTokenHost(this._mcpUrl, this._mcpTokenHosts),
      memory: this._memory,
      // ── form setters ───────────────────────────────────────────────────────
      setPromptSearch: (v) => { this._promptSearch = v; },
      setFormSkillId: (v) => { this._formSkillId = v; this._markDirty(); },
      setFormSkillBody: (v) => { this._formSkillBody = v; this._markDirty(); },
      setNewAgentId: (v) => { this._newAgentId = v; this._markDirty(); },
      setNewAgentName: (v) => { this._newAgentName = v; this._markDirty(); },
      setFormPromptTitle: (v) => { this._formPromptTitle = v; this._markDirty(); },
      setFormPromptCategory: (v) => { this._formPromptCategory = v; this._markDirty(); },
      setFormPromptIcon: (v) => { this._formPromptIcon = v; this._markDirty(); },
      setFormPromptBody: (v) => { this._formPromptBody = v; this._markDirty(); },
      setFormPromptTools: (v) => { this._formPromptTools = v; },
      setMcpKey: (v) => { this._mcpKey = v; this._markDirty(); },
      setMcpUrl: (v) => { this._mcpUrl = v; this._markDirty(); },
      setMcpDescription: (v) => { this._mcpDescription = v; this._markDirty(); },
      setMcpAuth: (v) => { this._mcpAuth = v === MCP_AUTH_PASSTHROUGH ? v : 'none'; this._markDirty(); },
      setMcpHeader: (idx, field, value) => {
        const next = this._mcpHeaders.map((h, i) => (i === idx ? { ...h, [field]: value } : h));
        this._mcpHeaders = next;
        this._markDirty();
      },
      addMcpHeader: () => {
        this._mcpHeaders = [...this._mcpHeaders, { name: '', value: '' }];
        this._markDirty();
      },
      removeMcpHeader: (idx) => {
        this._mcpHeaders = this._mcpHeaders.filter((_, i) => i !== idx);
        this._markDirty();
      },
      setToolsSearch: (v) => { this._toolsSearch = v; },
      setToolsGroupCollapsed: (key, isCollapsed) => {
        this._toolsGroupCollapsed = { ...this._toolsGroupCollapsed, [key]: isCollapsed };
      },
      setShowDepTree: (v) => { this._showDepTree = v; },
      setCatalogFilter: (v) => { this._catalogFilter = v; },
      setCatalogViewMode: (v) => { this._catalogViewMode = v; },
      onSetAgentFilter: (v) => { this._agentFilter = v; },
      // ── actions / event handlers ───────────────────────────────────────────
      onTabChange: (id) => this._onTabChange(id),
      onToggleChat: () => this._toggleChat(),
      onCloseEditor: () => this._closeEditor(),
      onDismissForm: () => this._dismissForm(),
      onMarkDirty: () => this._markDirty(),
      onCardClick: (e, fn) => this._onCardClick(e, fn),
      onCardKeydown: (e, fn) => this._onCardKeydown(e, fn),
      onMcpCardClick: (e, fn) => this._onMcpCardClick(e, fn),
      onMcpCardKeydown: (e, fn) => this._onMcpCardKeydown(e, fn),
      onViewSkill: (id) => this._onViewSkill(id),
      onEditSkill: (id) => this._onEditSkill(id),
      onOpenSkillMdModal: () => this._openSkillMdModal(),
      onCloseSkillMdModal: () => this._closeSkillMdModal(),
      onDeleteSkillById: (id) => this._onDeleteSkillById(id),
      onOpenSkillMenu: (e, id) => this._openSkillMenu(e, id),
      onCloseSkillMenu: (id) => this._closeSkillMenu(id),
      onSaveSkill: (status) => this._onSaveSkill(status),
      onDeleteSkill: this._onDeleteSkill.bind(this),
      onSelectAgent: (agent) => this._onSelectAgent(agent),
      onSaveAgent: this._onSaveAgent.bind(this),
      onDeleteAgent: (agent) => this._onDeleteAgent(agent),
      onOpenEditor: (row) => this._openEditor(row),
      onSavePrompt: (status) => this._onSavePrompt(status),
      onDeletePrompt: this._onDeletePrompt.bind(this),
      onDispatchPromptToChat: (event, body) => this._dispatchPromptToChat(event, body),
      onRunPrompt: () => this._onRunPrompt(),
      onDuplicatePrompt: (row) => this._duplicatePrompt(row),
      onDeletePromptDirect: (row) => this._deletePromptDirect(row),
      onViewMcpTools: (id) => this._onViewMcpTools(id),
      onEditMcp: (row) => this._onEditMcp(row),
      onRegisterMcp: this._onRegisterMcp.bind(this),
      onToggleMcpEnabled: (row) => this._onToggleMcpEnabled(row),
      onDeleteMcpDirect: (row) => this._onDeleteMcpDirect(row),
      onRetryMcpTools: () => this._onRetryMcpTools(),
      onInstallPlugin: (entry) => this._onInstallPlugin(entry),
      onTogglePlugin: (ref, enabled) => this._onTogglePlugin(ref, enabled),
      onUninstallPlugin: (ref) => this._onUninstallPlugin(ref),
      onRetryMarketplace: () => this._onRetryMarketplace(),
      onMarketplaceSourceInput: (v) => this._onMarketplaceSourceInput(v),
      onAddMarketplaceSource: () => this._onAddMarketplaceSource(),
      onRemoveMarketplaceSource: (owner, repo) => this._onRemoveMarketplaceSource(owner, repo),
      onViewPlugin: (name) => this._onViewPlugin(name),
      onOpenMcpMenu: (e, key) => this._openMcpMenu(e, key),
      onCloseMcpMenu: (key) => this._closeMcpMenu(key),
      onToggleToolEnabled: (serverId, name, enabled, rollback) => (
        this._onToggleToolEnabled(serverId, name, enabled, rollback)
      ),
      onSetStatus: (msg, type) => this._setStatus(msg, type),
      // ── queries ────────────────────────────────────────────────────────────
      getAgentToolIds: (agent, isBuiltin) => this._agentToolIds(agent, isBuiltin),
      parseToolId: (toolId) => this._parseToolId(toolId),
      // ── TAB_ACTIONS openers ────────────────────────────────────────────────
      onPickSkillFile: () => this._onPickSkillFile(),
      openNewAgentEditor: () => this._openNewAgentEditor(),
      openMarketplaceTab: () => this._openMarketplaceTab(),
      openNewEditor: () => this._openNewEditor(),
      openNewMcpEditor: () => this._openNewMcpEditor(),
    };
  }

  render() {
    if (!this._org || !this._site) {
      return html`
        <div class="gate">
          <div class="gate-card">
            <h2 class="gate-heading">Skills Editor</h2>
            <p class="gate-desc">Enter your organization and site (same as in browse or canvas). You will manage skills, agents, prompts, and MCP servers for that repository.</p>
            <form class="form gate-form" @submit=${this._onGateSubmit}>
              <label class="gate-label">
                <span>Organization</span>
                <input
                  type="text"
                  placeholder="e.g. adobecom"
                  autocomplete="organization"
                  .value=${this._gateOrg}
                  @input=${(e) => { this._gateOrg = e.target.value; }}
                />
              </label>
              <label class="gate-label">
                <span>Site</span>
                <input
                  type="text"
                  placeholder="e.g. bacom"
                  .value=${this._gateSite}
                  @input=${(e) => { this._gateSite = e.target.value; }}
                />
              </label>
              <div class="editor-actions gate-actions">
                <button
                  type="submit"
                  data-variant="accent"
                  ?disabled=${!this._gateOrg.trim() || !this._gateSite.trim()}
                >Continue</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }
    if (this._isLoading) {
      return html`<div class="loading" aria-live="polite">Loading capabilities\u2026</div>`;
    }
    if (this._configError) {
      return html`
        <div class="gate">
          <div class="inline-alert inline-alert-negative" role="alert">
            <div class="inline-alert-header">
              <h2 class="inline-alert-title">Can't load this site</h2>
              <svg class="inline-alert-icon" viewBox="0 0 20 20" aria-hidden="true">
                <use href="/img/icons/s2-icon-alerttriangle-20-n.svg#icon"></use>
              </svg>
            </div>
            <p class="inline-alert-content">${this._configError.message}</p>
          </div>
        </div>
      `;
    }
    const rootCls = [
      'root',
      this._isChatOpen ? 'is-chat-open' : '',
    ].filter(Boolean).join(' ');

    const vm = this._buildViewModel();
    const dlg = this._confirmDialog;
    return html`<div class="${rootCls}" role="region" aria-label="Skills Editor">
      ${this._refreshingCount > 0 ? html`
        <div class="refresh-indicator" role="status" aria-live="polite">
          <span class="refresh-indicator-label">Auto-refreshing capabilities…</span>
          <span class="refresh-indicator-track"><span class="refresh-indicator-bar"></span></span>
        </div>
      ` : nothing}
      <div class="content-area">
        ${renderChatDrawer(vm)}
        <div class="main-area">
          ${renderTopNav(vm)}
          <div class="panels">
            ${renderListCol(vm)}
          </div>
        </div>
      </div>
      ${dlg ? (() => {
        const copy = this._confirmCopy(dlg);
        return html`
        <div class="confirm-backdrop" @click=${() => this._closeConfirm(false)}>
          <div class="confirm-dialog" role="alertdialog"
               aria-labelledby="confirm-title"
               aria-describedby="confirm-desc"
               @click=${(e) => e.stopPropagation()}>
            <p id="confirm-title" class="confirm-heading">
              ${copy.heading}
            </p>
            <p id="confirm-desc" class="confirm-id"><code>${dlg.itemId}</code></p>
            <p class="confirm-warning">${copy.warning}</p>
            <div class="confirm-actions">
              <button class="confirm-btn confirm-btn-cancel"
                      @click=${() => this._closeConfirm(false)}>Cancel</button>
              <button class="confirm-btn confirm-btn-confirm confirm-btn-confirm-${copy.tone}"
                      @click=${() => this._closeConfirm(true)}>${copy.confirmLabel}</button>
            </div>
          </div>
        </div>
      `;
      })() : nothing}
    </div>`;
  }
}

if (!customElements.get('nx-skills-editor')) customElements.define('nx-skills-editor', NxSkillsEditor);
