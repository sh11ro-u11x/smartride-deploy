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
  // Upgrades for databases created by an earlier version (adds columns only if they are missing)
  const addColumn = async (table, col, def) => {
    const [r] = await conn.query('SELECT 1 FROM information_schema.columns WHERE table_schema=? AND table_name=? AND column_name=?', [name, table, col]);
    if (!r.length) { await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${def}`); console.log(`  + added ${table}.${col}`); }
  };
  await addColumn('reservation_riders', 'id_consent_at', 'DATETIME NULL');
  await addColumn('reservation_riders', 'id_checked_by', 'VARCHAR(120) NULL');
  await addColumn('reservation_riders', 'id_deleted_at', 'DATETIME NULL');
  await addColumn('rentals', 'overtime_fee', 'INT UNSIGNED NOT NULL DEFAULT 0');
  const [st] = await conn.query("SELECT column_type AS t FROM information_schema.columns WHERE table_schema=? AND table_name='reservations' AND column_name='status'", [name]);
  if (st.length && !/cancelled/.test(st[0].t)) {
    await conn.query("ALTER TABLE reservations MODIFY COLUMN status ENUM('pending','confirmed','rejected','started','expired','cancelled') NOT NULL DEFAULT 'pending'");
    console.log('  + added reservation statuses expired/cancelled');
  }
  await addColumn('reservations', 'reminder_sent_at', 'DATETIME NULL');
  await addColumn('reservations', 'gcash_number', 'CHAR(11) NULL');
  await addColumn('reservations', 'gcash_name', 'VARCHAR(120) NULL');
  await addColumn('reservations', 'gcash_ref', 'VARCHAR(30) NULL');
  await addColumn('payments', 'gcash_ref', 'VARCHAR(30) NULL');
  await addColumn('reservations', 'reject_reason', 'VARCHAR(500) NULL');
  await addColumn('reservations', 'refund_status', "ENUM('none','pending','refunded') NOT NULL DEFAULT 'none'");
  await addColumn('reservations', 'refund_ref', 'VARCHAR(60) NULL');
  await addColumn('reservations', 'refunded_at', 'DATETIME NULL');
  await addColumn('reservations', 'refunded_by', 'VARCHAR(120) NULL');
  // 15-minute scooter hold while a customer pays by GCash
  await addColumn('ref_issued', 'hold_date', 'DATE NULL');
  await addColumn('ref_issued', 'hold_time', 'TIME NULL');
  await addColumn('ref_issued', 'hold_minutes', 'INT UNSIGNED NULL');
  await addColumn('ref_issued', 'hold_pax', 'INT UNSIGNED NULL');
  await addColumn('ref_issued', 'hold_until', 'DATETIME NULL');
  // bookings rejected or expired before this update are owed a refund too
  // expired bookings were never answered, so their fee is owed back
  await conn.query("UPDATE reservations SET refund_status='pending' WHERE status='expired' AND refund_status='none'");
  const [ty] = await conn.query("SELECT column_type AS t FROM information_schema.columns WHERE table_schema=? AND table_name='payments' AND column_name='type'", [name]);
  if (ty.length && !/Overtime/.test(ty[0].t)) {
    await conn.query("ALTER TABLE payments MODIFY COLUMN type ENUM('Regular','Discounted','Reservation Fee','Overtime') NOT NULL");
    console.log('  + added payment type Overtime');
  }
  console.log('✓ Database is ready.');
  console.log('Next: create your owner account →  npm run create-user -- --role owner --email you@example.com --password "…" --first Juan --last Owner --phone 09171234567');
  await conn.end();
  process.exit(0);
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
