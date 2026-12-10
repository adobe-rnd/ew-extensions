# Block editor extension

Edit a canvas block through a properties sidebar instead of changing its content
directly on the page. The extension follows the block containing your caret and
shows its configured fields, variant, images, and repeating items.

![Block editor sidebar showing block fields and image controls](docs/example.png)

Changes update the live canvas, including unsaved content, and use the editor's
normal undo/redo, collaboration, and autosave. Field labels come from your block
library, so authors see names such as **Title**, **Image**, and **Link** rather than
the underlying block structure.

## Installation

Add the following URL as a sidebar extension in the `library` sheet of your
organization or site configuration:

`https://main--ew-extensions--adobe-rnd.aem.live/tools/block-editor/block-editor.html`

Library sheet:
| title | path | format | experience | icon | ref
| --- | --- | --- | --- | --- | --- |
| Block Inspector | https://main--ew-extensions--adobe-rnd.aem.live/tools/block-editor/block-editor.html | | | | |


## Configs

Blocks must be part of the site's configured **Blocks** library. The extension
matches the selected block's name and variant to a library template, then uses
that template's `fields` metadata to label the sidebar controls.

Configure each variant separately, including the version without a variant.
Field definitions belong in the **library template document**, not in each page
that uses the block. Existing page content must have a compatible structure for
those fields to be editable.

The extension reads the **Blocks** library entry from site configuration.
For legacy sites, it also checks organization configuration; site entries take
precedence. Missing configurations (404) are skipped. A forbidden organization
configuration (403) is skipped too. A site 403 or any other configuration request
error stops loading.

The **Blocks** row path and the index's entry paths may be root-relative (such as
`/docs/library/blocks.json`), `https://content.da.live/{org}/{site}/...`, or
`https://{ref}--{site}--{org}.aem.page|live/...` URLs. Like the canvas Blocks
library, they load from the DA source of that organization and site (root-relative
paths use the current ones), so a library copied between sites needs no path
changes. If the DA source does not exist, the extension fetches the URL directly
instead (`https://{ref}--{site}--{org}.aem.live/...` for root-relative paths).
Paths on other hosts are fetched directly, without credentials. Protocol- and
document-relative paths (such as `//library.example.com/...` or `./cards`) resolve
against the extension page and are fetched directly too.

Template images from DA sources resolve against the DA content host stored with
the image (`content.da.live` or `stage-content.da.live`). Media bus images
(`./media_...`) stay unchanged when the template belongs to the current site;
from another site they load from `https://{ref}--{site}--{org}.aem.page/`.

To use a different block library index, add a `library` parameter to the
extension URL:

`https://main--ew-extensions--adobe-rnd.aem.live/tools/block-editor/block-editor.html?library=https://main--site--org.aem.live/docs/library/blocks.json`

The parameter replaces the configured library. Use it to test a library before
you add it to the configuration.

### Duplicate templates

A library can contain the same block name and variant more than once. For
example, a group on one library page can contain a block that has its own page
elsewhere. The extension uses the first template whose fields metadata fits the
selected block. If no template fits, it uses the first template that has fields
metadata. If no template has fields metadata, it uses the first match.

Templates are ranked by how well their fields fit the selected block (for
repeating blocks, its first item): an exact fit, where every field is present and
of the same kind, beats a partial fit with [optional fields](#optional-fields)
missing, which beats a fit only by field position, which beats no fit. Among
equally good fits, the first template wins.

The extension rechecks the match when the selected block's structure changes,
even if its name, variant, and position stay the same. This includes a field
changing kind, such as text becoming a heading or a link. For repeating blocks,
the first item's structure determines the match. Ordinary content edits preserve
the match unless empty image spacers change field matching. Hidden `IGNORE`
fields still participate in template compatibility checks.

### Using AI

The easiest way to create field definitions is the **Generate fields** button:

1. Place the caret inside the block you want to configure.
2. Click **Generate fields** when the sidebar has no field definitions. This sends
   a request to the host's AI assistant with the selected block, variant, and
   library sources.
3. Review the assistant's proposed changes to the matching library document.
   The fields should describe the library template, not extra content added to
   the current page. Keep the template content and other metadata intact.
4. Save the library changes and click **Refresh** in the sidebar to reload them.
5. Repeat for every variant you want to support.

If existing metadata is invalid, the sidebar offers **Repair fields** instead.
Review the repair and refresh the library in the same way. AI generation requires
a host that supports sending prompts to its assistant; it does not generate
fields locally in the sidebar.

### Manually

In the library document, add a `fields` property to the block variant's
**Library Metadata** table. Its value must be a nested table with:

- A first row containing a single cell titled **Fields**, spanning the table's
  columns.
- Content rows that mirror the library block's content rows, with the same cell
  order and spans. Do not copy the block name/variant header as a content row.
- One paragraph per field label inside each cell, in the same order as the
  content it describes. Multiple fields in one cell need multiple paragraphs,
  not additional table rows.

For example, here's a hero block configuration:

![Example of manually configured fields metadata](docs/manual-fields.png)

Count each heading, paragraph, image/picture, or whole list as one field.
Inline formatting and links do not need additional labels. For blockquotes,
label the text blocks inside the quote rather than the wrapper. Empty spacer
paragraphs around image-only content do not need labels.

Images inserted from AEM Assets as link-images (a link to the asset URL edited
as an image, with its alt text in the link title) count as images.

Use **IGNORE** as a label to hide a field while keeping its position. For example,
in a key/value row containing `Color` and `Green`, label the key cell `IGNORE`
and the value cell `Color`. Do not remove the hidden field's position from the
metadata, or later labels will no longer match the template.

### Optional fields

A cell may contain only some of the fields its template defines, as long as they
appear in the template's order. The extension matches them to the template's
fields by kind: image, list, heading, link, or other text. For example, with
template fields **Heading**, **Subheading**, and **CTA**, a cell containing only a
heading and a link shows **Heading** and **CTA** with their content, and shows
**Subheading** as an empty field like any other.

Fill in a missing field to add it: type text or a link (text or URL), upload an
image, or add the first list item. The field is inserted at its position in the
cell, using the library template's markup with your value instead of the
template's sample content. A field that is quoted in the template is added inside
a blockquote, joining an adjacent one or creating it; a field that is not quoted
is added outside blockquotes, splitting one if needed. A link added with only a
URL uses the URL as its text. Leaving a missing field empty changes nothing. An
empty cell shows all of its template's fields empty, unless the template cell
holds bare text without a paragraph.

A missing field can be added only where the cell's fields would still match the
same template fields afterwards. With template fields **Heading** (`h2`),
**Subheading** (`h3`), and **CTA**, a cell containing only the CTA cannot take a
subheading first, because a lone heading before the CTA matches **Heading**.
Such a field is shown with its label but disabled; fill in **Heading** first and
**Subheading** becomes editable.

Text typed into a missing field is kept as a draft, like edits to other fields,
while the canvas updates. If someone else adds that field, or the item changes,
before your text is saved, your text is not written over theirs: the sidebar
reports the conflict and keeps your draft until you discard it. This includes
blocks of the same name being swapped or replaced while the selection stays in
place.

Clearing a text or link field removes its element from the cell, so no empty
heading or paragraph remains, when the field is optional there: the cell's
remaining fields must still match the same template fields after the removal. The
field is then shown empty again. Otherwise, such as when removing the field would
shift later fields to other labels, clearing leaves an empty element. A link is
removed only when both its **URL** and **Display text** are empty. Inserting a
missing link by its **URL** alone uses the URL as its display text.
If you type into the field again before the removal is saved, your new text is
saved instead; if you type while the removal is being saved, your text is kept
as a draft of the now missing field. Text typed meanwhile into later fields of
the same cell stays with those fields. If a collaborator reorders or replaces
same-name blocks while the removal is saved, such drafts are reported as a
conflict instead.

When a cell has as many fields as the template, fields are matched by position,
as before. If a cell's content cannot be matched in order, its fields are shown
as not matching the block structure. Content beyond the template's fields is not
shown.

### Repeating items

For blocks such as Cards where each content row is a repeating item, add an entry
to the block library index's `editor` sheet:

| block | property |
| --- | --- |
| cards | multi |

Use the block's base name, without its variant. Repetition is determined by this
configuration, not by the block name or by similar-looking rows.

For a `multi` block, the fields table must contain **exactly two rows**: the
**Fields** header and one row describing the first item's cells and fields.
Every item reuses that schema, even if the library template contains several
sample items. The first item also supplies the template for adding new items.
When duplicate templates exist, **Add item** uses the same selected template as
its fields. Adding items is unavailable while that template loads.

Without `multi` configuration, field metadata must describe **all** content rows
in the library template. A list inside a cell is still one field; it is not the
same as a repeating block item.

### Dropdown options

For simple key/value rows, you can provide predefined choices through the block
library index's `options` sheet:

| blocks | key | values |
| --- | --- | --- |
| hero | Color | Green=green\|Blue=blue\|Purple=purple |

`blocks` is a comma-separated list of block names, or `all` for shared options.
`key` matches the key in the block's key/value row. Separate choices with `|`;
`Label=value` provides a display label and a stored value. If `=value` is omitted,
the label itself is stored. These options are separate from the field labels in
Library Metadata.

## Using the sidebar

Place the caret anywhere inside a block; selecting text is unnecessary. Moving
to another block updates the sidebar, and moving outside all blocks clears it.

| Task | How |
| --- | --- |
| Edit text or links | Change the field and move focus away to apply it. A link shows its **URL** and **Display text** under the field's label, like the canvas's **Edit link** dialog. Each changes only its own part of the link; clearing **Display text** makes the link show its URL, as the dialog does. |
| Change a configured value | Select an option from its dropdown. |
| Change the variant | Use **Variant** to apply a variant available in the library. This changes the block's variant classes, not its content template. |
| Replace the block | Click the block name to open the canvas's existing **Blocks** library and choose a replacement template. |
| Edit repeating items | Expand an item to show its fields. Use **Add item** or its delete button to change the item count. |
| Reorder repeating items | Drag an item by its header, or focus the item and press **Alt+ArrowUp** / **Alt+ArrowDown**. |
| Edit lists | Change individual items, or use the list controls to add, delete, and reorder them. |
| Replace an image | Click **Replace image** and choose a PNG, JPEG, GIF, or SVG file up to 20 MB. |
| Add or remove an optional field | Fill in its empty field to add it, or clear it to remove it. See [Optional fields](#optional-fields). |

Image uploads are stored with a unique filename in the document's media folder,
so replacing an image does not overwrite an asset used elsewhere. Existing alt
text and enclosing links are preserved. AEM Assets browsing is not supported.

AEM Assets and Dynamic Media images stored as link-images show a preview from
their asset URL. **Replace image** on a linked AEM Assets image uploads the
chosen file and replaces the link with a regular image, keeping its alt text, so
the image is no longer delivered from AEM Assets; a short note under the button
says so. Choosing an AEM asset from the
sidebar is not supported yet.

There is no separate sidebar save step. Changes enter the live editor and follow
its normal autosave; a successful sidebar update is not a separate confirmation
that durable saving has finished.

## Troubleshooting and limitations

| Symptom | What to check |
| --- | --- |
| No fields appear | Place the caret inside a block, check that its exact variant is in the Blocks library, and add its fields metadata. |
| **Generate fields** or **Repair fields** appears | The selected template has missing or invalid field metadata. Generate or repair it, save the library document, then click **Refresh**. |
| A field does not match the selected block structure | Compare the page block with its library template and check the metadata's row, cell, and field counts. Incompatible fields are not editable. |
| A field is read-only | Check document permissions and content structure. Complex rich/nested markup, mixed text/image fields, and fields with multiple images are not editable through the sidebar. |
| A library template cannot load | Check its library entry and document availability, then click **Retry loading library**. Other successfully loaded templates remain usable. |
| An edit conflicts with a canvas update | Review the latest canvas content. **Discard drafts** clears pending text edits and returns to the latest live values without reloading the document. |

Edits are checked against the captured document and selected block before being
applied. If the selection moves or the document changes while you are editing,
the extension rejects the stale operation rather than overwriting newer content.
Failed updates are not automatically retried.

Avoid switching blocks while an image upload is in progress. If the document or
selection changes, the image replacement is rejected; an already-uploaded file
may remain unused in the media folder.

Same-site links show root-relative URLs (such as `/racing/camry`) in **URL**
because the canvas delivers them to extensions that way.
