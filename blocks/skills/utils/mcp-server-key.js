/**
 * MCP server names become part of every tool name the agent sees:
 * `mcp__<serverName>__<toolName>`. Model APIs only accept tool names that match
 * `[a-zA-Z0-9_-]+`, so a name like "Test server" makes every request in the
 * session fail. Restrict server names to the same characters.
 */
export const MCP_SERVER_KEY_PATTERN = '[A-Za-z0-9_-]+';

const KEY_RE = new RegExp(`^${MCP_SERVER_KEY_PATTERN}$`);

/** Converts a name into a valid server name, e.g. "Test server" -> "Test-server". */
export function suggestMcpServerKey(key) {
  return String(key || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Returns an error message for an invalid server name, or '' when it is valid.
 * Empty names return '' so callers keep their own "required" message.
 */
export function mcpServerKeyError(key) {
  const trimmed = String(key || '').trim();
  if (!trimmed || KEY_RE.test(trimmed)) return '';
  const suggestion = suggestMcpServerKey(trimmed);
  const hint = suggestion ? ` Try "${suggestion}".` : '';
  return `Server name can only use letters, numbers, hyphens and underscores (no spaces).${hint}`;
}
