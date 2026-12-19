/** Canonical tab ID strings — use these instead of bare string literals. */
const TAB_SKILLS = 'skills';
const TAB_AGENTS = 'agents'; // UI label: "Agents" (agent presets - bundled skills + MCP access; distinct from the Marketplace tab's installable plugins, see TAB_MARKETPLACE)
const TAB_PROMPTS = 'prompts';
const TAB_MCPS = 'mcps';
const TAB_MARKETPLACE = 'marketplace';
const TAB_MEMORY = 'memory';
const TAB_CONTEXT = 'context'; // UI label: "Experience Context"; embeds the Experience Governance MFE

// Site-config `flags` key selecting the chat harness (org+site merged, site
// wins), same rule as da-nx ewFlags.js#resolveHarness: 'true' -> Coworker on
// Agent Orchestrator; anything else, or unset -> CMA bridge. da-agent is retired.
// A routing signal only: the bridge enforces access server-side.
const EW_COWORKER_FLAG = 'ew.coworker';

/** Per-tab metadata rendered by the catalog tab strip. */
const CATALOG_TABS = [
  { id: TAB_PROMPTS, label: 'Prompts' },
  { id: TAB_AGENTS, label: 'Agents' },
  { id: TAB_MARKETPLACE, label: 'Marketplace' },
  { id: TAB_SKILLS, label: 'Skills' },
  { id: TAB_MCPS, label: 'Integrations' },
  { id: TAB_MEMORY, label: 'Memory' },
  { id: TAB_CONTEXT, label: 'Experience Context' },
];

// Tabs kept in code but not shown or restorable (Memory is disabled for now).
const HIDDEN_TABS = new Set([TAB_MEMORY]);

const TAB_LABEL_MAP = Object.fromEntries(CATALOG_TABS.map((t) => [t.id, t.label]));

const TAB_DESCRIPTIONS = {
  [TAB_PROMPTS]: 'Reusable prompt templates you can send to the assistant.',
  [TAB_AGENTS]: 'Agent presets with bundled skills and MCP server access.',
  [TAB_SKILLS]: 'Markdown instructions that guide the assistant\'s behavior. Upload any .md file with name and description frontmatter.',
  [TAB_MCPS]: 'Connect external tools and services (MCP servers).',
  [TAB_MARKETPLACE]: 'Discover and install 1st and 3rd party plugins.',
  [TAB_CONTEXT]: 'Brand governance context and enterprise content checks.',
};

/** Per-tab metadata for the "new" button label and the opener method name. */
const TAB_ACTIONS = {
  [TAB_SKILLS]: { btnLabel: 'Upload New Skill', opener: 'onPickSkillFile', canWriteKey: 'canWrite' },
  // Marketplace plugins (bridge-only - aem-sites-claudebridge#163/#189) live on
  // their own tab now; this button just jumps there instead of being a dead
  // end (used to be permanently disabled). requiresKey mirrors canWriteKey's
  // pattern: disabled unless vm[requiresKey] is truthy (marketplaceAvailable,
  // set when the site resolves to the CMA bridge harness).
  [TAB_AGENTS]: {
    btnLabel: 'Browse Marketplace', opener: 'openMarketplaceTab', icon: 'storefront', requiresKey: 'marketplaceAvailable',
  },
  [TAB_PROMPTS]: { btnLabel: '+ New Prompt', opener: 'openNewEditor' },
  [TAB_MCPS]: { btnLabel: '+ Add server', opener: 'openNewMcpEditor' },
};

const CATEGORY_OPTIONS = ['Review', 'Workflow', 'Style', 'Content'];

const KNOWN_CATEGORY_CLASSES = new Set(['review', 'workflow', 'style', 'content']);

const STATUS = { APPROVED: 'approved', DRAFT: 'draft' };

const STATUS_TYPE = { OK: 'ok', WARN: 'warn', ERR: 'err' };

// Detail view types, shared by sessionStorage nav state and browser history.
const NAV_VIEW = {
  SKILL_VIEW: 'skill-view',
  SKILL_EDIT: 'skill-edit',
  AGENT_VIEW: 'agent-view',
  PROMPT: 'prompt',
  MCP_EDIT: 'mcp-edit',
  MCP_VIEW: 'mcp-view',
  PLUGIN_VIEW: 'plugin-view',
  NEW: 'new',
};

// Item types saved to sessionStorage before NAV_VIEW.
const LEGACY_NAV_ITEM_TYPES = { skill: NAV_VIEW.SKILL_EDIT, mcp: NAV_VIEW.MCP_EDIT };

/**
 * Canonical shape for all form fields across skill/prompt/MCP modes.
 * Adding a new field? Add it here so _captureForm / _restoreForm pick it up automatically.
 */
const FRESH_FORM_STATE = Object.freeze({
  formSkillId: '',
  formSkillBody: '',
  isFormEdit: false,
  isAgentViewTools: false,
  formPromptTitle: '',
  formPromptBody: '',
  formPromptCategory: '',
  formPromptIcon: '',
  formPromptOriginalTitle: '',
  isFormPromptEdit: false,
  formPromptTools: [],
  mcpKey: '',
  mcpUrl: '',
  mcpDescription: '',
  mcpHeaders: [],
  mcpAuth: 'none',
  editingMcpKey: null,
  viewingMcpServerId: null,
  newAgentId: '',
  newAgentName: '',
});

const BUILTIN_MCP_SERVERS = [
  {
    id: 'da-tools',
    description: 'Core DA authoring tools — read, write, list, copy, and manage content',
    transport: 'built-in',
  },
  {
    id: 'eds-preview',
    description: 'Preview and publish content to Edge Delivery Services',
    transport: 'built-in',
  },
];

// DA Assistant's tools now live in the AEM MCP server (surfaced via the bridge
// /api/v1/mcp-servers endpoint), so the hardcoded preset is removed to stop it
// listing stale tools. Left as an empty list so existing consumers are safe.
const BUILTIN_AGENTS = [];

const BUILTIN_TOOL_DETAILS = {
  'da-tools': [
    { name: 'content_list', description: 'List files and directories at a path' },
    { name: 'content_read', description: 'Read file content and metadata' },
    { name: 'content_create', description: 'Create a new source file' },
    { name: 'content_update', description: 'Update an existing source file' },
    { name: 'content_delete', description: 'Delete a source file' },
    { name: 'content_copy', description: 'Copy content to another location' },
    { name: 'content_move', description: 'Move content to another location' },
    { name: 'content_version_create', description: 'Snapshot the current state of a file' },
    { name: 'content_version_list', description: 'Get version history for a file' },
    { name: 'content_media', description: 'Lookup media references and URLs' },
    { name: 'content_fragment', description: 'Lookup content fragment references' },
    { name: 'content_upload', description: 'Upload an image or media file' },
    { name: 'da_get_skill', description: 'Read a skill by ID' },
    { name: 'da_create_skill', description: 'Create or update a skill' },
    { name: 'da_list_agents', description: 'List available agent presets' },
    { name: 'da_create_agent', description: 'Create or update an agent preset' },
    { name: 'da_embed_fragment', description: 'Embed a web fragment into a page' },
    { name: 'write_project_memory', description: 'Write to long-lived project memory' },
  ],
  'eds-preview': [
    { name: 'content_preview', description: 'Preview a page on EDS preview environment' },
    { name: 'content_publish', description: 'Publish a page to EDS live environment' },
    { name: 'content_unpreview', description: 'Remove a page from EDS preview' },
    { name: 'content_unpublish', description: 'Unpublish a page from EDS live' },
  ],
};

const BUILTIN_TOOL_IDS = Object.values(BUILTIN_TOOL_DETAILS).flat().map((t) => t.name);

const DEP_TREE_MAX_TOOLS = 6;
const TOOLS_FILTER_THRESHOLD = 6;
const CHAT_DRAWER_WIDTH = 380;
const AGENT_USAGE_ICON = '\u26A1';

/**
 * Experience Governance MFE embed config. SPA Pipeline serves the built bundle
 * at this same fixed path on every environment, and only the host changes. See
 * utils/egov-embed.js for how EMBED_URLS is picked at runtime.
 */
const EGOV_EMBED_PATH = '/solutions/Adobe-AEM-Foundation-experience-governance-mfe/static-assets/resources/embed.html';

const EGOV_MFE = {
  CHANNEL: '@aemsec/experience-governance-mfe',
  PROTOCOL: '@assets/microfrontend/MessageRpc',
  VERSION: '1.0.0',
  EMBED_URLS: {
    local: `https://localhost.corp.adobe.com:8443${EGOV_EMBED_PATH}`,
    qa: `https://experience-qa.adobe.com${EGOV_EMBED_PATH}`,
    stage: `https://experience-stage.adobe.com${EGOV_EMBED_PATH}`,
    prod: `https://experience.adobe.com${EGOV_EMBED_PATH}`,
  },
};

// On CMA, the site's DA skills and mcp-servers rows are read-only in this editor.
const MCP_SCOPE_SITE = 'site';
const SITE_SKILL_READ_ONLY = "Site skills come from the site's DA config and can't be changed here.";
const SITE_MCP_READ_ONLY = "Site MCP servers come from the site's DA config and can't be changed here.";

export {
  AGENT_USAGE_ICON,
  BUILTIN_AGENTS,
  BUILTIN_MCP_SERVERS,
  BUILTIN_TOOL_DETAILS,
  BUILTIN_TOOL_IDS,
  CATALOG_TABS,
  HIDDEN_TABS,
  CATEGORY_OPTIONS,
  CHAT_DRAWER_WIDTH,
  DEP_TREE_MAX_TOOLS,
  EGOV_MFE,
  EW_COWORKER_FLAG,
  TAB_DESCRIPTIONS,
  TAB_LABEL_MAP,
  FRESH_FORM_STATE,
  KNOWN_CATEGORY_CLASSES,
  LEGACY_NAV_ITEM_TYPES,
  MCP_SCOPE_SITE,
  NAV_VIEW,
  SITE_MCP_READ_ONLY,
  SITE_SKILL_READ_ONLY,
  STATUS,
  STATUS_TYPE,
  TAB_ACTIONS,
  TAB_AGENTS,
  TAB_CONTEXT,
  TAB_MARKETPLACE,
  TAB_MCPS,
  TAB_MEMORY,
  TAB_PROMPTS,
  TAB_SKILLS,
  TOOLS_FILTER_THRESHOLD,
};
