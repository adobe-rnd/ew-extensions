export default `---
name: document-authoring-snapshot-edits
description: >-
  MANDATORY entry-point skill for ANY user request to make changes to a DA
  (Document Authoring / da.live) site or its page content. Activate before any
  content write for edit, update, change, revise, rewrite, fix, add, remove,
  replace, or restructure requests, including small tweaks, follow-up edits,
  and referential requests such as "edit this page" or "fix this site".
  Applies whether or not the user mentions snapshots, staging, or review, and
  is not limited to Experience Workspace. Run before other DA content-editing
  or page-proposal skills: require a visual A/B choice between direct edits
  and a snapshot before writing.
  For direct edits, exit this skill and hand off to the normal DA workflow.
  For snapshot edits, create a new AEM review snapshot, edit only its
  snapshot-specific DA source, preview it, and return a verified aem.reviews
  URL. Always name snapshots ai-change-<userKey>-<suffix>, attributing the
  AI-generated change to the signed-in user. Do not use the older
  /.da/proposals/ staging or review UI workflow.
metadata:
  author: user
---

# Edit DA pages through review snapshots

## 1. Ask before changing anything

For every new DA change request, first show a **visual, single-select A/B
question** using the host's structured question/elicitation tool. Discover
the available question tool and follow its actual schema; do not invent a
tool name. A plain chat question or a Markdown list is not a substitute.

Question: **How would you like to make this change?**

- **A - Edit the original directly:** Make changes to the original DA page.
- **B - Work in a snapshot:** Create and edit a separate snapshot for review;
  leave the original unchanged.

Both A and B must be visible selectable options. Do not submit a choice on
the user's behalf or treat a preselected/default value as consent. Wait for
the user to submit an explicit selection. If they dismiss or cancel the
question, make no changes. If no visual question tool is available, explain
that the required choice UI is unavailable and stop; do not fall back to a
text-only question or begin editing.

Do not infer the choice from wording such as
"edit this page", from an earlier request, or from the availability of tools.
Do not create a snapshot, save content, preview, or publish before the choice.
Read-only questions do not activate this skill.

- **A - Edit the original directly:** Exit this skill immediately. Hand the
  requested edits to the normal backend-appropriate DA editing workflow. Do not create a snapshot,
  stage a proposal, or invoke a proposal-review skill as a substitute.
- **B - Work in a snapshot:** Follow the workflow below. The original DA source
  must remain unchanged. Do not promote, publish, request review, or approve automatically.
- **Unclear:** Clarify and wait; do not make changes.

An explicit request to continue editing a named snapshot may identify the
snapshot to reuse, but still confirm the editing mode. Create a new snapshot
for a new change request; never silently reuse another task's snapshot.

## 2. Resolve the page, backend, and available tools

1. Establish the DA organization, repository/site, target page, and requested
   changes from the current page or user-provided URL. Ask only for missing
   information. For multiple requested pages, use one new snapshot for the task.
2. Resolve \`choose-document-authoring-backend(org, repoOrSite)\`. Stop if
   \`detectionFailed\` is true; do not guess the backend or change API hosts.
3. Discover the available backend-specific DA source read/write, preview, and
   snapshot recipes. Use the actual exposed tool schemas rather than inventing
   tool names or arguments. Pass the resolved \`backend\` where required.
4. Read the original DA source. Preserve its document structure, blocks,
   metadata, links, and unrelated content.
5. Normalize each page's source and web paths. For example:
   - Original source: \`/campaigns/spring.html\`
   - Original web path: \`/campaigns/spring\`
   - Home-page source: \`/index.html\`; corresponding capture path: \`/index\`
   Source operations retain \`.html\`; preview and snapshot operations omit it.
   Strip URL query strings and fragments. Do not nest an existing
   \`/.snapshots/<id>/\` prefix when resolving an original page.

All source paths in this skill are site-relative DA storage paths, not files
on the agent's local filesystem. Include \`/<org>/<site>\` when the source
recipe requires a full DA path.

## 3. Attribute and name the snapshot

Every new snapshot created by this skill MUST use this exact scheme:

\`ai-change-<userKey>-<suffix>\`

- \`userKey\` is the first 8 lowercase hexadecimal characters of the SHA-256
  digest of the signed-in user's **exact IMS userId**, encoded as UTF-8.
  Do not hash an email, display name, organization id, or access token.
  Do not trim, lowercase, or otherwise transform the userId before hashing.
- \`suffix\` is exactly 6 newly generated lowercase ASCII letters or digits.
  Check existing snapshot ids for collisions; regenerate only the suffix.
- The prefix \`ai-change-\` is literal: it identifies an AI-generated DA change.
  Do not abbreviate it, use an arbitrary descriptive id, or omit the owner key.
- For a personalized installation, this personal skill's user key is
  \`{{AI_CHANGE_USER_KEY}}\`. A substituted 8-character hex value is already
  derived from that user's authenticated IMS identity. If the placeholder is
  unresolved, derive the key from authenticated session identity using a
  SHA-256-capable execution tool. Never guess or hand-calculate the hash.
- Resolve the user's readable name from authenticated session/profile context.
  If it is unavailable, ask how they want to be named in the snapshot title.
  A readable name alone is not sufficient to derive or verify the owner key.
- Use the title \`AI change by <readable name>: <brief description>\`.
  The id attributes the snapshot consistently; the title makes authorship
  understandable without exposing a raw user id or email in the review URL.

If authenticated user identity or reliable hashing is unavailable, stop and
explain what is missing. Do not fall back to a shared or invented user key.
Personal skills containing a substituted key must not be shared with another
user without resolving that user's own key.

The id is always 25 characters. Before creating it, verify that the complete
review hostname's first DNS label,
\`{snapshotId}--main--{repoOrSite}--{org}\`, is at most 63 characters.
If the organization and site identifiers leave insufficient room for the
required scheme, stop and report that incompatibility; do not silently
truncate identifiers, the owner key, or the suffix.

The extension filters by this exact pattern and the current user's key.
That is a discovery filter, not an authorization boundary; DA/AEM permissions
still control access. Older snapshots with other names are not included.

## 4. Create and populate a new snapshot

1. Generate a unique snapshot id following section 3. For example, a user key
   of \`013b3131\` and suffix \`k7m2p9\` produce
   \`ai-change-013b3131-k7m2p9\`. Never copy this example key or id for a real user.
   Do not overwrite or mutate an unrelated snapshot.
2. Use the available save-snapshot recipe to create the manifest with the
   attributed title from section 3 and a short description of the requested changes.
   The corresponding API base
   is:
   - \`document-authoring\`:
     \`https://admin.hlx.page/snapshot/{org}/{repo}/main/{snapshotId}\`
   - \`sourcebus\`:
     \`https://api.aem.live/{org}/sites/{site}/snapshots/{snapshotId}\`
   Creating metadata with \`POST {snapshotBase}\` does **not** copy pages.
3. Preview each original page using its backend's normal preview recipe.
   Confirm success, then capture its current preview/content-bus state using
   the add-snapshot-pages recipe:
   - One page: \`POST {snapshotBase}/{pathWithoutHtml}\`
   - Multiple pages: \`POST {snapshotBase}/*\` with a body such as
     \`{ "paths": ["/index", "/campaigns/spring"] }\`
   These requests capture preview content; do not send document HTML to them.
4. Copy the original DA source to
   \`/.snapshots/{snapshotId}/{path}.html\` using the backend-specific source
   recipes. For example, copy \`/campaigns/spring.html\` to
   \`/.snapshots/{snapshotId}/campaigns/spring.html\`. Copy the actual source;
   creating the manifest and capturing preview content do not create an
   editable source copy. Check the destination before writing and do not
   overwrite unexpected existing content.

For an explicitly confirmed continuation of this task's existing snapshot,
read its existing snapshot source instead of recreating the manifest or
copying the original over previous edits. Stop if that snapshot is locked;
do not unlock, reject, approve, or publish it without authorization.

## 5. Edit and refresh the snapshot

1. Apply the requested edits **only** to the snapshot-specific DA source.
   Save it and read it back to verify the changes. Never save edited HTML to
   the original page or to \`/.da/proposals/\`.
2. Preview the snapshot-specific web path
   \`/.snapshots/{snapshotId}/{path}\`, without \`.html\`. Prefer the available
   \`preview-document-authoring-snapshot-page\` recipe with the resolved backend.
   It also registers the page with the snapshot on SourceBus (Helix 6).
3. If that dedicated recipe is not exposed, use only a supported equivalent
   from the existing snapshot workflow:
   - \`document-authoring\`: preview the snapshot source with
     \`preview-document-authoring-page(org, repo, ".snapshots/{snapshotId}/{path}")\`.
     AEM Admin recognizes the prefix and refreshes the stripped page path in
     this snapshot's manifest.
   - \`sourcebus\`: use
     \`update-document-authoring-preview-sourcebus(aemUrl, org, site,
     ".snapshots/{snapshotId}/{path}")\` only if the deployed workflow also
     supports registering that snapshot preview in the snapshot namespace.
     Otherwise stop and report the missing snapshot-preview capability.
4. Do not preview and recapture the original page after editing the copy:
   that would replace the snapshot's edited content with the original.

A source save alone does not update \`.aem.reviews\`. The successful preview
of the snapshot-specific source is essential. A DA version/rollback snapshot
is not an AEM review snapshot and is not a substitute for this workflow.

## 6. Verify and return the review link

1. Confirm every snapshot-preview operation succeeded.
2. Read the snapshot manifest with the available read-snapshot recipe
   (\`GET {snapshotBase}\`) and confirm the requested stripped web paths are
   present, such as \`/campaigns/spring\`, not \`/.snapshots/<id>/campaigns/spring\`.
3. Open or fetch each review page and check that it contains the requested
   changes, not merely that the URL responds:
   \`https://{snapshotId}--main--{repoOrSite}--{org}.aem.reviews/{path}\`
   Use the resolved repository/site identifier; never include \`.html\` or the
   \`/.snapshots/{snapshotId}/\` source prefix in the review URL.
4. Return a short summary and a clickable review URL for each changed page:

   > Updated the snapshot with [brief description].
   > Review the changes: [Review page](https://{snapshotId}--main--{repoOrSite}--{org}.aem.reviews/{path})
   > The original DA source is unchanged; nothing was published.

Do not claim success until the saved source, successful snapshot preview,
manifest membership, and rendered review content have been checked. If access
or authentication prevents a check, state exactly what succeeded and what
remains unverified; label any returned link as unverified.

If snapshot operations are missing, permissions fail, or an older AEM MCP
deployment returns \`403\` with "MCP server is restricted", report the specific
blocker. Do not bypass restrictions, switch hosts speculatively, write to the
original, or claim a snapshot was created. Preserve any completed snapshot
work and report its id if a later step fails.

This skill returns text and review links only. It does not emit A2UI controls,
install or modify an extension, publish a snapshot, or copy snapshot edits
back into original DA source.
`;
