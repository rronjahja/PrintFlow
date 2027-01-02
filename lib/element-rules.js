'use strict';

/**
 * Element render rules — conditional presence, placement and styling.
 *
 * Each element (and window) may carry a `rules` array:
 *
 *   "rules": [
 *     { "when": "invoice.type == 'CREDIT'", "set": { "color": "#c0392b", "text": "CREDIT NOTE" } },
 *     { "when": "total > 10000",            "set": { "bold": true, "fill": "@primary" } },
 *     { "when": "customer.vip",             "set": { "alignment": "center", "x": 40 } },
 *     { "when": "!customer.active",         "set": { "visible": false } },
 *     { "when": "logo.side == 'left'",      "set": { "x": 20 } },
 *     { "when": "logo.side == 'center'",    "set": { "x": "=(win.width - el.width) / 2" } }
 *   ]
 *
 * Semantics
 * ─────────
 * • Rules are evaluated **in order** and **cascade** (like CSS): every matching
 *   rule's `set` is merged onto the effective element, so a later rule overrides
 *   an earlier one (rules run top to bottom).
 * • `when` is a condition evaluated by the project's safe evaluator (expr.js).
 *   An empty/missing `when` is treated as always-true (a base override).
 *   A **broken** condition fails **closed** (the rule does not apply) — the
 *   opposite of `visibleIf`, which fails open so a typo never blanks a document.
 * • `set` values may themselves be computed: a string beginning with `=` is
 *   evaluated as an expression (e.g. "=upper(customer.name)", "=baseX + 20").
 * • Only an allow-listed set of properties may be set (SETTABLE_PROPS); unknown
 *   keys are ignored. `visible` is special and controls whether the element is
 *   drawn at all (it layers on top of `visibleIf`).
 *
 * Backward compatibility
 * ──────────────────────
 * Elements/windows without a `rules` array behave exactly as before — the
 * resolver returns the original object untouched and visibility is decided by
 * `visibleIf` alone. No template migration is required.
 *
 * Both the pdfkit and HTML renderers call resolveElement/resolveWindow so the
 * two backends stay in lock-step.
 */

const { evaluate, isVisible, truthy } = require('./expr');
const { DEFAULT_SOURCE } = require('./binding-resolver');

/** Properties a rule may set. Kept deliberately explicit for safety + validation. */
const SETTABLE_PROPS = new Set([
  'visible',
  // geometry / placement
  'x', 'y', 'width', 'height', 'alignment', 'rotation',
  // typography
  'fontSize', 'bold', 'italic', 'underline', 'strike', 'color', 'fontFamily',
  // box / shape
  'fill', 'opacity', 'borderColor', 'borderWidth', 'cornerRadius', 'background',
  // content / data
  'text', 'label', 'format', 'binding',
  // image
  'assetId', 'url', 'fit', 'icon',
  // line / divider
  'lineStyle', 'thickness'
]);

const NUMERIC_PROPS = new Set(['x', 'y', 'width', 'height', 'rotation', 'fontSize', 'opacity', 'borderWidth', 'cornerRadius', 'thickness']);
const BOOL_PROPS = new Set(['visible', 'bold', 'italic', 'underline', 'strike']);

const SOURCE_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** The default/primary scope of a runtime payload (mirrors the renderers' primaryOf). */
function primaryScope(data) {
  if (data && typeof data === 'object' && !Array.isArray(data) && data[DEFAULT_SOURCE] && typeof data[DEFAULT_SOURCE] === 'object') {
    return data[DEFAULT_SOURCE];
  }
  return data || {};
}

/** Splits a leading "source:" prefix off a condition / computed value (like stripVisSource). */
function splitCondSource(expr) {
  if (typeof expr !== 'string') return { source: DEFAULT_SOURCE, expr };
  const i = expr.indexOf(':');
  if (i > 0 && SOURCE_RE.test(expr.slice(0, i))) return { source: expr.slice(0, i), expr: expr.slice(i + 1) };
  return { source: DEFAULT_SOURCE, expr };
}

/** Picks the data scope for a named source, falling back to the primary payload. */
function scopeForSource(data, source) {
  if (source !== DEFAULT_SOURCE && data && typeof data === 'object' && !Array.isArray(data) && data[source] && typeof data[source] === 'object') {
    return data[source];
  }
  return primaryScope(data);
}

/** Evaluates a rule condition. Empty ⇒ true. Broken ⇒ false (fail closed). */
function evalCondition(cond, data) {
  if (cond === undefined || cond === null || String(cond).trim() === '') return true;
  const { source, expr } = splitCondSource(cond);
  try {
    return truthy(evaluate(expr, scopeForSource(data, source)));
  } catch {
    return false;
  }
}

/** Resolves a rule `set` value: "=expr" is evaluated, everything else is a literal. */
function evalSetValue(val, data) {
  if (typeof val === 'string' && val.startsWith('=')) {
    const { source, expr } = splitCondSource(val.slice(1));
    try {
      return evaluate(expr, scopeForSource(data, source));
    } catch {
      return undefined;
    }
  }
  return val;
}

/** Keeps only allow-listed keys, evaluates computed values, coerces numeric/bool types. */
function sanitizeSet(set, data) {
  if (!set || typeof set !== 'object' || Array.isArray(set)) return null;
  const out = {};
  for (const [k, raw] of Object.entries(set)) {
    if (!SETTABLE_PROPS.has(k)) continue;
    let v = evalSetValue(raw, data);
    if (v === undefined) continue;
    if (NUMERIC_PROPS.has(k)) {
      const n = Number(v);
      if (!Number.isFinite(n)) continue;
      v = n;
    } else if (BOOL_PROPS.has(k)) {
      v = truthy(v);
    }
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** visibleIf with source-prefix support, keeping the existing fail-open semantics. */
function evalVisibleIf(cond, data) {
  if (cond === undefined || cond === null || String(cond).trim() === '') return true;
  const { source, expr } = splitCondSource(cond);
  return isVisible(expr, scopeForSource(data, source));
}

/**
 * Applies an element's render rules against the runtime data.
 * @returns {{ el: object, visible: boolean }} the effective element (a shallow
 *   clone when any rule matched, otherwise the original) and whether to draw it.
 */
function resolveElement(el, data) {
  if (!el || typeof el !== 'object') return { el, visible: false };
  let visible = evalVisibleIf(el.visibleIf, data);

  if (!Array.isArray(el.rules) || el.rules.length === 0) return { el, visible };

  let eff = el;
  for (const rule of el.rules) {
    if (!rule || typeof rule !== 'object') continue;
    if (!evalCondition(rule.when, data)) continue;
    const set = sanitizeSet(rule.set, data);
    if (!set) continue;
    if ('visible' in set) visible = !!set.visible;
    const rest = { ...set };
    delete rest.visible;
    if (Object.keys(rest).length) {
      if (eff === el) eff = { ...el };
      Object.assign(eff, rest);
    }
  }
  return { el: eff, visible };
}

/**
 * Applies a window's render rules. Same model as elements; window rules can set
 * position/size, background/border and visibility. (Pagination geometry is
 * computed from the original window, so rule-driven size changes affect only the
 * drawn decoration, not row-capacity math — a deliberate v1 boundary.)
 * @returns {{ win: object, visible: boolean }}
 */
function resolveWindow(win, data) {
  if (!win || typeof win !== 'object') return { win, visible: false };
  let visible = evalVisibleIf(win.visibleIf, data);

  if (!Array.isArray(win.rules) || win.rules.length === 0) return { win, visible };

  let eff = win;
  for (const rule of win.rules) {
    if (!rule || typeof rule !== 'object') continue;
    if (!evalCondition(rule.when, data)) continue;
    const set = sanitizeSet(rule.set, data);
    if (!set) continue;
    if ('visible' in set) visible = !!set.visible;
    const rest = { ...set };
    delete rest.visible;
    if (Object.keys(rest).length) {
      if (eff === win) eff = { ...win };
      Object.assign(eff, rest);
    }
  }
  return { win: eff, visible };
}

module.exports = {
  ruleHolds: evalCondition,
  resolveElement,
  resolveWindow,
  evalVisibleIf,
  SETTABLE_PROPS,
  NUMERIC_PROPS,
  BOOL_PROPS
};