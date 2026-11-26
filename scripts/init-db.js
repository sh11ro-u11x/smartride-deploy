// Creates the tables and starting data:  npm run db:init
require('./env');
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

(async () => {
  const { dbConfig } = require('../src/db');
  const name = process.env.DB_NAME;
  if (!/^[A-Za-z0-9_]+$/.test(name || '')) throw new Error('DB_NAME must contain only letters, numbers and _');
  const conn = await mysql.createConnection(dbConfig({ database: undefined, multipleStatements: true }));
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4`);
  await conn.query(`USE \`${name}\``);
  await conn.query("SET time_zone = '+08:00'");
  await conn.query(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  console.log('✓ Database is ready.');
  console.log('Next: create your owner account →  npm run create-user -- --role owner --email you@example.com --password "…" --first Juan --last Owner --phone 09171234567');
  await conn.end();
  process.exit(0);
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
