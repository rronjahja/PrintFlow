'use strict';

/**
 * Tiny safe expression evaluator — no eval(), no Function().
 * Supports: data paths (customer.total), numbers, 'strings', booleans,
 * arithmetic + - * /, comparisons == != > < >= <=, logic && || !, parentheses,
 * and a small library of pure helper functions (FormCalc-flavored):
 *   round(x, n)  len(x)  abs(x)  min(a, …)  max(a, …)
 *   upper(s)  lower(s)  trim(s)  contains(s, sub)  startsWith(s, p)  endsWith(s, p)
 *   empty(x)  coalesce(a, b, …)  if(cond, then, else)  concat(a, …)  substr(s, i, n)
 *
 * Used for computed bindings ("=net * 0.19"), visibility conditions
 * ("invoice.status == 'paid'") and element render rules
 * ("total > 10000", "=upper(customer.name)").
 */

const TOKEN = /\s*(>=|<=|==|!=|&&|\|\||[()+\-*/<>!,]|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[A-Za-z_$][\w$.[\]]*|\d+(?:\.\d+)?)/y;

function tokenize(src) {
  const out = [];
  let pos = 0;
  while (pos < src.length) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) {
      if (/^\s*$/.test(src.slice(pos))) break;
      throw new Error(`Unexpected character at ${pos}: "${src.slice(pos, pos + 8)}"`);
    }
    out.push(m[1]);
    pos = TOKEN.lastIndex;
  }
  return out;
}

function resolve(data, path) {
  let cur = data;
  for (const part of path.replace(/\[\]/g, '').split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function evaluate(expr, data) {
  const tokens = tokenize(String(expr));
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];
  const expect = (t) => { if (next() !== t) throw new Error(`Expected '${t}' in expression`); };

  function primary() {
    const t = next();
    if (t === undefined) throw new Error('Unexpected end of expression');
    if (t === '(') { const v = orExpr(); expect(')'); return v; }
    if (t === '!') return !truthy(primary());
    if (t === '-') return -Number(primary());
    if (/^\d/.test(t)) return Number(t);
    if (t[0] === "'" || t[0] === '"') return t.slice(1, -1).replace(/\\(.)/g, '$1');
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === 'null') return null;
    // function call: name ( arg, arg, … ) — only when an identifier is followed by '('
    if (/^[A-Za-z_]/.test(t) && peek() === '(') {
      next(); // consume '('
      const args = [];
      if (peek() !== ')') {
        args.push(orExpr());
        while (peek() === ',') { next(); args.push(orExpr()); }
      }
      expect(')');
      return callFn(t, args);
    }
    return resolve(data, t); // data path
  }

  function mulExpr() {
    let v = primary();
    while (peek() === '*' || peek() === '/') {
      const op = next();
      const r = primary();
      v = op === '*' ? Number(v) * Number(r) : Number(v) / Number(r);
    }
    return v;
  }

  function addExpr() {
    let v = mulExpr();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const r = mulExpr();
      if (op === '+' && (typeof v === 'string' || typeof r === 'string')) v = String(v ?? '') + String(r ?? '');
      else v = op === '+' ? Number(v) + Number(r) : Number(v) - Number(r);
    }
    return v;
  }

  function cmpExpr() {
    let v = addExpr();
    while (['==', '!=', '>', '<', '>=', '<='].includes(peek())) {
      const op = next();
      const r = addExpr();
      switch (op) {
        case '==': v = v == r; break; // eslint-disable-line eqeqeq
        case '!=': v = v != r; break; // eslint-disable-line eqeqeq
        case '>': v = Number(v) > Number(r); break;
        case '<': v = Number(v) < Number(r); break;
        case '>=': v = Number(v) >= Number(r); break;
        case '<=': v = Number(v) <= Number(r); break;
      }
    }
    return v;
  }

  function andExpr() {
    let v = cmpExpr();
    while (peek() === '&&') { next(); const r = cmpExpr(); v = truthy(v) && truthy(r); }
    return v;
  }

  function orExpr() {
    let v = andExpr();
    while (peek() === '||') { next(); const r = andExpr(); v = truthy(v) || truthy(r); }
    return v;
  }

  const result = orExpr();
  if (i < tokens.length) throw new Error(`Unexpected '${tokens[i]}' in expression`);
  return result;
}

/** Pure, side-effect-free helper functions available inside expressions. */
const FUNCTIONS = [
  'round', 'len', 'abs', 'min', 'max',
  'upper', 'lower', 'trim', 'contains', 'startsWith', 'endsWith',
  'empty', 'coalesce', 'if', 'concat', 'substr'
];

function callFn(name, args) {
  const s = (v) => String(v ?? '');
  switch (name) {
    case 'round': { const f = Math.pow(10, Number(args[1]) || 0); return Math.round(Number(args[0]) * f) / f; }
    case 'len': { const a = args[0]; return Array.isArray(a) || typeof a === 'string' ? a.length : 0; }
    case 'abs': return Math.abs(Number(args[0]));
    case 'min': return Math.min(...args.map(Number));
    case 'max': return Math.max(...args.map(Number));
    case 'upper': return s(args[0]).toUpperCase();
    case 'lower': return s(args[0]).toLowerCase();
    case 'trim': return s(args[0]).trim();
    case 'contains': return s(args[0]).includes(s(args[1]));
    case 'startsWith': return s(args[0]).startsWith(s(args[1]));
    case 'endsWith': return s(args[0]).endsWith(s(args[1]));
    case 'empty': { const a = args[0]; return a === undefined || a === null || a === '' || (Array.isArray(a) && a.length === 0); }
    case 'coalesce': { for (const a of args) if (!(a === undefined || a === null || a === '')) return a; return args.length ? args[args.length - 1] : ''; }
    case 'if': return truthy(args[0]) ? args[1] : args[2];
    case 'concat': return args.map(s).join('');
    case 'substr': { const str = s(args[0]); const i = Math.max(0, Number(args[1]) || 0); const n = args[2] === undefined ? undefined : Number(args[2]); return n === undefined ? str.slice(i) : str.slice(i, i + n); }
    default: throw new Error(`Unknown function '${name}'`);
  }
}

function truthy(v) {
  return !(v === undefined || v === null || v === false || v === 0 || v === '');
}

/** True when the condition holds (or is empty/invalid — fail open for visibility). */
function isVisible(condition, data) {
  if (condition === undefined || condition === null || String(condition).trim() === '') return true;
  try {
    return truthy(evaluate(condition, data));
  } catch {
    return true; // a broken condition should not blank out documents silently
  }
}

module.exports = { evaluate, isVisible, truthy, FUNCTIONS };