'use strict';

/**
 * db.js — the MySQL data layer (query builders, pool, transactions).
 *
 * The project's lib/ modules (generation, rules, seed, …) were written against
 * a small, chainable query interface. This module implements it on top of
 * mysql2, so the application logic runs unchanged:
 *
 *   SELECT.one.from(E).columns(...).where({...}).orderBy('version desc')
 *   SELECT.from(E).columns(...).where({ ID: { in: [...] } }).orderBy(...)
 *   INSERT.into(E).entries({...})
 *   UPDATE(E).set({...}).where({...})
 *   DELETE.from(E).where({...})
 *   cds.tx(async (tx) => tx.run(<query>))       // MySQL: plain pass-through
 *   cds.entities('pdfforms')                    // entity name → descriptor
 *   cds.utils.uuid()
 *
 * Timestamps: written as ISO strings by the app → normalised to DATETIME(3);
 * read back as ISO strings, so the frontend sees consistent values. Booleans: TINYINT(1) ↔ true/false per column registry.
 */

const mysql = require('mysql2/promise');
const { randomUUID } = require('crypto');
const { AppError } = require('./errors');

/* ── connection pool ─────────────────────────────────────────────────── */
let pool = null;
function createPool(connectionLimit) {
  return mysql.createPool({
    host: process.env.MYSQL_HOST || 'localhost',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'printflow',
    password: process.env.MYSQL_PASSWORD || 'printflow',
    database: process.env.MYSQL_DATABASE || 'printflow',
    waitForConnections: true,
    connectionLimit,
    // DATETIME columns hold UTC (see toDb): read them back as UTC, whatever the server clock is
    timezone: 'Z',
    charset: 'utf8mb4'
  });
}
function getPool() {
  if (!pool) pool = createPool(Number(process.env.MYSQL_POOL || 10));
  return pool;
}

/* ── entity registry (matches db/schema.sql) ─────────────────────────── */
const BOOL_COLS = {
  RoutingRules: new Set(['active', 'stopProcessing']),
  TemplateRules: new Set(['enabled']),
  DemoKeys: new Set(['active'])
};
const ENTITIES = {};
for (const name of [
  'Templates', 'TemplateVersions', 'Blocks', 'VersionEvents',
  'Assets', 'GenerationLogs', 'RoutingRules', 'TemplateRules', 'DemoKeys', 'DemoBlocklist'
]) {
  ENTITIES[name] = { name, table: name };
}

function entities() { return ENTITIES; }
function tableOf(entity) {
  if (typeof entity === 'string') return entity;
  if (entity && entity.table) return entity.table;
  if (entity && entity.name) return entity.name;
  throw new Error('db: unknown entity ' + String(entity));
}

/* ── value coercion ──────────────────────────────────────────────────── */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;
function toDb(v) {
  if (v === undefined) return null;
  // mysql2 expands plain objects into SQL (`a` = 1), so a JSON body must never reach it as an object
  if (v !== null && typeof v === 'object' && !Buffer.isBuffer(v) && !(v instanceof Date)) {
    throw new AppError('INVALID_INPUT_DATA', 'Expected a plain value, got an object.');
  }
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' && ISO_RE.test(v)) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) {
      const p = (n, l = 2) => String(n).padStart(l, '0');
      return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
        `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}.${p(d.getUTCMilliseconds(), 3)}`;
    }
  }
  return v;
}
function fromDbRow(table, row) {
  if (!row) return row;
  const bools = BOOL_COLS[table];
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) {
      out[k] = v.toISOString();
    } else if (bools && bools.has(k) && v !== null && v !== undefined) {
      out[k] = !!Number(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** Quotes an identifier. Anything that is not a plain column name is refused (SQL injection). */
function ident(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name))) {
    throw new AppError('INVALID_INPUT_DATA', 'Invalid column name.');
  }
  return `\`${name}\``;
}

/* ── WHERE builder (equality map, {in:[…]}, null) ────────────────────── */
function buildWhere(where) {
  if (!where || !Object.keys(where).length) return { sql: '', params: [] };
  const parts = [];
  const params = [];
  for (const [k, v] of Object.entries(where)) {
    if (v === null) { parts.push(`${ident(k)} IS NULL`); continue; }
    if (v && typeof v === 'object' && Array.isArray(v.in)) {
      if (!v.in.length) { parts.push('1=0'); continue; }
      parts.push(`${ident(k)} IN (${v.in.map(() => '?').join(',')})`);
      params.push(...v.in.map(toDb));
      continue;
    }
    parts.push(`${ident(k)} = ?`);
    params.push(toDb(v));
  }
  return { sql: ' WHERE ' + parts.join(' AND '), params };
}
function buildOrderBy(order) {
  if (!order) return '';
  // accepts 'version desc', 'priority asc', 'name', or arrays of those
  const items = (Array.isArray(order) ? order : [order]).map((o) => {
    const [col, dir] = String(o).trim().split(/\s+/);
    return `${ident(col)} ${/^desc$/i.test(dir || '') ? 'DESC' : 'ASC'}`;
  });
  return ' ORDER BY ' + items.join(', ');
}

/* ── query objects ───────────────────────────────────────────────────── */
class SelectQuery {
  constructor(one) { this._one = !!one; this._cols = null; this._where = null; this._order = null; this._limit = null; }
  from(entity) { this._table = tableOf(entity); return this; }
  columns(...cols) { this._cols = cols.flat().filter(Boolean); return this; }
  where(w) { this._where = w; return this; }
  orderBy(...o) { this._order = o.flat(); return this; }
  limit(n) { this._limit = n; return this; }
  async _exec(conn) {
    const cols = this._cols && this._cols.length ? this._cols.map(ident).join(', ') : '*';
    const w = buildWhere(this._where);
    let sql = `SELECT ${cols} FROM \`${this._table}\`${w.sql}${buildOrderBy(this._order)}`;
    if (this._one) sql += ' LIMIT 1';
    else if (this._limit) sql += ` LIMIT ${Number(this._limit)}`;
    const [rows] = await conn.query(sql, w.params);
    const mapped = rows.map((r) => fromDbRow(this._table, r));
    return this._one ? (mapped[0] || null) : mapped;
  }
  then(res, rej) { return this._exec(getPool()).then(res, rej); }
}
class InsertQuery {
  into(entity) { this._table = tableOf(entity); return this; }
  entries(rows) { this._rows = Array.isArray(rows) ? rows : [rows]; return this; }
  async _exec(conn) {
    for (const row of this._rows) {
      const keys = Object.keys(row);
      const sql = `INSERT INTO \`${this._table}\` (${keys.map(ident).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
      await conn.query(sql, keys.map((k) => toDb(row[k])));
    }
    return this._rows.length;
  }
  then(res, rej) { return this._exec(getPool()).then(res, rej); }
}
class UpdateQuery {
  constructor(entity) { this._table = tableOf(entity); }
  set(patch) { this._set = patch; return this; }
  where(w) { this._where = w; return this; }
  async _exec(conn) {
    const keys = Object.keys(this._set || {});
    if (!keys.length) return 0;
    const w = buildWhere(this._where);
    const sql = `UPDATE \`${this._table}\` SET ${keys.map((k) => `${ident(k)} = ?`).join(', ')}${w.sql}`;
    const [r] = await conn.query(sql, [...keys.map((k) => toDb(this._set[k])), ...w.params]);
    return r.affectedRows;
  }
  then(res, rej) { return this._exec(getPool()).then(res, rej); }
}
class DeleteQuery {
  from(entity) { this._table = tableOf(entity); return this; }
  where(w) { this._where = w; return this; }
  async _exec(conn) {
    const w = buildWhere(this._where);
    const [r] = await conn.query(`DELETE FROM \`${this._table}\`${w.sql}`, w.params);
    return r.affectedRows;
  }
  then(res, rej) { return this._exec(getPool()).then(res, rej); }
}

/* ── CAP-style entry points ──────────────────────────────────────────── */
const SELECT = new Proxy(function () {}, {
  get(_t, prop) {
    if (prop === 'one') return { from: (e) => new SelectQuery(true).from(e) };
    if (prop === 'from') return (e) => new SelectQuery(false).from(e);
    return undefined;
  }
});
const INSERT = { into: (e) => new InsertQuery().into(e) };
const UPDATE = (e) => new UpdateQuery(e);
const DELETE = { from: (e) => new DeleteQuery().from(e) };

/** Runs fn inside one MySQL transaction: tx.run(query). Rolls back when fn throws. */
async function tx(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const runner = { run: (q) => q._exec(conn) };
    const result = await fn(runner);
    await conn.commit();
    return result;
  } catch (err) {
    try { await conn.rollback(); } catch { /* ignore */ }
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Runs fn while holding a named MySQL lock, so "count, then insert" checks (template
 * limits, version numbers) stay correct under parallel requests and across processes.
 * Locks use their own small pool: waiting for a lock can never starve the queries
 * the current lock holder still has to run.
 */
let lockPool = null;
const localQueue = new Map(); // one waiter per name and process, the rest queue here
async function withLock(name, fn) {
  const key = ('pf:' + name).slice(0, 64);
  const prev = localQueue.get(key) || Promise.resolve();
  let done;
  const mine = new Promise((r) => { done = r; });
  const tail = prev.then(() => mine);
  localQueue.set(key, tail);
  await prev;
  try {
    if (!lockPool) lockPool = createPool(3);
    const conn = await lockPool.getConnection();
    try {
      const [[row]] = await conn.query('SELECT GET_LOCK(?, 10) AS ok', [key]);
      if (!row || Number(row.ok) !== 1) throw new AppError('CONFLICT', 'The workspace is busy. Please try again.');
      try { return await fn(); }
      finally { await conn.query('SELECT RELEASE_LOCK(?)', [key]).catch(() => {}); }
    } finally { conn.release(); }
  } finally {
    done();
    if (localQueue.get(key) === tail) localQueue.delete(key);
  }
}

module.exports = {
  entities,
  tx,
  withLock,
  utils: { uuid: () => randomUUID() },
  ql: { SELECT, INSERT, UPDATE, DELETE },
  // exposed as globals for the query-builder style used across lib/
  SELECT, INSERT, UPDATE, DELETE,
  getPool,
  installGlobals() {
    global.SELECT = SELECT;
    global.INSERT = INSERT;
    global.UPDATE = UPDATE;
    global.DELETE = DELETE;
  },
  async ping() {
    const [r] = await getPool().query('SELECT 1 AS ok');
    return r[0].ok === 1;
  },
  async close() {
    if (lockPool) { await lockPool.end(); lockPool = null; }
    if (pool) { await pool.end(); pool = null; }
  }
};
