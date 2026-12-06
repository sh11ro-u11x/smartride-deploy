// Clears all reservations, rentals and payments so revenue starts again at ₱0.
//   npm run reset-data          → your laptop database (.env)
//   npm run reset-data:cloud    → the online database (.env.cloud)
// KEPT: user accounts, packages and prices, scooters (trips/hours too), maintenance logs.
// DELETED: reservations + riders, rentals, payments, uploaded receipts/IDs/payment proofs.
// Reference numbers start again at LR-<year>-0001, R-001 and PAY-0001. This cannot be undone.
require('./env');
const readline = require('readline');
const mysql = require('mysql2/promise');

(async () => {
  const { dbConfig } = require('../src/db');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('\nThis permanently deletes ALL reservations, rentals, payments and uploaded receipts/IDs');
  console.log(`in database "${process.env.DB_NAME}" on ${process.env.DB_HOST}.`);
  console.log('Accounts, packages, scooters and maintenance logs are kept.\n');
  const ans = await new Promise((r) => rl.question('Type RESET (in capitals) to continue: ', r));
  rl.close();
  if (ans.trim() !== 'RESET') { console.log('Cancelled. Nothing was deleted.'); process.exit(0); }

  const conn = await mysql.createConnection(dbConfig());
  const count = async (t) => (await conn.query(`SELECT COUNT(*) AS n FROM ${t}`))[0][0].n;
  const before = { reservations: await count('reservations'), rentals: await count('rentals'), payments: await count('payments') };
  await conn.query('SET FOREIGN_KEY_CHECKS=0');
  // the tables reference each other through foreign keys, so checks are paused while they are emptied
  await conn.query('SET FOREIGN_KEY_CHECKS=0');
  for (const t of ['payments', 'rentals', 'reservation_riders', 'reservations', 'ref_issued', 'files']) await conn.query(`TRUNCATE TABLE ${t}`);
  await conn.query('SET FOREIGN_KEY_CHECKS=1');
  await conn.query('SET FOREIGN_KEY_CHECKS=1');
  await conn.query('UPDATE ref_seq SET n=0 WHERE id=1');
  await conn.query("UPDATE scooters SET status='available' WHERE status='rented'");
  await conn.end();
  console.log(`✓ Deleted ${before.reservations} reservation(s), ${before.rentals} rental(s) and ${before.payments} payment(s). Revenue is now ₱0.`);
  process.exit(0);
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
