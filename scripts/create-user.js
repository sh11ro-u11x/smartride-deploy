// Creates (or updates) an Owner / Staff / Customer account with a securely hashed password.
//   npm run create-user -- --role owner --email you@example.com --password "StrongPass123" --first Juan --last Owner --phone 09171234567
require('./env');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');

const a = {};
for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const need = ['role', 'email', 'password', 'first', 'last', 'phone'];
const miss = need.filter((k) => !a[k]);
if (miss.length) { console.error('Missing: ' + miss.map((k) => '--' + k).join(' ')); process.exit(1); }
if (!['owner', 'staff', 'customer'].includes(a.role)) { console.error('--role must be owner, staff or customer'); process.exit(1); }
if (a.password.length < 8) { console.error('Password must be at least 8 characters.'); process.exit(1); }
if (!/^\d{11}$/.test(a.phone)) { console.error('--phone must be exactly 11 digits.'); process.exit(1); }

(async () => {
  const conn = await mysql.createConnection(require('../src/db').dbConfig());
  const hash = await bcrypt.hash(a.password, 10);
  await conn.query(
    `INSERT INTO users (email, password_hash, role, first_name, last_name, phone) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash), role=VALUES(role), first_name=VALUES(first_name), last_name=VALUES(last_name), phone=VALUES(phone)`,
    [a.email.toLowerCase(), hash, a.role, a.first, a.last, a.phone]
  );
  console.log(`✓ ${a.role} account ready: ${a.email.toLowerCase()}`);
  await conn.end();
  process.exit(0);
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
