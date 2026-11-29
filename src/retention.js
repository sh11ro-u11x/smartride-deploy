// Automatic data retention (RA 10173 — keep personal data only as long as needed;
// RA 11976 / Tax Code Sec. 235 — keep accounting records for 5 years).
//   1. Pending reservations whose date has passed  → marked "expired", ID photos deleted (next day)
//   2. Reservations more than 1 year old            → riders' phone numbers and emails erased
//   3. Payments, receipts, rentals and reservations → deleted after the 6th full year
//      (safely past the 5-year period counted from the annual tax return deadline)
//   4. Expired sign-up codes and password-reset links → deleted
// Runs once a day (Vercel Cron → /api/cron/retention) and also when staff open the dashboard.
const { q, tx } = require('./db');
const { todayStr, yearNow } = require('./util');
const { nowHM } = require('./availability');
const mail = require('./mail');
const shape = require('./shape');

let lastRun = 0;

async function runRetention() {
  const today = todayStr();
  const out = { expired: 0, idsDeleted: 0, anonymized: 0, paymentsDeleted: 0, rentalsDeleted: 0, reservationsDeleted: 0 };

  // 1. expire unanswered reservations and delete their ID photos
  await tx(async (c) => {
    const [rs] = await c.query("SELECT id FROM reservations WHERE status='pending' AND res_date < ? FOR UPDATE", [today]);
    if (!rs.length) return;
    const ids = rs.map((r) => r.id);
    await c.query("UPDATE reservations SET status='expired', refund_status='pending', reject_reason='We were not able to confirm your booking before its date.' WHERE id IN (?)", [ids]);
    out.expired = ids.length;
    const [files] = await c.query('SELECT id, id_file FROM reservation_riders WHERE reservation_id IN (?) AND id_file IS NOT NULL', [ids]);
    for (const f of files) {
      await c.query("DELETE FROM files WHERE name=? AND kind='ids'", [f.id_file]);
      await c.query("UPDATE reservation_riders SET id_file=NULL, id_deleted_at=NOW(), id_checked_by='System (reservation expired)' WHERE id=?", [f.id]);
    }
    out.idsDeleted = files.length;
    out.expiredIds = ids;
  });
  for (const id of out.expiredIds || []) {   // tell the owner a refund is now due
    const m = await shape.loadForMail(id).catch(() => null);
    if (m) await mail.notifyRefundDue(m, `Reservation ${m.ref} expired without being confirmed. Check its GCash receipt first: if the payment is not real, click Receipt invalid instead.`).catch(() => {});
  }
  delete out.expiredIds;

  // 2. erase contact details on reservations older than 1 year
  const a = await q(`UPDATE reservation_riders rr JOIN reservations r ON r.id=rr.reservation_id
                     SET rr.phone='', rr.email=''
                     WHERE r.res_date < DATE_SUB(?, INTERVAL 1 YEAR) AND (rr.phone<>'' OR rr.email<>'')`, [today]);
  out.anonymized = a.affectedRows || 0;

  // 3. delete records past the legal retention period
  const cutoff = `${yearNow() - 6}-01-01`;   // e.g. in 2033, records from 2026 and earlier are removed
  await tx(async (c) => {
    const [pf] = await c.query('SELECT proof_file FROM payments WHERE paid_at < ? AND proof_file IS NOT NULL', [cutoff]);
    const [rf] = await c.query('SELECT receipt_file FROM reservations WHERE res_date < ? AND receipt_file IS NOT NULL', [cutoff]);
    const names = [...new Set([...pf.map((x) => x.proof_file), ...rf.map((x) => x.receipt_file)])];
    if (names.length) await c.query("DELETE FROM files WHERE name IN (?) AND kind IN ('proofs','receipts')", [names]);
    out.paymentsDeleted = (await c.query('DELETE FROM payments WHERE paid_at < ?', [cutoff]))[0].affectedRows;
    out.rentalsDeleted = (await c.query("DELETE FROM rentals WHERE status='completed' AND started_at < ?", [cutoff]))[0].affectedRows;
    out.reservationsDeleted = (await c.query("DELETE FROM reservations WHERE res_date < ?", [cutoff]))[0].affectedRows;
  });

  // 4. leftover one-time codes
  await q('DELETE FROM pending_registrations WHERE expires_at < NOW()').catch(() => {});
  await q('DELETE FROM password_resets WHERE expires_at < NOW()').catch(() => {});

  // 5. reminder email on the day of the ride (confirmed bookings that haven't started yet)
  const due = await q("SELECT id FROM reservations WHERE status='confirmed' AND res_date=? AND TIME_FORMAT(res_time,'%H:%i') > ? AND reminder_sent_at IS NULL", [today, nowHM()]);
  out.reminders = 0;
  for (const r of due) {
    const claimed = await q('UPDATE reservations SET reminder_sent_at=NOW() WHERE id=? AND reminder_sent_at IS NULL', [r.id]);
    if (!claimed.affectedRows) continue;
    const m = await shape.loadForMail(r.id);
    if (m && await mail.sendReservation('reminder', m).catch(() => false)) out.reminders++;
  }

  lastRun = Date.now();
  return out;
}

// Called when staff load the dashboard: runs at most once every 6 hours per server instance.
async function retentionIfDue() {
  if (Date.now() - lastRun < 6 * 3600e3) return;
  lastRun = Date.now();
  try { await runRetention(); } catch (e) { console.error('Retention job failed:', e.message); }
}

module.exports = { runRetention, retentionIfDue };
