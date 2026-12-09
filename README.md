<!-- prettier-ignore -->
<div align="center">

# EW Extensions

[![99% Vibe_Coded](https://img.shields.io/badge/99%25-Vibe_Coded-ff69b4?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://github.com/ai-ecoverse/vibe-coded-badge-action)

<img src="./assets/ew-mascot-skills.png" alt="ew extensions" align="center" height="120" style="margin-bottom: 20px;" />

[![Build Status](https://img.shields.io/github/actions/workflow/status/exp-workspace/ew-extensions/main.yaml?style=flat-square&label=CI%20Checks)](https://github.com/exp-workspace/ew-extensions/actions)
[![Node version](https://img.shields.io/badge/Node.js->=22-3c873a?style=flat-square)](https://nodejs.org)
[![JavaScript](https://img.shields.io/badge/JavaScript-yellow?style=flat-square&logo=javascript&logoColor=white)](https://www.openjs.org)
[![License](https://img.shields.io/badge/License-Apache%202.0-white?style=flat-square)](LICENSE)

[Overview](#overview) | [Extensions](#extensions) | [Architecture](#architecture) | [Local development](#local-development) | [Adding an extension](#adding-an-extension)

</div>

## Overview

This repository hosts **extensions** for the Experience Workspace (EW). Each extension is a self-contained [DA App SDK](https://docs.da.live/developers/guides/developing-apps-and-plugins) application deployed on its own AEM Edge Delivery Services site and loaded into the EW shell.

Extensions add capabilities to EW — editors, panels, tools, and integrations — without modifying the core platform.

## Extensions

| Extension | Path | Entry point | Description |
|-----------|------|-------------|-------------|
| **Skills Editor** | `apps/skills/` | `tools/skills.html` | Manage skills, agents, MCP servers, prompts, and memory |
| **[Brand Visibility](tools/brand-visibility/README.md)** | `tools/brand-visibility/` | `tools/brand-visibility/brand-visibility.html` | Review LLMO opportunities and page-specific suggestions |
| **Proposed Changes** | `tools/proposal-review/` | `tools/proposal-review/proposal-review.html` | Review your AI snapshots, compare pages, accept or reset changes, and scrap snapshots |

> More extensions coming soon.

### Proposed Changes

Register `/tools/proposal-review/proposal-review.html` as an EW extension URL.
It uses the DA SDK's authenticated fetch, sign-in token, and current org/site
context; no URL token or site parameters are required. The panel lists AEM
Admin review snapshots from `/snapshot/{org}/{site}/main`, filtering ids to
`ai-change-<userKey>-<suffix>`. The user key is the first 8 lowercase hex
characters of SHA-256 over the exact UTF-8 IMS `user_id` in the host-supplied
token; the suffix is exactly 6 lowercase letters or digits. If the current
user cannot be identified, no snapshots are requested or shown.

Each snapshot displays its attributed title and captured pages from its
manifest. Only successfully captured paths with readable snapshot-specific
HTML source are included. A page at `/campaigns/page` maps to
`/<org>/<site>/.snapshots/<snapshotId>/campaigns/page.html`, with the original
at `/<org>/<site>/campaigns/page.html`. Snapshot names must fit the 63-character
review-hostname DNS label limit. Titles use
`AI change by <readable name>: <brief description>`. The owner hash is a
discovery convention, not an access-control mechanism; DA/AEM still enforce
permissions. Older snapshots and `/.da/proposals/` drafts are not migrated or
included.

On hosts advertising `chatTurnCompleted` support, the extension uses the DA
SDK's `subscribeChatTurnCompleted` action to refresh when a chat turn finishes,
including aborted or failed turns. Notifications received while loading
are coalesced. Subscriptions are removed when the extension
disconnects. Manual Refresh remains available on older hosts.

View diff calls the SDK's `openComparison` action with the full snapshot source path as
`candidate` and the derived original path as `baseline`. Experience Workspace
loads and displays both saved DA sources in its host comparison surface; the
extension no longer renders a dialog, iframe, or full-source comparison.
Unsaved editor changes are not included. The host owns loading, sanitization,
refresh, close, and source-read errors. There is no comparison acknowledgement,
so both the SDK and host must support source-path operands. Each page also
has an **Open in aem.reviews** link that opens the snapshot review page in a new tab.
Management actions require explicit confirmation:

- **Accept page** copies the saved snapshot HTML into the original DA source.
- **Reset page** replaces the snapshot HTML with the current saved original,
  then refreshes its snapshot-specific preview and review page.
- **Accept complete snapshot** saves every captured HTML page to its original.
  All candidates are read before any original is written; unsupported resources
  or unreadable sources stop the operation. Saves are sequential, not atomic:
  failures report how many originals were already saved.
- **Scrap snapshot** removes captured review resources, deletes the snapshot's
  DA source folder (including files not listed in the manifest), then deletes
  the empty manifest. Failed cleanup can be retried.

Accept retains the snapshot. Reset uses saved content, not unsaved editor
changes. Locked snapshots must be unlocked through their review workflow.
Original pages are never deleted and no action publishes content. Chat-turn
refreshes wait while a confirmation or management action is in progress.

The extension's `?nx=<branch>` option selects the SDK branch using the same NX
origin rules as the Skills Editor; `?nx=local` uses `http://localhost:6456`.
Without an override it uses the production SDK at `https://da.live`. Until the
source-path SDK is deployed, configure the local extension as:

```text
http://localhost:3000/tools/proposal-review/proposal-review.html?nx=a2uidiff
```

Use the matching `a2uidiff` da-live host as well; the extension's `nx` parameter
selects only its SDK, not the host. An older SDK reports an actionable error
instead of falling back to an inline diff.

The top-left gear opens settings with an **Install Skill** button. Clicking it
sends `add or update this personal skill` followed by the full bundled
`document-authoring-snapshot-edits` skill to chat using the existing `setPrompt`
action, substituting the current user's derived key into the personal skill.
The skill asks direct vs snapshot before making changes; snapshot mode creates
a user-attributed snapshot, edits its source, previews it, and returns review
links. Nothing is sent automatically,
and a sent request is not treated as an installed skill. The extension does not
query IMS, configuration, or Coworker skill catalogs. Manual refresh and chat-turn
completion only refresh snapshots and source-read checks. The personal skill
must be re-personalized before being shared with a different user.

## Architecture

Every extension follows the same pattern:

1. **Block contract** — each extension exports a `decorate(block)` function, loaded by da-nx's `loadBlock` via `providers.ew` routing (triggered by the `ew-` class prefix).
2. **EW hosts the extension** at `da.live/apps/{extension}#/{org}/{site}`. The page contains a `<div class="ew-{extension}">` that `loadBlock` resolves to this repo.
3. **Extension component** — a LitElement (or vanilla JS module) that owns its own UI, state, and data operations against the DA Admin API.

## Local development

To develop locally, run three servers:

```bash
# 1. da-live (port 3000)
cd ~/Projects/DA/da-live && aem up

# 2. da-nx (port 6456)
cd ~/Projects/DA/da-nx && npm run local

# 3. ew-extensions (port 3001)
cd ~/Projects/DA/da-skills && aem up --port 3001
```

Then navigate to:

```
http://localhost:3000/apps/skills?nx=local&nxver=2#/{org}/{site}
```

The `?nx=local&nxver=2` params tell da-live to load da-nx from localhost, which in turn resolves `ew-*` blocks to `:3001`.

For isolated extension development (no auth, no da-nx routing):

```
http://localhost:3001/apps/skills/skills.html
```

## Adding an extension

1. Create a new directory under `apps/{your-extension}/`.
2. Add an entry point at `tools/{your-extension}.html` that imports the DA App SDK.
3. Implement your extension component — see `apps/skills/` for a reference implementation.
4. Update the extensions table above.

## Authentication

The DA App SDK handles authentication for all extensions. When EW loads an extension in an iframe, the SDK passes the user's IMS access token via PostMessage. Extensions call `initAuth(token)` to configure subsequent DA Admin API requests.

No separate login flow is needed — the user is already authenticated in EW.

## CI

Linting (ESLint + Stylelint) runs on every push that touches `apps/`. E2e tests (Playwright) are available locally — see `test/e2e/README.md` for the tiered test strategy.
