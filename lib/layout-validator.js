'use strict';

/**
 * layout-validator.js: checks a layout before it is published or printed.
 *
 * Messages are read by the people who design templates, in the designer and in the API
 * answer. They name sections the way the designer does and say what to do about it.
 */

const { isValidPath } = require('./binding-resolver');
const { SETTABLE_PROPS } = require('./element-rules');
const { fieldsOf, isField } = require('./text-fields');

const WINDOW_TYPES = ['HEADER', 'TABLE', 'TOTALS', 'FOOTER', 'SUBFORM', 'FREE_SECTION'];
// Retired types still accepted so pre-existing templates validate; they render as a
// generic free section (they never had special rendering).
const LEGACY_WINDOW_TYPES = ['ADDRESS', 'METADATA'];
const ACCEPTED_WINDOW_TYPES = [...WINDOW_TYPES, ...LEGACY_WINDOW_TYPES];
const ELEMENT_TYPES = ['TEXT', 'IMAGE', 'LINE', 'TABLE', 'QR_CODE', 'BARCODE', 'PAGE_NUMBER', 'RECTANGLE', 'CURRENT_DATE',
  // Phase 1 additions (styled shapes & blocks)
  'ELLIPSE', 'TRIANGLE', 'POLYGON', 'ARROW', 'DIVIDER', 'CALLOUT', 'WATERMARK', 'BACKGROUND', 'PAGE_BORDER', 'SIGNATURE', 'ICON'];

/** Portrait page sizes in points (72 pt = 1 inch). core/types.ts has the same list. */
const PAGE_FORMATS = {
  A3: [842, 1191], A4: [595, 842], A5: [420, 595], A6: [298, 420], B5: [499, 709],
  LETTER: [612, 792], LEGAL: [612, 1008], TABLOID: [792, 1224],
  DL: [312, 624], LABEL_100X150: [283, 425], LABEL_A7: [210, 298], CARD: [241, 156]
};
/** A page of its own size: page.format = 'CUSTOM' with page.width and page.height in points. */
const CUSTOM_MIN = 40, CUSTOM_MAX = 5000;
const customSide = (v) => typeof v === 'number' && Number.isFinite(v) && v >= CUSTOM_MIN && v <= CUSTOM_MAX;

function pageDimensions(page = {}) {
  const format = String(page.format || 'A4').toUpperCase();
  if (format === 'CUSTOM' && customSide(page.width) && customSide(page.height)) return { width: page.width, height: page.height };
  const [width, height] = PAGE_FORMATS[format] || PAGE_FORMATS.A4;
  return String(page.orientation || 'portrait').toLowerCase() === 'landscape' ? { width: height, height: width } : { width, height };
}

function isNonNegativeNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Checks a layout object.
 * @returns {{valid: boolean, errors: Array<{code: string, message: string, windowId?: string, elementId?: string}>}}
 */
function validateLayout(layout) {
  const errors = [];
  const add = (message, windowId, elementId) => errors.push({ code: 'INVALID_LAYOUT_JSON', message, windowId, elementId });
  const result = () => ({ valid: errors.length === 0, errors });

  if (!isObject(layout)) { add('The layout is not a JSON object.'); return result(); }

  // page
  if (!isObject(layout.page)) add("The layout has no 'page'.");
  else if (!layout.page.format) add("The page has no format, for example 'A4'.");
  else {
    const format = String(layout.page.format).toUpperCase();
    if (format === 'CUSTOM') {
      if (!customSide(layout.page.width) || !customSide(layout.page.height)) add(`A page of its own size needs a width and a height between ${CUSTOM_MIN} and ${CUSTOM_MAX} pt.`);
    } else if (!PAGE_FORMATS[format]) add(`The page format '${layout.page.format}' is unknown. Possible: ${Object.keys(PAGE_FORMATS).join(', ')} or CUSTOM.`);
  }

  // theme: { colors: { name: '#hex' } }
  const colors = isObject(layout.theme) && isObject(layout.theme.colors) ? layout.theme.colors : {};
  if (layout.theme !== undefined && (!isObject(layout.theme) || (layout.theme.colors !== undefined && !isObject(layout.theme.colors)))) {
    add("'theme' must look like { \"colors\": { \"primary\": \"#2563EB\" } }.");
  }
  for (const [name, value] of Object.entries(colors)) if (typeof value !== 'string') add(`The theme color "${name}" is not a color.`);
  /** A "@name" color needs a theme color of that name. */
  const checkColor = (value, where, windowId, elementId) => {
    if (typeof value === 'string' && value.startsWith('@') && colors[value.slice(1)] === undefined) {
      add(`${where} uses the theme color "${value.slice(1)}", which does not exist. Choose another color or add it to the theme.`, windowId, elementId);
    }
  };

  if (layout.metadata !== undefined && !isObject(layout.metadata)) add("'metadata' must be an object with title, author, subject and keywords.");
  if (layout.output !== undefined && !isObject(layout.output)) add("'output' must be an object, for example { \"pdfA\": true }.");
  if (layout.fonts !== undefined) {
    if (!Array.isArray(layout.fonts)) add("'fonts' must be a list of { name, assetId }.");
    else layout.fonts.forEach((f, i) => { if (!f || typeof f.name !== 'string' || !f.name || typeof f.assetId !== 'string' || !f.assetId) add(`Font ${i + 1} needs a name and an uploaded file.`); });
  }

  if (!Array.isArray(layout.windows) || !layout.windows.length) { add('The page is still empty. Put at least one element on it.'); return result(); }

  const { height: pageHeight, width: pageWidth } = pageDimensions(layout.page || {});
  const pageCount = Number.isInteger(layout.pageCount) && layout.pageCount > 0 ? layout.pageCount : 1;
  if (layout.pageCount !== undefined && (!Number.isInteger(layout.pageCount) || layout.pageCount < 1 || layout.pageCount > 20)) add('A template can have between 1 and 20 pages.');

  /** rules: [{ when, set }] of a section or element */
  const checkRules = (rules, owner, windowId, elementId) => {
    if (rules === undefined) return;
    if (!Array.isArray(rules)) { add(`${owner}: 'rules' must be a list of { when, set }.`, windowId, elementId); return; }
    rules.forEach((rule, i) => {
      if (!isObject(rule) || !isObject(rule.set) || (rule.when !== undefined && typeof rule.when !== 'string')) {
        add(`${owner}: rule ${i + 1} needs a condition and the values it sets.`, windowId, elementId);
        return;
      }
      for (const [k, v] of Object.entries(rule.set)) {
        if (!SETTABLE_PROPS.has(k)) add(`${owner}: rule ${i + 1} cannot set "${k}". Possible: ${[...SETTABLE_PROPS].join(', ')}.`, windowId, elementId);
        else if (['color', 'fill', 'borderColor', 'background'].includes(k)) checkColor(v, `${owner}, rule ${i + 1},`, windowId, elementId);
      }
    });
  };

  const ids = new Set();
  layout.windows.forEach((win, index) => {
    if (!isObject(win)) { add(`Section ${index + 1} is not an object.`); return; }
    const ref = win.name && win.name !== win.id ? `Section "${win.name}"` : `Section ${win.id || index + 1}`;
    const say = (message, elementId) => add(message, win.id, elementId);

    if (!win.id) say(`${ref} has no ID.`);
    else if (ids.has(win.id)) say(`Two sections have the ID "${win.id}". Every section needs its own.`);
    ids.add(win.id);
    if (!ACCEPTED_WINDOW_TYPES.includes(win.type)) say(win.type ? `${ref} has the unknown type '${win.type}'. Possible: ${WINDOW_TYPES.join(', ')}.` : `${ref} has no type.`);
    if (win.page !== undefined && (!Number.isInteger(win.page) || win.page < 1 || win.page > pageCount)) say(`${ref} is on page ${win.page}, but the template has only ${pageCount} page${pageCount === 1 ? '' : 's'}.`);
    if (['x', 'y', 'width', 'height'].some((k) => !isNonNegativeNumber(win[k]))) say(`${ref} has no complete position and size.`);
    else {
      // one point of tolerance: millimetres do not always add up to whole points
      if (win.x + win.width > pageWidth + 1) say(`${ref} reaches beyond the right edge of the page. Move it or make it narrower.`);
      if (win.type === 'FOOTER' && win.y + win.height > pageHeight + 1) say(`${ref} reaches beyond the lower edge of the page. Move it up or make it smaller.`);
    }

    if (win.type === 'TABLE') {
      if (!win.binding) say(`${ref} has no list. Choose the list of your data that gives the rows.`);
      else if (!isValidPath(win.binding)) say(`${ref}: "${win.binding}" is not a valid field name.`);
      if (!Array.isArray(win.columns) || !win.columns.length) say(`${ref} has no columns.`);
      else win.columns.forEach((col, i) => {
        const name = `${ref}, column ${i + 1}${col && col.label ? ` ("${col.label}")` : ''}`;
        if (!isObject(col) || !col.binding) { say(`${name}: no field selected.`); return; }
        if (!isValidPath(col.binding)) say(`${name}: "${col.binding}" is not a valid field name.`);
        for (const c of [col.color]) checkColor(c, name, win.id);
        if (col.subtable === undefined) return;
        if (!isObject(col.subtable) || !Array.isArray(col.subtable.columns) || !col.subtable.columns.length) { say(`${name}: the nested table has no columns.`); return; }
        col.subtable.columns.forEach((sc, k) => {
          if (!isObject(sc) || !sc.binding) say(`${name}: nested column ${k + 1} has no field.`);
          else if (!isValidPath(sc.binding)) say(`${name}: "${sc.binding}" is not a valid field name.`);
          if (sc && sc.subtable !== undefined) say(`${name}: a nested table cannot contain another one.`);
        });
      });
      for (const k of ['stripe', 'headerFill', 'headerColor', 'headerLineColor', 'lineColor', 'color', 'totalFill', 'totalColor']) checkColor((win.tableStyle || {})[k], ref, win.id);
      for (const r of Array.isArray(win.rowRules) ? win.rowRules : []) { checkColor(r && r.fill, ref, win.id); checkColor(r && r.color, ref, win.id); }
    }

    if (win.type === 'SUBFORM') {
      if (!win.binding) say(`${ref} has no list. Choose the list of your data it repeats for.`);
      else if (!isValidPath(win.binding)) say(`${ref}: "${win.binding}" is not a valid field name.`);
      const template = win.template || win.elements;
      if (!Array.isArray(template) || !template.length) say(`${ref} is empty. Put at least one element into it.`);
      if (win.itemHeight !== undefined && !(win.itemHeight > 4)) say(`${ref}: the height of one entry must be more than 4 pt.`);
      if (win.itemsPerRow !== undefined && !(Number.isInteger(win.itemsPerRow) && win.itemsPerRow >= 1 && win.itemsPerRow <= 12)) say(`${ref}: 1 to 12 entries can stand side by side.`);
      if (win.columnGap !== undefined && !isNonNegativeNumber(win.columnGap)) say(`${ref}: the distance between the entries must be a number.`);
    }

    for (const k of ['background', 'borderColor']) checkColor(win[k], ref, win.id);
    checkRules(win.rules, ref, win.id);

    const elementIds = new Set();
    for (const k of ['elements', 'template']) if (win[k] !== undefined && win[k] !== null && !Array.isArray(win[k])) say(`${ref}: '${k}' must be a list.`);
    const list = [win.type === 'SUBFORM' ? win.template : null, win.elements].find(Array.isArray) || [];
    list.forEach((el, n) => {
      if (!isObject(el)) { say(`${ref}: element ${n + 1} is not an object.`); return; }
      const name = `${ref}, element "${el.name || el.id || n + 1}"`;
      const tell = (message) => say(message, el.id);
      if (!el.id) tell(`${name} has no ID.`);
      else if (elementIds.has(el.id)) tell(`${ref} contains the element ID "${el.id}" twice.`);
      elementIds.add(el.id);
      if (!ELEMENT_TYPES.includes(el.type)) tell(el.type ? `${name} has the unknown type '${el.type}'. Possible: ${ELEMENT_TYPES.join(', ')}.` : `${name} has no type.`);
      if (el.binding && !isValidPath(el.binding)) tell(`${name}: "${el.binding}" is not a valid field name.`);
      if (!el.binding) for (const f of fieldsOf(el.text)) if (!isField(f.path)) tell(`${name}: {{${f.path}}} is not a valid field name.`);
      if (el.type === 'POLYGON' && el.sides !== undefined && !(Number.isInteger(el.sides) && el.sides >= 3)) tell(`${name} needs at least 3 corners.`);
      for (const k of ['color', 'fill', 'borderColor', 'accentColor', 'labelBackground', 'labelColor']) checkColor(el[k], name, win.id, el.id);
      if (isObject(el.fill) && Array.isArray(el.fill.stops)) for (const stop of el.fill.stops) checkColor(stop && stop.color, name, win.id, el.id);
      checkRules(el.rules, name, win.id, el.id);
    });
  });
  return result();
}

module.exports = { validateLayout, pageDimensions, WINDOW_TYPES, ELEMENT_TYPES, PAGE_FORMATS };
