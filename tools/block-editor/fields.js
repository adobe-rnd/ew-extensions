export const normalizeBlockName = (name) => (name || '').toLowerCase().replace(/[\s_-]+/g, ' ').trim();
export const normalizeVariant = (value) => (value || '').split(',').map(normalizeBlockName).sort().join(',');
export const normalizeForSlashMenu = (value) => value?.toLowerCase().trim().replace(/\s+/g, '-');
export const targetKey = (target) => JSON.stringify(target);
export const sameTarget = (a, b) => !!a && !!b && a.attribute === b.attribute && a.index === b.index;

const absoluteUrl = (value) => {
  if (!/^https?:\/\//i.test(value)) return null;
  try { return new URL(value); } catch { return null; }
};
const urlPath = (url) => `${url.pathname}${url.search}${url.hash}`;
const aemSite = (url) => url.hostname.match(/^([^.]+--[^.]+--[^.]+)\.aem\.(?:page|live)$/i)?.[1].toLowerCase();

export function isSameUrl(text, href) {
  const value = (text ?? '').trim();
  const link = (href ?? '').trim();
  if (!value || !link) return false;
  if (value === link) return true;
  const textUrl = absoluteUrl(value);
  if (!textUrl) return false;
  if (/^\/(?!\/)/.test(link)) return urlPath(textUrl) === link;
  const hrefUrl = absoluteUrl(link);
  if (!hrefUrl || urlPath(textUrl) !== urlPath(hrefUrl)) return false;
  const site = aemSite(textUrl);
  return textUrl.host === hrefUrl.host || (!!site && site === aemSite(hrefUrl));
}

export function urlName(href) {
  let url;
  try { url = new URL(href, 'https://example.invalid/'); } catch { return ''; }
  const segment = url.pathname.split('/').filter(Boolean).pop() || '';
  try { return decodeURIComponent(segment); } catch { return segment; }
}

export function matchFieldCount(fields, count, { subset = false, imageOnly = false } = {}) {
  const content = fields.filter((field) => field.type !== 'text' || field.value);
  const images = content.length > 0 && content.every((field) => field.type === 'image');
  if (subset && imageOnly && images && content.length <= count) return content;
  if (fields.length === count) return fields;
  const fits = content.length === count || (subset && content.length > 0 && content.length < count);
  return fits && images ? content : fields;
}

export const fieldSignature = (field) => (field?.type === 'text' ? [
  'text',
  ...(/^H[1-6]$/.test(field.tagName || '') ? ['heading'] : []),
  ...(field.href !== undefined ? ['link'] : []),
].join(':') : field?.type);

const isBareCell = (field) => /^T[DH]$/.test(field.tagName || '');

function alignFields(fields, signatures) {
  const aligned = [];
  let next = 0;
  const complete = fields.every((field) => {
    while (next < signatures.length && signatures[next] !== fieldSignature(field)) next += 1;
    if (next === signatures.length) return false;
    aligned[next] = field;
    next += 1;
    return true;
  });
  return complete ? aligned : null;
}

function isRemovable(field, fields, aligned, signatures) {
  if (!field?.target || field.type !== 'text' || isBareCell(field) || !signatures) return false;
  if (!aligned && fields.length !== signatures.length) return false;
  const slots = aligned || fields;
  const remaining = fields.filter((entry) => entry !== field);
  const next = alignFields(remaining, signatures);
  return !!next && remaining.every((entry) => next.indexOf(entry) === slots.indexOf(entry));
}

function insertionPoint(aligned, fieldIndex, rowIndex, cellIndex) {
  const before = aligned.slice(0, fieldIndex).filter(Boolean).pop();
  const after = aligned.slice(fieldIndex + 1).find(Boolean);
  const neighbour = before || after;
  if (neighbour && !neighbour.target) return undefined;
  return {
    rowIndex,
    cellIndex,
    fieldIndex: neighbour ? neighbour.target.fieldIndex : 0,
    position: (before && 'after') || (after && 'before') || 'append',
  };
}

export function blockFieldStructure(block, { multi = false } = {}) {
  const rows = block?.rows || [];
  return JSON.stringify((multi ? rows.slice(0, 1) : rows).map((row) => row.cells.map((cell) => {
    const signatures = cell.fields.map(fieldSignature);
    const images = cell.fields.filter((field) => field.type === 'image').length;
    return [signatures, images ? matchFieldCount(cell.fields, images).map(fieldSignature) : null];
  })));
}

export function buildBlockFieldDefinitions(match, { multi = false, includeIgnored = false } = {}) {
  if (!match || !('fields' in match.item)) return [];
  const { item, template } = match;
  const rows = item.fields?.rows;
  if (!rows || rows[0]?.cells.length !== 1 || rows[0].textContent.trim().toLowerCase() !== 'fields') {
    throw new Error('Block fields metadata must be a table with a Fields header.');
  }
  if (rows.length !== (multi ? 2 : template.rows.length + 1) || (multi && !template.rows.length)) {
    throw new Error(multi
      ? `Multi-item block fields metadata rows must contain exactly two rows: a Fields header and one shared first-item row. The library's ${template.rows.length} sample items do not need separate metadata rows, and a first template item must exist.`
      : 'Block fields metadata rows do not match the library template.');
  }
  const definitions = [];
  [...rows].slice(1).forEach((row, rowIndex) => {
    const templateRow = template.rows[rowIndex];
    if (row.cells.length !== templateRow.cells.length) {
      throw new Error('Block fields metadata cells do not match the library template.');
    }
    [...row.cells].forEach((cell, cellIndex) => {
      const labels = cell.children.length
        ? [...cell.children].map((el) => el.textContent.trim()) : [cell.textContent.trim()];
      const fields = matchFieldCount(templateRow.cells[cellIndex].fields, labels.length);
      if (labels.length !== fields.length) throw new Error('Block field names do not match the library template content.');
      labels.forEach((label, fieldIndex) => {
        if (!includeIgnored && (!label || label.toUpperCase() === 'IGNORE')) return;
        definitions.push({
          key: `${rowIndex}-${cellIndex}-${fieldIndex}`,
          label,
          rowIndex,
          cellIndex,
          fieldIndex,
          type: fields[fieldIndex].type,
          signature: fieldSignature(fields[fieldIndex]),
          templateTagName: fields[fieldIndex].tagName,
          cellSignatures: fields.map(fieldSignature),
          templateTarget: fields[fieldIndex].target,
          multiline: fields[fieldIndex].multiline,
          itemMultiline: fields[fieldIndex].items?.map((entry) => entry.multiline),
          multi,
          rowCount: template.rows.length,
          cellCount: templateRow.cells.length,
          fieldCount: fields.length,
        });
      });
    });
  });
  return definitions;
}

function cellSlots(content, definition) {
  const emptyCell = content.length === 1 && isBareCell(content[0]) && !content[0].value.trim()
    && !isBareCell({ tagName: definition.templateTagName });
  const imageOnly = !!definition.cellSignatures?.every((signature) => signature === 'image');
  const fields = emptyCell ? [] : matchFieldCount(content, definition.fieldCount, { subset: true, imageOnly });
  return { emptyCell, fields };
}

function alignSlots(fields, definition) {
  return definition.cellSignatures && fields.length < definition.fieldCount
    ? alignFields(fields, definition.cellSignatures) : null;
}

function keepsSlots(content, definition, aligned, insert) {
  const [type, ...kinds] = (definition.signature || definition.type).split(':');
  const added = {
    type,
    value: 'value',
    tagName: definition.templateTagName,
    ...(kinds.includes('link') ? { href: '' } : {}),
  };
  const { emptyCell } = cellSlots(content, definition);
  const next = emptyCell ? [] : [...content];
  const neighbour = next.findIndex((entry) => entry.target?.fieldIndex === insert.fieldIndex);
  if (insert.position === 'append' || neighbour < 0) next.push(added);
  else next.splice(neighbour + (insert.position === 'after' ? 1 : 0), 0, added);
  const { fields } = cellSlots(next, definition);
  const slots = alignSlots(fields, definition) || fields;
  return slots.indexOf(added) === definition.fieldIndex
    && aligned.every((entry, index) => !entry || slots.indexOf(entry) === index);
}

export function resolveBlockFields(block, definitions, { itemIndex = 0 } = {}) {
  if (!block) return [];
  return definitions.map((definition) => {
    const rowIndex = definition.multi ? itemIndex : definition.rowIndex;
    const slot = `${targetKey(block.target)}:${rowIndex}-${definition.key}`;
    const row = block.rows[rowIndex];
    const cell = row?.cells[definition.cellIndex];
    const content = cell?.fields || [];
    const { fields } = cellSlots(content, definition);
    const shape = (definition.multi || block.rows.length === definition.rowCount)
      && row?.cells.length === definition.cellCount;
    const aligned = shape ? alignSlots(fields, definition) : null;
    const field = aligned ? aligned[definition.fieldIndex] : fields[definition.fieldIndex];
    if (aligned && !field) {
      const insert = insertionPoint(aligned, definition.fieldIndex, rowIndex, definition.cellIndex);
      return {
        ...definition,
        value: '',
        ...(definition.signature?.endsWith(':link') ? { href: '' } : {}),
        readOnly: false,
        absent: true,
        key: slot,
        slot,
        target: null,
        insert: insert && keepsSlots(content, definition, aligned, insert) ? insert : undefined,
        itemIndex: definition.multi ? itemIndex : undefined,
        items: [],
        error: '',
      };
    }
    const matches = shape && (aligned || fields.length >= definition.fieldCount)
      && field?.type === definition.type;
    return {
      ...definition,
      ...(matches ? field : { value: '', readOnly: true }),
      key: matches && field.target ? targetKey(field.target) : slot,
      slot,
      target: matches ? field.target : null,
      removable: matches && !isBareCell({ tagName: definition.templateTagName })
        && isRemovable(field, fields, aligned, definition.cellSignatures),
      itemIndex: definition.multi ? itemIndex : undefined,
      multiline: definition.multiline || field?.multiline,
      items: matches && field.type === 'list' ? (field.items || []).map((entry, index) => ({
        ...entry,
        key: entry.target ? targetKey(entry.target) : `${rowIndex}-${definition.key}-item-${index}`,
        label: `Item ${index + 1}`,
        multiline: entry.multiline || definition.itemMultiline?.[index] || definition.itemMultiline?.[0],
      })) : [],
      error: matches ? '' : 'This field does not match the selected block structure.',
    };
  });
}

export function isMultiBlockConfigured(rows, name) {
  return (rows || []).some((row) => normalizeBlockName(row.block) === normalizeBlockName(name)
    && row.property?.toLowerCase().trim() === 'multi');
}

export function processBlockOptions(data) {
  const map = new Map();
  (data || []).forEach((row) => {
    if (!row.blocks || !row.key || !row.values) return;
    const values = row.values.split('|').map((entry) => {
      const [title, value] = entry.split('=').map((part) => part.trim());
      return { title, value: value || title };
    });
    row.blocks.split(',').forEach((name) => {
      const key = normalizeForSlashMenu(name);
      if (!map.has(key)) map.set(key, new Map());
      map.get(key).set(normalizeForSlashMenu(row.key), values);
    });
  });
  map.forEach((options, name) => {
    if (name !== 'all') {
      map.get('all')?.forEach((values, key) => {
        if (!options.has(key)) options.set(key, values);
      });
    }
  });
  const get = map.get.bind(map);
  map.get = (name) => get(normalizeForSlashMenu(name)) || get('all');
  return map;
}

const fieldLayout = (field) => [field.type, field.tagName, field.href !== undefined];
const cellLayout = (cell) => [cell.colspan, cell.rowspan, cell.fields.map(fieldLayout)];
const rowLayout = (row) => row.cells.map(cellLayout);
const blockLayout = (block) => [block.name, block.variant, block.rows.map(rowLayout)];
const blockIdentity = (block) => [block.name, block.variant];

function fieldContent(field, edit) {
  const value = edit && targetKey(field.target) === targetKey(edit.target)
    ? { ...field, [edit.property]: edit.value } : field;
  return [fieldLayout(value), value.value, value.href, value.items?.map((item) => fieldContent(item, edit))];
}
const cellContent = (cell, edit) => cell.fields.map((field) => fieldContent(field, edit));
const rowContent = (row, edit) => [row.key, row.cells.map((cell) => cellContent(cell, edit))];
const blockContent = (block, edit) => [
  blockLayout(block), block.rows.map((row) => rowContent(row, edit)),
];

function samePosition(before, after, index, layout, content, edit) {
  if (before.length !== after.length || !before[index] || !after[index]) return false;
  if (before[index].key !== after[index].key) return false;
  const shape = JSON.stringify(layout(before[index]));
  if (shape !== JSON.stringify(layout(after[index]))) return false;
  const previous = before.map((entry) => JSON.stringify(content(entry, edit)));
  const current = after.map((entry) => JSON.stringify(content(entry)));
  if (previous[index] === current[index]) return true;
  if (previous.some((value, i) => i !== index && value === current[index])
    || current.some((value, i) => i !== index && value === previous[index])) return false;
  // Without stable keys, several changed siblings of the same shape may have been reordered.
  return before[index].key !== undefined || before.filter((entry, i) => (
    JSON.stringify(layout(entry)) === shape && previous[i] !== current[i]
  )).length === 1;
}

function snapshotField(snapshot, target) {
  const block = snapshot?.blocks?.find((entry) => sameTarget(entry.target, target));
  const fields = block?.rows[target.rowIndex]?.cells[target.cellIndex]?.fields || [];
  return fields.flatMap((field) => [field, ...(field.items || [])])
    .find((field) => targetKey(field.target) === targetKey(target));
}

const slotKey = (field, property) => (field?.slot === undefined ? null : `slot:${field.slot}:${property}`);

function sameBlock(before, after, target) {
  if (!before?.blocks || !after?.blocks || before.documentId !== after.documentId) return -1;
  const index = before.blocks.findIndex((block) => sameTarget(block.target, target));
  if (index < 0 || index !== after.blocks.findIndex((block) => sameTarget(block.target, target))) return -1;
  return samePosition(before.blocks, after.blocks, index, blockIdentity, blockContent) ? index : -1;
}

function canIdentifyRow(before, after, target, rowIndex) {
  const index = sameBlock(before, after, target);
  return index >= 0
    && samePosition(before.blocks[index].rows, after.blocks[index].rows, rowIndex, rowLayout, rowContent);
}

const withoutField = (block, target) => ({
  ...block,
  rows: block.rows.map((row, rowIndex) => (rowIndex !== target.rowIndex ? row : {
    ...row,
    cells: row.cells.map((cell, cellIndex) => (cellIndex !== target.cellIndex ? cell : {
      ...cell,
      fields: cell.fields.filter((_, fieldIndex) => fieldIndex !== target.fieldIndex),
    })),
  })),
});

const bareCell = (cell) => cell.fields.length === 1 && cell.fields[0].type === 'text'
  && cell.fields[0].tagName === 'TD' && !cell.fields[0].value.trim();

const withoutBareCells = (block) => ({
  ...block,
  rows: block.rows.map((row) => ({
    ...row,
    cells: row.cells.map((cell) => (bareCell(cell) ? { ...cell, fields: [] } : cell)),
  })),
});

function removalRows(before, after, target) {
  if (!before?.blocks || !after?.blocks || before.documentId !== after.documentId
    || !sameTarget(after.selectedBlock, target)) return () => false;
  const index = before.blocks.findIndex((block) => sameTarget(block.target, target));
  if (index < 0 || index !== after.blocks.findIndex((block) => sameTarget(block.target, target))) return () => false;
  const expected = before.blocks.map((block, i) => withoutBareCells(i === index ? withoutField(block, target) : block));
  const actual = after.blocks.map(withoutBareCells);
  if (!samePosition(expected, actual, index, blockIdentity, blockContent)) return () => false;
  return (rowIndex) => samePosition(expected[index].rows, actual[index].rows, rowIndex, rowLayout, rowContent);
}

function canIdentifyField(before, after, target, edit) {
  if (!before?.blocks || !after?.blocks || before.documentId !== after.documentId
    || after.editable === false || !sameTarget(before.selectedBlock, target)
    || !sameTarget(after.selectedBlock, target)) return false;
  const index = before.blocks.findIndex((block) => sameTarget(block.target, target));
  if (index !== after.blocks.findIndex((block) => sameTarget(block.target, target))
    || !samePosition(before.blocks, after.blocks, index, blockLayout, blockContent, edit)) return false;
  const previous = before.blocks[index];
  const current = after.blocks[index];
  if (!samePosition(previous.rows, current.rows, target.rowIndex, rowLayout, rowContent, edit)) {
    return false;
  }
  const previousCells = previous.rows[target.rowIndex].cells;
  const currentCells = current.rows[target.rowIndex].cells;
  if (!samePosition(previousCells, currentCells, target.cellIndex, cellLayout, cellContent, edit)) {
    return false;
  }
  const previousFields = previousCells[target.cellIndex].fields;
  const currentFields = currentCells[target.cellIndex].fields;
  if (!samePosition(previousFields, currentFields, target.fieldIndex, fieldLayout, fieldContent, edit)) {
    return false;
  }
  return target.itemIndex === undefined || samePosition(
    previousFields[target.fieldIndex].items || [],
currentFields[target.fieldIndex].items || [],
target.itemIndex,
fieldLayout,
fieldContent,
edit,
  );
}

export class EditorSession {
  constructor() {
    this.snapshot = null;
    this.drafts = new Map();
  }

  receive(snapshot) {
    if (this.snapshot?.documentId !== snapshot.documentId) this.drafts.clear();
    this.snapshot = snapshot;
  }

  capture(target, snapshot = this.snapshot) {
    if (!snapshot || !target) return null;
    const { documentId, revision, liveBlockSignature } = snapshot;
    return {
      documentId,
      revision,
      target,
      ...(liveBlockSignature === undefined ? {} : { liveBlockSignature }),
    };
  }

  slotDraft(field, property) {
    const key = slotKey(field, property);
    return key && this.drafts.has(key) ? key : null;
  }

  _draftSlot(field, property, value) {
    const key = slotKey(field, property);
    if (!this.drafts.has(key)) {
      if (!value) return key;
      this.drafts.set(key, {
        ...this.capture(this.snapshot?.selectedBlock),
        snapshot: this.snapshot,
        slot: field.slot,
        rowIndex: field.itemIndex ?? field.rowIndex,
        property,
        base: '',
      });
    }
    this.drafts.get(key).value = value;
    return key;
  }

  _restructure(target, kept, move, special) {
    const entries = [...this.drafts].flatMap(([entry, pending]) => {
      const handled = special(entry, pending);
      if (handled) return handled;
      if (!kept(pending.target.rowIndex) || pending.snapshot === this.snapshot || !sameTarget(pending.target, target)
        || sameBlock(pending.snapshot, this.snapshot, target) < 0) return [[entry, pending]];
      if (pending.value === pending.base) return [];
      const next = move(pending.target);
      const current = snapshotField(this.snapshot, next);
      if (!current || current.readOnly || JSON.stringify(fieldLayout(current)) !== pending.layout
        || current[pending.property] !== pending.base) return [[entry, pending]];
      const moved = `${targetKey(next)}:${pending.property}`;
      Object.assign(pending, this.capture(next), { snapshot: this.snapshot }, moved === entry ? {} : { moved });
      return [[moved, pending]];
    });
    this.drafts.clear();
    entries.forEach(([entry, pending]) => this.drafts.set(entry, pending));
  }

  acknowledgeRemoval(key, field) {
    const { target, snapshot } = this.drafts.get(key);
    const kept = removalRows(snapshot, this.snapshot, target);
    const inCell = (entry) => entry.rowIndex === target.rowIndex && entry.cellIndex === target.cellIndex;
    const move = (entry) => (inCell(entry) && entry.fieldIndex > target.fieldIndex
      ? { ...entry, fieldIndex: entry.fieldIndex - 1 } : entry);
    this._restructure(target, kept, move, (entry, pending) => {
      if (pending.slot !== undefined) {
        if (kept(pending.rowIndex) && sameTarget(pending.target, target)
          && canIdentifyRow(pending.snapshot, snapshot, pending.target, pending.rowIndex)) {
          Object.assign(pending, this.capture(pending.target), { snapshot: this.snapshot });
        }
        return [[entry, pending]];
      }
      if (!sameTarget(pending.target, target) || !inCell(pending.target)
        || pending.target.fieldIndex !== target.fieldIndex) return null;
      if (!String(pending.value ?? '').trim() || (entry !== key && pending.value === pending.base)) return [];
      const moved = slotKey(field, pending.property);
      Object.assign(pending, this.capture(this.snapshot?.selectedBlock), {
        snapshot: kept(target.rowIndex) ? this.snapshot : pending.snapshot,
        slot: field.slot,
        rowIndex: field.itemIndex ?? field.rowIndex,
        base: '',
        layout: undefined,
        moved,
      });
      return [[moved, pending]];
    });
  }

  draft(field, property, value) {
    if (this.slotDraft(field, property) || (field.absent && slotKey(field, property))) {
      return this._draftSlot(field, property, value);
    }
    const key = `${targetKey(field.target)}:${property}`;
    if (!this.drafts.has(key)) {
      this.drafts.set(key, {
        ...this.capture(field.target),
        snapshot: this.snapshot,
        property,
        base: field[property],
        layout: JSON.stringify(fieldLayout(field)),
      });
    }
    this.drafts.get(key).value = value;
    return key;
  }

  value(field, property) {
    const slot = this.slotDraft(field, property);
    if (slot) return this.drafts.get(slot).value;
    return this.drafts.get(`${targetKey(field.target)}:${property}`)?.value ?? field[property];
  }

  slotCurrent(draft) {
    return !!this.snapshot && draft.documentId === this.snapshot.documentId
      && sameTarget(this.snapshot.selectedBlock, draft.target)
      && canIdentifyRow(draft.snapshot, this.snapshot, draft.target, draft.rowIndex);
  }

  acknowledgeInsert(key, before, field, property, value) {
    const draft = this.drafts.get(key);
    return !!draft && !(field?.type === 'text' && field[property] !== value)
      && this.acknowledgeInsertion(before, field, draft.target, (entry) => (entry === key ? value : undefined));
  }

  acknowledgeInsertion(before, field, block, own = () => undefined) {
    if (!field || field.absent || field.readOnly || !field.target || this.snapshot === before
      || !sameTarget(this.snapshot?.selectedBlock, block)
      || sameBlock(before, this.snapshot, field.target) < 0) return false;
    const { target } = field;
    const move = (entry) => (entry.rowIndex === target.rowIndex && entry.cellIndex === target.cellIndex
      && entry.fieldIndex >= target.fieldIndex ? { ...entry, fieldIndex: entry.fieldIndex + 1 } : entry);
    this._restructure(target, () => true, move, (entry, pending) => {
      if (pending.slot === undefined) return null;
      if (pending.slot !== field.slot) {
        if (sameTarget(pending.target, block)
          && canIdentifyRow(pending.snapshot, before, pending.target, pending.rowIndex)) {
          Object.assign(pending, this.capture(block), { snapshot: this.snapshot });
        }
        return [[entry, pending]];
      }
      const base = own(entry) ?? field[pending.property] ?? '';
      if (pending.value === base) return [];
      const moved = `${targetKey(target)}:${pending.property}`;
      Object.assign(pending, this.capture(target), {
        slot: undefined,
        rowIndex: undefined,
        snapshot: this.snapshot,
        base,
        layout: JSON.stringify(fieldLayout(field)),
        moved,
      });
      return [[moved, pending]];
    });
    return true;
  }

  _rebase(draft, edit) {
    const current = snapshotField(this.snapshot, draft.target);
    const unchanged = current
      ? !current.readOnly && JSON.stringify(fieldLayout(current)) === draft.layout
        && current[draft.property] === draft.base
        && canIdentifyField(draft.snapshot, this.snapshot, draft.target, edit)
      : this.snapshot === draft.snapshot && !this.snapshot?.blocks;
    if (unchanged) Object.assign(draft, this.capture(draft.target), { snapshot: this.snapshot });
    return unchanged;
  }

  edit(field, property, value) {
    const key = `${targetKey(field.target)}:${property}`;
    const draft = this.drafts.get(key);
    if (value === (draft?.base ?? field[property])) {
      if (!draft || draft.value === value) this.drafts.delete(key);
      return null;
    }
    if (!draft) return { key, request: this.capture(field.target), snapshot: this.snapshot };
    const unchanged = this._rebase(draft);
    return {
      key,
      draft,
      request: this.capture(draft.target, draft.snapshot),
      snapshot: draft.snapshot,
      conflict: !unchanged,
    };
  }

  acknowledge(edit, property, value) {
    const draft = this.drafts.get(edit.key);
    if (!draft || draft !== edit.draft) return false;
    const current = snapshotField(this.snapshot, draft.target);
    if (!current || current.readOnly || current[property] !== value
      || !canIdentifyField(edit.snapshot, this.snapshot, draft.target, {
        target: draft.target, property, value,
      })) return false;
    draft.base = value;
    Object.assign(draft, this.capture(draft.target), { snapshot: this.snapshot });
    if (draft.value === value) this.drafts.delete(edit.key);
    this.drafts.forEach((pending) => {
      if (pending === draft || pending.slot !== undefined) return;
      const ownEdit = pending.revision === edit.request.revision
        && pending.liveBlockSignature === edit.request.liveBlockSignature
        ? { target: draft.target, property, value } : undefined;
      this._rebase(pending, ownEdit);
    });
    return true;
  }
}
