// Asks the host's assistant to write the fields metadata for the selected block variant.
export const fieldsPrompt = (context, block) => {
  const library = context.librarySources.length
    ? context.librarySources.map((source) => `- ${source}`).join('\n')
    : 'No block library is configured. Resolve the blocks library for this organization/site first.';
  return `Generate sidebar field definitions for the currently selected block variant.

Selected block:
- Organization/site: ${context.org}/${context.site}
- Block name: ${context.name}
- Variant: ${context.variant || '(no variant)'}
- Exact block table header: ${block.name}${block.variant ? ` (${block.variant})` : ''}
- Multi-item block: ${context.multi ? 'yes' : 'no'}
- Block library type config: ${context.multi ? `block=${context.name}, property=multi` : 'not configured as multi'}
${context.multi ? `- Library template sample items: ${context.templateRowCount ?? '(not loaded; inspect the library)'}
` : `- Library template content rows: ${context.templateRowCount ?? '(not loaded; inspect the library)'}
`}- Matching block library document: ${context.blockPath || 'Locate it by following the library index entries below.'}

Configured block library index sources:
${library}

Block type rules (authoritative):
- ONLY the selected block's type configuration in the block library editor sheet determines whether it is multi-item. Never infer this from row count, similar-looking rows, the block name, or the presence of a list.
- If the block is NOT configured as multi, generate fields for ALL N content rows, even if those rows look like repeated cards. They are not sample items to skip.
- If the block IS configured as multi, generate fields for ONLY the FIRST content row, regardless of N. Only in this case are later library rows sample items sharing the first row's schema.
- The block name/variant header is not included in N.

${context.validationError ? `Existing fields metadata failed sidebar validation:
${context.validationError}
Inspect and repair ONLY this variant's invalid fields entry. Reuse appropriate existing labels, but correct its rows/cells to the schema rules below. Do not duplicate per-item metadata rows.

` : ''}Inspect the block library before generating anything:
1. Open the configured library index source(s) and follow the block's document path. If a matching library document is listed above, inspect that document.
2. Find ONLY the "${context.name}" variant "${context.variant || '(no variant)'}". Match the actual block table header or block CSS classes, not just a display heading.
3. Read that variant's template rows, cells, text elements, images, lists, and blockquotes. Generate fields from the LIBRARY TEMPLATE, not from extra content in the current page. If the exact variant cannot be found or the source cannot be read, explain what is missing rather than inventing a schema.
${context.multi ? '4. Inspect ONLY the first item row after the block header to define its shared field schema.' : '4. Its field schema must describe all of the library template content rows.'}

Fields metadata format:
- Each library variant can have a "fields" entry in its associated "library-metadata". The entry's value is a nested table.
- The nested table starts with a single header cell containing "fields". This is a header, not an editable field.
- ${context.multi ? 'For this multi-item block, the fields table must contain exactly two rows: the Fields header and ONE content row describing only the first item. That item row must have the same number and order of cells as the first library item row. Every repeating item reuses this schema; do not duplicate the metadata rows.' : 'Subsequent rows mirror the template\'s content rows in the same order, with the same number and order of cells.'} Do not add the block name/variant header as a content row.
- Inside each metadata cell, put one plain paragraph per field label, in the same order as the template content. Use meaningful names, not type declarations or dropdown choices.
- Count each heading/paragraph, image/picture, or whole list as one field. Headings and paragraphs are both text; inline formatting and links do not create extra labels. For blockquotes, label their text blocks, not the wrapper. Ignore empty spacer paragraphs around image-only content.
- A list needs one label for the whole list, not one label per item. Keep the template's cell order and spans; multiple fields in one cell need multiple label paragraphs in that cell, not separate table rows.
- Use the exact label IGNORE to hide a field without changing subsequent field positions. For a key/value row, label the key IGNORE if it should not be edited, and give the value a meaningful label. Hidden fields still occupy their original positions.

${context.multi ? `Illustrative HTML ONLY: a repeating Cards block with THREE sample items and ONE shared first-item schema. These are table-row items, not a list field.
<div class="cards">
  <div><div><picture><img src="/first.png" alt="First"></picture></div><div><h2>First title</h2><p>$39.99</p><p><a href="/first">Shop now</a></p></div></div>
  <div><div><picture><img src="/second.png" alt="Second"></picture></div><div><h2>Second title</h2><p>$249.99</p><p><a href="/second">Shop now</a></p></div></div>
  <div><div><picture><img src="/third.png" alt="Third"></picture></div><div><h2>Third title</h2><p>$14.99</p><p><a href="/third">Shop now</a></p></div></div>
</div>
<div class="library-metadata">
  <div><div><p>fields</p></div><div>
    <table><tbody>
      <tr><td colspan="2"><p>fields</p></td></tr>
      <tr><td><p>Image</p></td><td><p>Title</p><p>Price</p><p>Link</p></td></tr>
    </tbody></table>
  </div></div>
</div>
` : `Illustrative HTML ONLY: the non-repeating Everything Block and its corresponding library metadata.
<div class="everything-block">
  <div><div>
    <h1>Hello World</h1><p>Tagline</p><picture><img src="/example.png"></picture>
    <ul><li>List</li><li>Item 2</li><li>Item 3</li></ul>
    <blockquote><p>A quote</p></blockquote><p>A paragraph</p><p><a href="https://google.com">A link</a></p>
  </div></div>
  <div><div><p>Color</p></div><div><p>Green</p></div></div>
  <div><div><p>Left side</p></div><div><p>Right side</p></div></div>
</div>
<div class="library-metadata">
  <div><div><p>fields</p></div><div><table>
    <tr><td colspan="2"><p>fields</p></td></tr>
    <tr><td colspan="2"><p>title</p><p>tagline</p><p>image</p><p>list below image</p><p>quote</p><p>paragraph</p><p>link</p></td></tr>
    <tr><td><p>IGNORE</p></td><td><p>Color</p></td></tr>
    <tr><td><p>Left Column</p></td><td><p>Right Column</p></td></tr>
  </table></div></div>
</div>
`}
Adapt the rows, cells, and labels to the actual selected library variant; do not blindly copy this example. Add the generated fields table to that variant's existing library metadata, or create associated library metadata if absent. Fill an empty fields entry if one exists. Preserve description, search tags, other metadata, all template content, and all other variants. Do not replace the block or edit the current page to add this schema. ${context.validationError ? 'Repair the existing invalid fields entry identified above; do not overwrite valid fields in other variants.' : 'If nonempty fields already exist in the source, report them rather than overwriting them.'} Show the generated table and identify the exact library document and variant to which it belongs.`;
};
