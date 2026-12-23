// Helpers for the Block Editor's config load. Everything comes in as arguments: the component decides when a
// load is current and publishes its results.
import { resolveModelFields } from './document.js';
import { isMultiBlockConfigured } from './fields.js';
import { loadBlockLibrary } from './library.js';
import { richtextSettings, withLinkTypes, withPreview } from './rich-config.js';
import { loadSettings } from './settings.js';

/** The site's sources a block's fields are read from, once its model has loaded. */
export const loadConfigSources = async ({
  org, site, name, codeOrigin,
}) => {
  const [library, settings] = await Promise.all([loadBlockLibrary(org, site), loadSettings(codeOrigin)]);
  return [isMultiBlockConfigured(library.editor, name), library, library.options, settings];
};

/**
 * The site's rich text settings. A model's rich fields also get the preview stylesheet, which `loadSheet` starts
 * loading without anyone waiting for it.
 */
export const siteRichConfig = (settings, model, loadSheet) => {
  const site = withLinkTypes(richtextSettings(settings), settings);
  return model ? withPreview(site, loadSheet) : site;
};

/** A model's rich cells. They compare as one field, so saving rich text is not a structure change. */
export const modelRichCells = (snapshot, model, multi) => resolveModelFields(snapshot, model, { multi })
  .filter((field) => field.type === 'richtext' && field.target)
  .map(({ target }) => ({
    type: 'richtext', rowIndex: target.rowIndex, cellIndex: target.cellIndex, multi,
  }));

/**
 * What Generate fields tells the assistant about the block. A fallback example only has some of the selected
 * tokens, so it is never a Repair target.
 */
export const generateContext = ({
  org, site, name, variant, multi, match, ext,
}) => {
  const { fallback } = match ?? {};
  return {
    org,
    site,
    name,
    variant,
    multi,
    templateRowCount: match && !fallback ? match.template.rows.length : null,
    librarySources: ext?.sources ?? [],
    blockPath: fallback ? undefined : match?.path,
  };
};
