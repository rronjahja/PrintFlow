'use strict';
/**
 * Brings the database up to date: creates missing tables (db/schema.sql), columns and indexes.
 * Never changes or deletes data. The server runs it at every start; by hand: npm run db:init
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

// Every list is filtered by workspace; without these MySQL reads the whole table.
// Added here, not in schema.sql, because existing databases need them too.
const INDEXES = [
  ['GenerationLogs', 'idx_logs_tenant_created', '`tenantId`, `createdAt`'],
  ['Assets', 'idx_assets_tenant', '`tenantId`'],
  ['Blocks', 'idx_blocks_tenant', '`tenantId`'],
  ['VersionEvents', 'idx_events_tenant_created', '`tenantId`, `createdAt`'],
  ['RoutingRules', 'idx_rules_tenant', '`tenantId`, `priority`']
];
// columns added after the first release
const COLUMNS = [
  ['DemoKeys', 'status', "VARCHAR(20) NOT NULL DEFAULT 'APPROVED'"],
  ['DemoKeys', 'approvalToken', 'VARCHAR(64) NULL'],
  ['DemoKeys', 'approvedAt', 'DATETIME(3) NULL'],
  ['DemoKeys', 'requestIp', 'VARCHAR(64) NULL']
];

module.exports = async function initDb() {
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || 'localhost',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'printflow',
    password: process.env.MYSQL_PASSWORD || 'printflow',
    database: process.env.MYSQL_DATABASE || 'printflow',
    multipleStatements: true
  });
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  await conn.query(sql);
  for (const [table, name, type] of COLUMNS) {
    const [found] = await conn.query('SHOW COLUMNS FROM ?? WHERE Field = ?', [table, name]);
    if (!found.length) await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${name}\` ${type}`);
  }
  for (const [table, name, columns] of INDEXES) {
    const [found] = await conn.query('SHOW INDEX FROM ?? WHERE Key_name = ?', [table, name]);
    if (!found.length) await conn.query(`CREATE INDEX \`${name}\` ON \`${table}\` (${columns})`);
  }
  await conn.end();
};
if (require.main === module) {
  module.exports().then(() => console.log('[printflow] database is up to date'), (e) => { console.error(e.message); process.exit(1); });
}
