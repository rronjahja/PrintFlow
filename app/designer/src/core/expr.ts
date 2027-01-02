/**
 * Conditions and computed values, the same small language as lib/expr.js on the server:
 * paths, numbers, 'texts', + - * /, comparisons, && || !, brackets and a few functions.
 */
const TOKEN = /\s*(>=|<=|==|!=|&&|\|\||[()+\-*/<>!,]|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[A-Za-z_$][\w$.[\]]*|\d+(?:\.\d+)?)/y;

function tokenize(src: string): string[] {
  const out: string[] = [];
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

/** A formula or a condition with other names for its fields. One that cannot be read stays as it is. */
export function renamePaths(expr: string, name: (path: string) => string): string {
  let out = '', pos = 0;
  while (pos < expr.length) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(expr);
    if (!m) return /^\s*$/.test(expr.slice(pos)) ? out + expr.slice(pos) : expr;
    pos = TOKEN.lastIndex;
    const field = /^[A-Za-z_$]/.test(m[1]) && !/^(true|false|null)$/.test(m[1]) && !/^\s*\(/.test(expr.slice(pos));
    out += field ? m[0].slice(0, -m[1].length) + name(m[1]) : m[0];
  }
  return out;
}

function resolve(data: unknown, path: string): unknown {
  let cur = data;
  for (const part of path.replace(/\[\]/g, '').split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export const truthy = (v: unknown): boolean => !(v === undefined || v === null || v === false || v === 0 || v === '');
const s = (v: unknown) => String(v ?? '');

function call(name: string, a: unknown[]): unknown {
  switch (name) {
    case 'round': { const f = 10 ** (Number(a[1]) || 0); return Math.round(Number(a[0]) * f) / f; }
    case 'len': return Array.isArray(a[0]) || typeof a[0] === 'string' ? a[0].length : 0;
    case 'abs': return Math.abs(Number(a[0]));
    case 'min': return Math.min(...a.map(Number));
    case 'max': return Math.max(...a.map(Number));
    case 'upper': return s(a[0]).toUpperCase();
    case 'lower': return s(a[0]).toLowerCase();
    case 'trim': return s(a[0]).trim();
    case 'contains': return s(a[0]).includes(s(a[1]));
    case 'startsWith': return s(a[0]).startsWith(s(a[1]));
    case 'endsWith': return s(a[0]).endsWith(s(a[1]));
    case 'empty': return a[0] === undefined || a[0] === null || a[0] === '' || (Array.isArray(a[0]) && !a[0].length);
    case 'coalesce': { for (const x of a) if (!(x === undefined || x === null || x === '')) return x; return a.length ? a[a.length - 1] : ''; }
    case 'if': return truthy(a[0]) ? a[1] : a[2];
    case 'concat': return a.map(s).join('');
    case 'substr': { const str = s(a[0]), i = Math.max(0, Number(a[1]) || 0); return a[2] === undefined ? str.slice(i) : str.slice(i, i + Number(a[2])); }
    default: throw new Error(`Unknown function '${name}'`);
  }
}

export function evaluate(expr: string, data: unknown): unknown {
  const tokens = tokenize(String(expr));
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];
  const expect = (t: string) => { if (next() !== t) throw new Error(`Expected '${t}' in expression`); };

  const primary = (): unknown => {
    const t = next();
    if (t === undefined) throw new Error('Unexpected end of expression');
    if (t === '(') { const v = or(); expect(')'); return v; }
    if (t === '!') return !truthy(primary());
    if (t === '-') return -Number(primary());
    if (/^\d/.test(t)) return Number(t);
    if (t[0] === "'" || t[0] === '"') return t.slice(1, -1).replace(/\\(.)/g, '$1');
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === 'null') return null;
    if (/^[A-Za-z_]/.test(t) && peek() === '(') {
      next();
      const args: unknown[] = [];
      if (peek() !== ')') { args.push(or()); while (peek() === ',') { next(); args.push(or()); } }
      expect(')');
      return call(t, args);
    }
    return resolve(data, t);
  };
  const mul = (): unknown => {
    let v = primary();
    while (peek() === '*' || peek() === '/') { const op = next(); const r = primary(); v = op === '*' ? Number(v) * Number(r) : Number(v) / Number(r); }
    return v;
  };
  const add = (): unknown => {
    let v = mul();
    while (peek() === '+' || peek() === '-') {
      const op = next(), r = mul();
      v = op === '+' && (typeof v === 'string' || typeof r === 'string') ? s(v) + s(r) : op === '+' ? Number(v) + Number(r) : Number(v) - Number(r);
    }
    return v;
  };
  const cmp = (): unknown => {
    let v = add();
    while (['==', '!=', '>', '<', '>=', '<='].includes(peek())) {
      const op = next(), r = add();
      // eslint-disable-next-line eqeqeq
      v = op === '==' ? v == r : op === '!=' ? v != r : op === '>' ? Number(v) > Number(r) : op === '<' ? Number(v) < Number(r) : op === '>=' ? Number(v) >= Number(r) : Number(v) <= Number(r);
    }
    return v;
  };
  const and = (): unknown => { let v = cmp(); while (peek() === '&&') { next(); const r = cmp(); v = truthy(v) && truthy(r); } return v; };
  const or = (): unknown => { let v = and(); while (peek() === '||') { next(); const r = and(); v = truthy(v) || truthy(r); } return v; };

  const result = or();
  if (i < tokens.length) throw new Error(`Unexpected '${tokens[i]}' in expression`);
  return result;
}

/** Problem of a condition as text, or null when it can be evaluated. */
export function conditionError(condition: string): string | null {
  if (!condition.trim()) return null;
  try { evaluate(condition.replace(/^[A-Za-z_][\w-]*:(?!:)/, ''), {}); return null; } catch (e) { return (e as Error).message; }
}
