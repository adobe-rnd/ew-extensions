import { initAuth } from './utils/da-fetch.js';
import './nx-skills-editor.js';

const SAFE_NX_PARAM = /^[a-z0-9][a-z0-9-]{0,62}$/;
const CHAT_UTILS_PATH = '/nx2/utils/chat.js';

// Mirrors da-live's getNx() so the chat imports the exact da-nx instance the
// host page configured (IMS client id etc. live in that module instance).
export function resolveChatUrl(path, location = window.location) {
  const { hostname, search } = location;
  const raw = new URLSearchParams(search).get('nx');
  const nxParam = raw && SAFE_NX_PARAM.test(raw) ? raw : null;
  const isProd = !(hostname.includes('.aem.') || hostname.includes('local'));
  if (!nxParam && isProd) return `https://da.live${path}`;
  const branch = nxParam || 'main';
  if (branch === 'local') return `http://localhost:6456${path}`;
  return `https://${branch}--da-nx--adobe.aem.live${path}`;
}

export default function decorate(block) {
  const token = window.adobeIMS?.getAccessToken()?.token;
  if (token) initAuth(token);
  block.textContent = '';
  const el = document.createElement('nx-skills-editor');
  // Same entry point as da-live canvas/browse: da-nx's loadChat() decides
  // nx-chat vs nx-chat-ao and the harness.
  el.setAttribute('chat-utils-url', resolveChatUrl(CHAT_UTILS_PATH));
  el.setAttribute('chat-agent-id', 'skills-engineer');
  block.append(el);
}
