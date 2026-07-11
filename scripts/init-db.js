'use strict';
/** Applies db/schema.sql to the configured database (idempotent). */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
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
  await conn.end();
  console.log('[printflow] schema applied');
};
if (require.main === module) module.exports().catch((e) => { console.error(e.message); process.exit(1); });
