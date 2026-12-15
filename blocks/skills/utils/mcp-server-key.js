// Tool names are mcp__<server>__<tool>, must match [a-zA-Z0-9_-] and fit in 64 chars.
export const MCP_SERVER_KEY_MAX_LENGTH = 30;

// Escaped "-" so the pattern is also valid under the HTML attribute's v flag.
export const MCP_SERVER_KEY_PATTERN = `[A-Za-z0-9_\\-]{1,${MCP_SERVER_KEY_MAX_LENGTH}}`;

const KEY_RE = new RegExp(`^${MCP_SERVER_KEY_PATTERN}$`);

/** Turns a name into a valid server name, e.g. "Test server" -> "Test-server". */
export function suggestMcpServerKey(key) {
  return String(key || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .slice(0, MCP_SERVER_KEY_MAX_LENGTH)
    .replace(/^-+|-+$/g, '');
}

/** Returns an error message for an invalid server name, or '' (also for empty names). */
export function mcpServerKeyError(key) {
  const trimmed = String(key || '').trim();
  if (!trimmed || KEY_RE.test(trimmed)) return '';
  const suggestion = suggestMcpServerKey(trimmed);
  const hint = suggestion ? ` Try "${suggestion}".` : '';
  if (/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    return `Server name must be ${MCP_SERVER_KEY_MAX_LENGTH} characters or fewer.${hint}`;
  }
  return `Server name can only use letters, numbers, hyphens and underscores (no spaces).${hint}`;
}
