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
  // 15-minute scooter hold while a customer pays by GCash
  await addColumn('ref_issued', 'hold_date', 'DATE NULL');
  await addColumn('ref_issued', 'hold_time', 'TIME NULL');
  await addColumn('ref_issued', 'hold_minutes', 'INT UNSIGNED NULL');
  await addColumn('ref_issued', 'hold_pax', 'INT UNSIGNED NULL');
  await addColumn('ref_issued', 'hold_until', 'DATETIME NULL');
  // bookings rejected or expired before this update are owed a refund too
  // expired bookings were never answered, so their fee is owed back
  await conn.query("UPDATE reservations SET refund_status='pending' WHERE status='expired' AND refund_status='none'");

  // ── 2026-12 data-integrity upgrade ────────────────────────────────────────────
  // (a) staff names → user IDs, (b) one lowercase style for all ENUM values,
  // (c) foreign keys for every reference the code already relied on (orphans are cleaned first).
  const colExists = async (table, col) => (await conn.query(
    'SELECT 1 FROM information_schema.columns WHERE table_schema=? AND table_name=? AND column_name=?', [name, table, col]))[0].length > 0;
  const colType = async (table, col) => {
    const [r] = await conn.query('SELECT column_type AS t FROM information_schema.columns WHERE table_schema=? AND table_name=? AND column_name=?', [name, table, col]);
    return r.length ? r[0].t : '';
  };

  // (a) who sent a refund / who checked an ID: store the user's ID instead of a typed name
  await addColumn('reservations', 'refunded_by_id', 'INT UNSIGNED NULL');
  await addColumn('reservation_riders', 'id_checked_by_id', 'INT UNSIGNED NULL');
  if (await colExists('reservations', 'refunded_by')) {
    await conn.query(`UPDATE reservations r JOIN users u ON CONCAT(u.first_name,' ',u.last_name)=r.refunded_by AND u.role IN ('owner','staff')
                      SET r.refunded_by_id=u.id WHERE r.refunded_by_id IS NULL`);
    await conn.query('ALTER TABLE reservations DROP COLUMN refunded_by');
    console.log('  + reservations.refunded_by → refunded_by_id');
  }
  if (await colExists('reservation_riders', 'id_checked_by')) {
    // "System (…)" entries have no user; the screens show the reason from the booking's status instead
    await conn.query(`UPDATE reservation_riders rr JOIN users u ON CONCAT(u.first_name,' ',u.last_name)=rr.id_checked_by AND u.role IN ('owner','staff')
                      SET rr.id_checked_by_id=u.id WHERE rr.id_checked_by_id IS NULL`);
    await conn.query('ALTER TABLE reservation_riders DROP COLUMN id_checked_by');
    console.log('  + reservation_riders.id_checked_by → id_checked_by_id');
  }

  // (b) ENUM values in one lowercase style. MySQL ENUMs ignore case, so each column passes through VARCHAR first.
  const relabel = async (table, col, finalType, setExpr) => {
    const t = await colType(table, col);
    if (!t || t === finalType.toLowerCase()) return;
    if (!/[A-Z]/.test(t.replace(/^enum/, ''))) return;   // already lowercase
    await conn.query(`ALTER TABLE \`${table}\` MODIFY COLUMN \`${col}\` VARCHAR(30) NOT NULL`);
    await conn.query(`UPDATE \`${table}\` SET \`${col}\`=${setExpr}`);
    await conn.query(`ALTER TABLE \`${table}\` MODIFY COLUMN \`${col}\` ${finalType}`);
    console.log(`  + ${table}.${col} values are now lowercase`);
  };
  await relabel('payments', 'method', "ENUM('cash','gcash') NOT NULL", 'LOWER(method)');
  await relabel('payments', 'type', "ENUM('regular','discounted','reservation_fee','overtime') NOT NULL", "REPLACE(LOWER(type),' ','_')");
  await relabel('maintenance_logs', 'priority', "ENUM('high','medium','low') NOT NULL DEFAULT 'high'", 'LOWER(priority)');
  await relabel('maintenance_logs', 'status', "ENUM('ongoing','scheduled','resolved') NOT NULL DEFAULT 'ongoing'", 'LOWER(status)');

  // (c) clean references that point at nothing, then add the foreign keys
  const fixes = [
    'UPDATE rentals t LEFT JOIN users x ON x.id=t.user_id SET t.user_id=NULL WHERE t.user_id IS NOT NULL AND x.id IS NULL',
    'UPDATE rentals t LEFT JOIN reservations x ON x.id=t.reservation_id SET t.reservation_id=NULL WHERE t.reservation_id IS NOT NULL AND x.id IS NULL',
    'UPDATE payments t LEFT JOIN rentals x ON x.id=t.rental_id SET t.rental_id=NULL WHERE t.rental_id IS NOT NULL AND x.id IS NULL',
    'UPDATE payments t LEFT JOIN reservations x ON x.id=t.reservation_id SET t.reservation_id=NULL WHERE t.reservation_id IS NOT NULL AND x.id IS NULL',
    'UPDATE payments t LEFT JOIN files x ON x.name=t.proof_file SET t.proof_file=NULL WHERE t.proof_file IS NOT NULL AND x.name IS NULL',
    'UPDATE reservations t LEFT JOIN files x ON x.name=t.receipt_file SET t.receipt_file=NULL WHERE t.receipt_file IS NOT NULL AND x.name IS NULL',
    'UPDATE reservation_riders t LEFT JOIN files x ON x.name=t.id_file SET t.id_file=NULL WHERE t.id_file IS NOT NULL AND x.name IS NULL',
    'UPDATE users t LEFT JOIN users x ON x.id=t.created_by SET t.created_by=NULL WHERE t.created_by IS NOT NULL AND x.id IS NULL',
    'UPDATE price_history t LEFT JOIN users x ON x.id=t.changed_by SET t.changed_by=NULL WHERE t.changed_by IS NOT NULL AND x.id IS NULL',
    'DELETE t FROM ref_issued t LEFT JOIN users x ON x.id=t.user_id WHERE x.id IS NULL',
    // every reservation's reference number must exist in ref_issued
    'INSERT INTO ref_issued (ref, user_id, used) SELECT r.ref, r.user_id, 1 FROM reservations r LEFT JOIN ref_issued i ON i.ref=r.ref WHERE i.ref IS NULL',
  ];
  for (const sql of fixes) {
    const [r] = await conn.query(sql);
    if (r.affectedRows) console.log(`  · fixed ${r.affectedRows} orphan row(s): ${sql.split(' ').slice(0, 3).join(' ')} …`);
  }
  const addFk = async (table, cname, def) => {
    const [r] = await conn.query("SELECT 1 FROM information_schema.table_constraints WHERE table_schema=? AND table_name=? AND constraint_name=? AND constraint_type='FOREIGN KEY'", [name, table, cname]);
    if (r.length) return;
    await conn.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${cname}\` ${def}`);
    console.log(`  + foreign key ${table}.${cname}`);
  };
  await addFk('users', 'fk_users_created_by', 'FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL');
  await addFk('price_history', 'fk_ph_changed_by', 'FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL');
  await addFk('ref_issued', 'fk_ri_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE');
  await addFk('reservations', 'fk_res_ref', 'FOREIGN KEY (ref) REFERENCES ref_issued(ref)');
  await addFk('reservations', 'fk_res_receipt', 'FOREIGN KEY (receipt_file) REFERENCES files(name) ON DELETE SET NULL');
  await addFk('reservations', 'fk_res_refunded_by', 'FOREIGN KEY (refunded_by_id) REFERENCES users(id) ON DELETE SET NULL');
  await addFk('reservation_riders', 'fk_rr_id_file', 'FOREIGN KEY (id_file) REFERENCES files(name) ON DELETE SET NULL');
  await addFk('reservation_riders', 'fk_rr_checked_by', 'FOREIGN KEY (id_checked_by_id) REFERENCES users(id) ON DELETE SET NULL');
  await addFk('rentals', 'fk_rent_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL');
  await addFk('rentals', 'fk_rent_res', 'FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE SET NULL');
  await addFk('payments', 'fk_pay_rental', 'FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE SET NULL');
  await addFk('payments', 'fk_pay_res', 'FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE SET NULL');
  await addFk('payments', 'fk_pay_proof', 'FOREIGN KEY (proof_file) REFERENCES files(name) ON DELETE SET NULL');
  console.log('✓ Database is ready.');
  console.log('Next: create your owner account →  npm run create-user -- --role owner --email you@example.com --password "…" --first Juan --last Owner --phone 09171234567');
  await conn.end();
  process.exit(0);
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
