const router = require('express').Router();
const { q, tx } = require('../db');
const { staff, customer } = require('../auth');
const { HttpError, asyncH, pad, str, validEmail, validPhone, validDate, todayStr, yearNow, idFrom, MAX_DAYS, maxDateStr } = require('../util');
const tooFar = (date) => { if (date > maxDateStr()) throw new HttpError(400, `Bookings open up to ${MAX_DAYS} days ahead. Please choose an earlier date.`); };
const HOLD_MIN = 15;
// same-day rides must start a little ahead so staff can check the GCash receipt (the page asks for 30 min; 15 min here leaves time for paying)
const SAME_DAY_LEAD = 15;
const tooSoon = (date, time) => { if (date !== todayStr()) return false; const [h, m] = nowHM().split(':').map(Number); const [th, tm] = time.split(':').map(Number); return th * 60 + tm < h * 60 + m + SAME_DAY_LEAD; };
// Email the owner (at most once an hour) if availability checks keep failing, so a broken booking page is noticed fast
const AV_FAIL = { times: [], lastAlert: 0 };
function availabilityFailed(err) {
  const now = Date.now();
  AV_FAIL.times = AV_FAIL.times.filter((t) => now - t < 10 * 60e3).concat(now);
  if (AV_FAIL.times.length >= 3 && now - AV_FAIL.lastAlert > 60 * 60e3) {
    AV_FAIL.lastAlert = now;
    require('../mail').notifyOutage(String((err && err.message) || err)).catch(() => {});
  }
}
const { upload, saveImage, removeFile, getFile } = require('../files');
const shape = require('../shape');
const mail = require('../mail');
const { freeScooters, nowHM, timeProblem } = require('../availability');

// Public: prices + how many scooters are free right now
router.get('/public', asyncH(async (req, res) => {
  const packages = await q('SELECT * FROM packages WHERE active=1 ORDER BY id');
  const [{ n }] = await q("SELECT COUNT(*) AS n FROM scooters WHERE status='available' AND deleted_at IS NULL");
  const contact = process.env.CONTACT_EMAIL || process.env.NOTIFY_EMAIL || process.env.SMTP_USER || '';
  res.json({ packages: packages.map(shape.pkg), available: Number(n), contactEmail: contact });
}));

// Public: scooters free for a date + time + package (used by the booking form)
router.get('/availability', asyncH(async (req, res) => {
  const date = String(req.query.date || ''), time = String(req.query.time || '');
  if (!validDate(date) || !/^\d{2}:\d{2}$/.test(time)) throw new HttpError(400, 'Choose a date and time.');
  tooFar(date);
  const [p] = await q('SELECT minutes FROM packages WHERE id=? AND active=1', [idFrom(req.query.pkg)]);
  const { pool } = require('../db');
  try {
    res.json({ ...(await freeScooters(pool, date, time, p ? p.minutes : 60, 0, req.user && req.user.id)), maxDate: maxDateStr() });
  } catch (e) { availabilityFailed(e); throw e; }
}));

// Customer: their own reservations (newest first)
router.get('/my/reservations', customer, asyncH(async (req, res) => {
  const rows = await q(`SELECT r.*, DATE_FORMAT(r.res_date,'%Y-%m-%d') AS d, TIME_FORMAT(r.res_time,'%H:%i') AS t, p.minutes, DATE_FORMAT(r.refunded_at,'%b %e, %Y %l:%i %p') AS refunded_label, ${shape.REFUNDER_SQL}
                          FROM reservations r LEFT JOIN packages p ON p.id=r.package_id
                         WHERE r.user_id=? ORDER BY r.res_date DESC, r.res_time DESC LIMIT 100`, [req.user.id]);
  const ids = rows.map((r) => r.id);
  const riders = ids.length ? await q('SELECT reservation_id, name, discount_type FROM reservation_riders WHERE reservation_id IN (?) ORDER BY id', [ids]) : [];
  res.json({ reservations: rows.map((r) => ({
    ref: r.ref, status: r.status, pkgName: r.package_name, minutes: Number(r.minutes || 0), date: r.d, time: r.t, pax: r.pax,
    total: r.total, fee: r.fee, balance: r.balance, rejectReason: r.reject_reason || '', refund: shape.refundOf(r), gcash: shape.gcashOf(r),
    riders: riders.filter((x) => x.reservation_id === r.id).map((x) => ({ name: x.name, disc: x.discount_type || '' })),
  })) });
}));

// a customer may change a booking only while it is pending/confirmed and before its start time
async function ownChangeable(c, ref, userId) {
  const [[r]] = await c.query(`SELECT r.*, DATE_FORMAT(r.res_date,'%Y-%m-%d') AS d, TIME_FORMAT(r.res_time,'%H:%i') AS t
                                 FROM reservations r WHERE r.ref=? AND r.user_id=? FOR UPDATE`, [ref, userId]);
  if (!r) throw new HttpError(404, 'Reservation not found.');
  if (!['pending', 'confirmed'].includes(r.status)) throw new HttpError(409, 'Only pending or confirmed reservations can be changed.');
  if (r.d < todayStr() || (r.d === todayStr() && r.t <= nowHM())) throw new HttpError(409, 'This reservation has already started. Please visit our counter for help.');
  return r;
}

router.post('/my/reservations/:ref/cancel', customer, asyncH(async (req, res) => {
  const id = await tx(async (c) => {
    const r = await ownChangeable(c, String(req.params.ref), req.user.id);
    await c.query("UPDATE reservations SET status='cancelled' WHERE id=?", [r.id]);
    const [ids] = await c.query('SELECT id, id_file FROM reservation_riders WHERE reservation_id=? AND id_file IS NOT NULL', [r.id]);
    for (const x of ids) {   // RA 10173: the ID photo is no longer needed
      await c.query("DELETE FROM files WHERE name=? AND kind='ids'", [x.id_file]);
      await c.query("UPDATE reservation_riders SET id_file=NULL, id_deleted_at=NOW(), id_checked_by_id=NULL WHERE id=?", [x.id]);   // removed by the system (customer cancelled)
    }
    return r.id;
  });
  const m = await shape.loadForMail(id);
  if (m) await Promise.all([mail.sendReservation('cancelled', m).catch(() => {}), mail.notifyStaffChange(m, 'cancelled').catch(() => {})]);
  res.json({ ok: true });
}));

router.post('/my/reservations/:ref/reschedule', customer, asyncH(async (req, res) => {
  const d = req.body || {}, date = String(d.date || ''), time = String(d.time || '');
  if (!validDate(date) || date < todayStr()) throw new HttpError(400, 'Please choose today or a future date.');
  tooFar(date);
  if (!/^\d{2}:\d{2}$/.test(time) || time < '11:00' || time > '20:00') throw new HttpError(400, 'Please choose a time between 11:00 AM and 8:00 PM.');
  if (tooSoon(date, time)) throw new HttpError(400, 'Same-day rides need to start at least 30 minutes from now. Please choose a later time.');
  const id = await tx(async (c) => {
    await c.query('SELECT n FROM ref_seq WHERE id = 1 FOR UPDATE');
    const r = await ownChangeable(c, String(req.params.ref), req.user.id);
    const [[p]] = await c.query('SELECT minutes FROM packages WHERE id=?', [r.package_id]);
    const tp = timeProblem(time, p ? p.minutes : 60, r.package_name);
    if (tp) throw new HttpError(400, tp);
    const { free } = await freeScooters(c, date, time, p ? p.minutes : 60, r.id, req.user.id);
    if (r.pax > free) throw new HttpError(409, free ? `Only ${free} scooter${free === 1 ? ' is' : 's are'} free at that time. Please pick another time.` : 'All scooters are booked at that time. Please pick another time.');
    await c.query('UPDATE reservations SET res_date=?, res_time=?, reminder_sent_at=NULL WHERE id=?', [date, time + ':00', r.id]);
    return r.id;
  });
  const m = await shape.loadForMail(id);
  if (m) await Promise.all([mail.sendReservation('rescheduled', m).catch(() => {}), mail.notifyStaffChange(m, 'rescheduled').catch(() => {})]);
  res.json({ ok: true });
}));

// Customer: get a reference number to put in the GCash note before paying.
// The scooters are also held for HOLD_MIN minutes so nobody else can take them while the customer pays.
// Sending an earlier unused ref again refreshes its hold (e.g. after going back to change the time).
router.post('/reservations/ref', customer, asyncH(async (req, res) => {
  const b = req.body || {};
  const date = String(b.date || ''), time = String(b.time || ''), pax = Number(b.pax), prev = String(b.ref || '');
  const wantsHold = validDate(date) && /^\d{2}:\d{2}$/.test(time) && pax >= 1 && pax <= 20;
  let p = null;
  if (wantsHold) {
    if (date < todayStr()) throw new HttpError(400, 'Please choose today or a future date.');
    tooFar(date);
    [p] = await q('SELECT id, name, minutes FROM packages WHERE id=? AND active=1', [idFrom(b.pkgKey)]);
    if (!p) throw new HttpError(400, 'Please choose a valid package.');
    const tp = timeProblem(time, p.minutes, p.name);
    if (tp) throw new HttpError(400, tp);
  }
  const out = await tx(async (c) => {
    const [rows] = await c.query('SELECT n FROM ref_seq WHERE id = 1 FOR UPDATE');
    if (wantsHold) {
      const { free } = await freeScooters(c, date, time, p.minutes, 0, req.user.id);
      if (pax > free) throw new HttpError(409, free ? `Sorry, only ${free} scooter${free === 1 ? ' is' : 's are'} free at that time now. Please go back and lower the number or pick another time.` : 'Sorry, those scooters were just booked. Please go back and pick another time.');
    }
    const hold = wantsHold ? [date, time + ':00', Number(p.minutes) || 0, pax] : [null, null, null, null];
    if (/^LR-\d{4}-\d{4}$/.test(prev)) {
      const [u] = await c.query(`UPDATE ref_issued SET hold_date=?, hold_time=?, hold_minutes=?, hold_pax=?, hold_until=${wantsHold ? `DATE_ADD(NOW(), INTERVAL ${HOLD_MIN} MINUTE)` : 'NULL'}
                                  WHERE ref=? AND user_id=? AND used=0`, [...hold, prev, req.user.id]);
      if (u.affectedRows === 1) return prev;
    }
    const next = Number(rows[0].n) + 1;
    await c.query('UPDATE ref_seq SET n = ? WHERE id = 1', [next]);
    const ref = `LR-${yearNow()}-${pad(next, 4)}`;
    await c.query(`INSERT INTO ref_issued (ref,user_id,hold_date,hold_time,hold_minutes,hold_pax,hold_until)
                   VALUES (?,?,?,?,?,?,${wantsHold ? `DATE_ADD(NOW(), INTERVAL ${HOLD_MIN} MINUTE)` : 'NULL'})`, [ref, req.user.id, ...hold]);
    return ref;
  });
  res.json({ ref: out, holdSeconds: wantsHold ? HOLD_MIN * 60 : 0 });
}));

// Customer: submit a reservation (JSON in field "data" + image files)
router.post('/reservations', customer, upload.any(), asyncH(async (req, res) => {
  let d;
  try { d = JSON.parse((req.body || {}).data || '{}'); } catch (_) { throw new HttpError(400, 'Invalid reservation data.'); }
  const files = {};
  (req.files || []).forEach((f) => { files[f.fieldname] = f; });
  const saved = [];
  try {
    const date = String(d.date || ''), time = String(d.time || '');
    if (!validDate(date) || date < todayStr()) throw new HttpError(400, 'Please choose today or a future date.');
    tooFar(date);
    if (!/^\d{2}:\d{2}$/.test(time) || time < '11:00' || time > '20:00') throw new HttpError(400, 'Reservations are only accepted between 11:00 AM and 8:00 PM.');
    if (tooSoon(date, time)) throw new HttpError(400, 'That start time is too soon. Same-day rides need to start at least 30 minutes from now; please choose a later time or another date.');
    const riders = Array.isArray(d.riders) ? d.riders : [];
    const pax = riders.length;
    if (pax < 1 || pax > 20 || Number(d.pax) !== pax) throw new HttpError(400, 'Rider details do not match the number of scooters.');
    const ref = String(d.ref || '');
    if (!/^LR-\d{4}-\d{4}$/.test(ref)) throw new HttpError(400, 'Missing reference number. Please go back and try again.');
    if (!files.receipt) throw new HttpError(400, 'Please upload your GCash receipt.');
    // where the fee came from — staff match it to their GCash inbox, and refunds are sent back here
    const g = d.gcash || {}, gNum = String(g.number || '').replace(/\D/g, ''), gName = str(g.name, 120), gRef = String(g.ref || '').replace(/\D/g, '');
    if (!/^09\d{9}$/.test(gNum)) throw new HttpError(400, 'Please enter the 11-digit GCash number you paid from (starts with 09).');
    if (gName.length < 2) throw new HttpError(400, 'Please enter the name on your GCash account.');
    if (!/^\d{10,20}$/.test(gRef)) throw new HttpError(400, 'Please enter the GCash reference number from your receipt.');

    const [p] = await q('SELECT * FROM packages WHERE id=? AND active=1', [idFrom(d.pkgKey)]);
    if (!p) throw new HttpError(400, 'Please choose a valid package.');
    const tp = timeProblem(time, p.minutes, p.name);
    if (tp) throw new HttpError(400, tp);

    // The account holder is the contact for the whole booking (RA 10173: collect only what is needed).
    // Rider names are optional, except for a rider claiming a discount (the name must match the ID).
    const [holder] = await q('SELECT first_name, last_name, phone, email FROM users WHERE id=?', [req.user.id]);
    const holderName = holder.first_name + ' ' + holder.last_name;
    const clean = riders.map((r, i) => {
      const disc = ['senior', 'pwd', 'student'].includes(r.disc) ? r.disc : '';
      let name = str(r.name, 120);
      if (disc && !name) throw new HttpError(400, `Scooter ${i + 1}: please enter the rider's name as shown on their ID.`);
      if (!name) name = i === 0 ? holderName : `${holderName} — Rider ${i + 1}`;
      const phone = i === 0 ? holder.phone : '', email = i === 0 ? holder.email : '';
      if (disc && !files['id_' + i]) throw new HttpError(400, `Rider ${i + 1}: a valid ID is required for the ${disc} discount.`);
      if (disc && r.consent !== true) throw new HttpError(400, `Rider ${i + 1}: please agree to the Privacy Notice to upload a valid ID.`);
      return { name, phone, email, disc };
    });

    // Save the images (validated) — prices are always recalculated here, never trusted from the browser
    const receiptFile = await saveImage('receipts', files.receipt); saved.push(['receipts', receiptFile]);
    for (let i = 0; i < clean.length; i++) {
      if (clean[i].disc) { clean[i].idFile = await saveImage('ids', files['id_' + i]); saved.push(['ids', clean[i].idFile]); }
    }
    const total = clean.reduce((s, r) => s + (r.disc ? p.discount_rate : p.regular_rate), 0);
    const fee = 100 * pax, balance = Math.max(0, total - fee);

    const reservationId = await tx(async (c) => {
      // one booking at a time: lock the reference counter so two people can't take the same last scooters
      await c.query('SELECT n FROM ref_seq WHERE id = 1 FOR UPDATE');
      const { free } = await freeScooters(c, date, time, p.minutes, 0, req.user.id);
      if (pax > free) throw new HttpError(409, free ? `Only ${free} scooter${free === 1 ? ' is' : 's are'} free at that time. Please lower the number or pick another time.` : 'All scooters are booked at that time. Please pick another time or date.');
      const [u] = await c.query('UPDATE ref_issued SET used=1 WHERE ref=? AND user_id=? AND used=0', [ref, req.user.id]);
      if (u.affectedRows !== 1) throw new HttpError(409, 'This reference number was already used. Please start a new reservation.');
      const [ins] = await c.query(
        `INSERT INTO reservations (ref,user_id,package_id,package_name,res_date,res_time,pax,total,fee,balance,status,receipt_file,gcash_number,gcash_name,gcash_ref)
         VALUES (?,?,?,?,?,?,?,?,?,?, 'pending', ?,?,?,?)`,
        [ref, req.user.id, p.id, p.name, date, time + ':00', pax, total, fee, balance, receiptFile, gNum, gName, gRef]);
      for (const r of clean) {
        await c.query(`INSERT INTO reservation_riders (reservation_id,name,phone,email,discount_type,id_file,id_consent_at) VALUES (?,?,?,?,?,?,${r.disc ? 'NOW()' : 'NULL'})`,
          [ins.insertId, r.name, r.phone, r.email, r.disc || null, r.idFile || null]);
      }
      return ins.insertId;
    });

    // Automatic emails (do not block or break the booking if they fail)
    // Automatic emails: finished before replying, because serverless hosts may stop work after the reply is sent
    try { const m = await shape.loadForMail(reservationId); if (m) await Promise.allSettled([mail.sendReservation('received', m), mail.notifyStaff(m)]); }
    catch (e) { console.error('[mail]', e.message); }
    res.status(201).json({ ok: true, ref });
  } catch (e) {
    await Promise.all(saved.map(([k, f]) => removeFile(k, f)));
    throw e;
  }
}));

// Receipts / IDs / payment proofs are private: staff and owner only
router.get('/files/:kind/:name', staff, asyncH(async (req, res) => {
  const f = await getFile(req.params.kind, req.params.name);
  if (!f) throw new HttpError(404, 'File not found.');
  res.set('Content-Type', f.mime);
  res.set('Cache-Control', 'private, max-age=3600');
  res.send(f.data);
}));
module.exports = router;
