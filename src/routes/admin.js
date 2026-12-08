// Everything the Owner / Staff management system needs.
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { q, tx } = require('../db');
const { staff, owner } = require('../auth');
const { HttpError, asyncH, str, validEmail, validPhone, addMins, idFrom, overtimeFee } = require('../util');
const { upload, saveImage, removeFile } = require('../files');
const shape = require('../shape');
const mail = require('../mail');
const { retentionIfDue } = require('../retention');

/* ───────── helpers ───────── */
// A scooter is Rented while it has an active rental, Maintenance while an issue is Ongoing, otherwise Available.
async function syncScooter(c, scooterId) {
  const [a] = await c.query("SELECT 1 FROM rentals WHERE scooter_id=? AND status='active' LIMIT 1", [scooterId]);
  const [m] = await c.query("SELECT 1 FROM maintenance_logs WHERE scooter_id=? AND status='ongoing' LIMIT 1", [scooterId]);
  await c.query('UPDATE scooters SET status=? WHERE id=?', [a.length ? 'rented' : m.length ? 'maintenance' : 'available', scooterId]);
}
const findScooter = async (c, unit) => ((await c.query('SELECT * FROM scooters WHERE unit=? AND deleted_at IS NULL FOR UPDATE', [String(unit)]))[0][0]);
const body = (req) => req.body || {};

/* ───────── load everything for the screens ───────── */
router.get('/admin/bootstrap', staff, asyncH(async (req, res) => {
  const isOwner = req.user.role === 'owner';
  await retentionIfDue();   // expire old pending bookings, erase old contact details (see src/retention.js)
  const [packages, renters, scooters, rentals, maint, resRows, pays, hist] = await Promise.all([
    q('SELECT * FROM packages WHERE active=1 ORDER BY id'),
    q("SELECT id,first_name,last_name,phone,email FROM users WHERE role='customer' ORDER BY first_name,last_name"),
    q(`SELECT s.*, r.id AS rid FROM scooters s LEFT JOIN rentals r ON r.scooter_id=s.id AND r.status='active' WHERE s.deleted_at IS NULL ORDER BY s.unit`),
    q(`${shape.RENTAL_SQL} WHERE r.status='active' OR r.id > (SELECT CAST(COALESCE(MAX(id),0) AS SIGNED)-200 FROM rentals) ORDER BY r.id`),
    q(`SELECT m.*, s.unit, DATE_FORMAT(m.reported_at,'%b %e, %Y') AS rep FROM maintenance_logs m JOIN scooters s ON s.id=m.scooter_id ORDER BY m.id DESC LIMIT 300`),
    q(`SELECT r.*, u.first_name, u.last_name, u.phone AS uphone, u.email AS uemail,
         DATE_FORMAT(r.res_date,'%Y-%m-%d') AS d, TIME_FORMAT(r.res_time,'%H:%i') AS t, UNIX_TIMESTAMP(r.created_at)*1000 AS created_ms, DATE_FORMAT(r.refunded_at,'%b %e, %Y %l:%i %p') AS refunded_label, ${shape.REFUNDER_SQL}
       FROM reservations r JOIN users u ON u.id=r.user_id ORDER BY r.id DESC LIMIT 300`),
    q(`SELECT p.*, DATE_FORMAT(paid_at,'%Y-%m-%d') AS d, DATE_FORMAT(paid_at,'%l:%i %p') AS t FROM payments p ORDER BY p.id DESC LIMIT 3000`),
    isOwner ? q(`SELECT h.*, p.name, DATE_FORMAT(h.changed_at,'%b %e, %Y') AS d, TRIM(CONCAT(COALESCE(u.first_name,''),' ',COALESCE(u.last_name,''))) AS by_name FROM price_history h JOIN packages p ON p.id=h.package_id LEFT JOIN users u ON u.id=h.changed_by ORDER BY h.id DESC LIMIT 100`) : Promise.resolve([]),
  ]);
  const ids = resRows.map((r) => r.id);
  const riders = ids.length ? await q("SELECT rr.*, DATE_FORMAT(rr.id_deleted_at,'%b %e, %Y %l:%i %p') AS del_label, CONCAT(cu.first_name,' ',cu.last_name) AS checked_by_name FROM reservation_riders rr LEFT JOIN users cu ON cu.id=rr.id_checked_by_id WHERE rr.reservation_id IN (?) ORDER BY rr.id", [ids]) : [];
  res.json({
    packages: packages.map(shape.pkg),
    renters: renters.map((u) => ({ id: u.id, first: u.first_name, last: u.last_name, phone: u.phone, email: u.email })),
    scooters: scooters.map(shape.scooter),
    rentals: rentals.map(shape.rental),
    maintenance: maint.map(shape.maint),
    reservations: resRows.map((r) => shape.reservation(r, riders.filter((x) => x.reservation_id === r.id))),
    payments: pays.map(shape.payment),
    priceHistory: hist.map((h) => ({ date: h.d, pkg: h.name, by: h.by_name || 'Admin', or: h.old_regular, nr: h.new_regular, od: h.old_discount, nd: h.new_discount })),
  });
}));

/* ───────── reservations ───────── */
async function decide(ref, to, checkerId, checker, reason, refund) {
  const info = await tx(async (c) => {
    const [rows] = await c.query(
      `SELECT r.*, u.first_name, u.last_name FROM reservations r JOIN users u ON u.id=r.user_id WHERE r.ref=? FOR UPDATE`, [ref]);
    const r = rows[0];
    if (!r) throw new HttpError(404, 'Reservation not found.');
    if (r.status !== 'pending') throw new HttpError(409, 'Only pending reservations can be confirmed or rejected.');
    if (to === 'confirmed') {   // a discount is only given after staff check and verify the rider's ID
      const [[{ n }]] = await c.query('SELECT COUNT(*) AS n FROM reservation_riders WHERE reservation_id=? AND discount_type IS NOT NULL AND id_verified=0', [r.id]);
      if (Number(n)) throw new HttpError(409, `Please verify ${n > 1 ? 'all ' + n + ' discount IDs' : 'the discount ID'} before confirming. If an ID isn't valid, reject the booking instead.`);
    }
    if (to === 'rejected') await c.query('UPDATE reservations SET status=?, reject_reason=?, refund_status=? WHERE id=?', ['rejected', reason, refund ? 'pending' : 'none', r.id]);
    else await c.query('UPDATE reservations SET status=? WHERE id=?', [to, r.id]);
    // Privacy (RA 10173): the valid-ID photos were only needed to check the discount, so they are
    // permanently deleted now. Only a record of who checked them and when is kept.
    const [ids] = await c.query('SELECT id, id_file FROM reservation_riders WHERE reservation_id=? AND id_file IS NOT NULL', [r.id]);
    for (const x of ids) {
      await c.query('DELETE FROM files WHERE name=? AND kind=?', [x.id_file, 'ids']);
      await c.query('UPDATE reservation_riders SET id_file=NULL, id_deleted_at=NOW(), id_checked_by_id=? WHERE id=?', [checkerId, x.id]);
    }
    if (to === 'confirmed') {   // the GCash reservation fee now counts as a payment
      await c.query(
        "INSERT INTO payments (reservation_id,customer_name,package_name,method,amount,type,proof_file,gcash_ref) VALUES (?,?,?,'gcash',?,'reservation_fee',?,?)",
        [r.id, r.first_name + ' ' + r.last_name, 'Reservation fee', r.fee, r.receipt_file, r.gcash_ref || null]);
    }
    return r;
  });
  try {
    const m = await shape.loadForMail(info.id);
    if (m) await mail.sendReservation(to, m);
    if (m && to === 'rejected' && refund) await mail.notifyRefundDue(m, `Reservation ${m.ref} was rejected by ${checker} with a refund.`);
  } catch (e) { console.error('[mail]', e.message); }
}
router.post('/reservations/:ref/confirm', staff, asyncH(async (req, res) => { await decide(req.params.ref, 'confirmed', req.user.id, req.user.first_name + ' ' + req.user.last_name); res.json({ ok: true }); }));
router.post('/reservations/:ref/reject', staff, asyncH(async (req, res) => {
  const reason = str((req.body || {}).reason, 500);
  if (reason.length < 5) throw new HttpError(400, 'Please tell the customer why the reservation was rejected.');
  const refund = (req.body || {}).refund;
  if (typeof refund !== 'boolean') throw new HttpError(400, 'Please choose whether the reservation fee will be refunded.');
  await decide(req.params.ref, 'rejected', req.user.id, req.user.first_name + ' ' + req.user.last_name, reason, refund);
  res.json({ ok: true });
}));

// Owner: an expired booking's receipt turned out to be invalid, so no refund is due
router.post('/reservations/:ref/no-refund', owner, asyncH(async (req, res) => {
  const why = str((req.body || {}).reason, 500) || 'We could not find a valid GCash payment for this booking.';
  await tx(async (c) => {
    const [[r]] = await c.query('SELECT id, refund_status FROM reservations WHERE ref=? FOR UPDATE', [req.params.ref]);
    if (!r) throw new HttpError(404, 'Reservation not found.');
    if (r.refund_status !== 'pending') throw new HttpError(409, 'This reservation has no refund waiting.');
    await c.query("UPDATE reservations SET refund_status='none', reject_reason=? WHERE id=?", [why, r.id]);
  });
  res.json({ ok: true });
}));

// Owner: the reservation fee was sent back to the customer's GCash
router.post('/reservations/:ref/refunded', owner, asyncH(async (req, res) => {
  const gref = str((req.body || {}).gcashRef, 60);
  const id = await tx(async (c) => {
    const [[r]] = await c.query('SELECT id, status, refund_status FROM reservations WHERE ref=? FOR UPDATE', [req.params.ref]);
    if (!r) throw new HttpError(404, 'Reservation not found.');
    if (r.refund_status !== 'pending') throw new HttpError(409, r.refund_status === 'refunded' ? 'This refund was already marked as sent.' : 'This reservation has no refund to send.');
    await c.query("UPDATE reservations SET refund_status='refunded', refund_ref=?, refunded_at=NOW(), refunded_by_id=? WHERE id=?",
      [gref || null, req.user.id, r.id]);
    return r.id;
  });
  try { const m = await shape.loadForMail(id); if (m) await mail.sendReservation('refunded', m); } catch (e) { console.error('[mail]', e.message); }
  res.json({ ok: true });
}));

router.post('/reservations/:ref/riders/:i/verify', staff, asyncH(async (req, res) => {
  const rows = await q('SELECT rr.id, rr.id_verified, rr.discount_type, rr.id_file, r.status FROM reservation_riders rr JOIN reservations r ON r.id=rr.reservation_id WHERE r.ref=? ORDER BY rr.id', [req.params.ref]);
  const x = rows[parseInt(req.params.i, 10)];
  if (!x || !x.discount_type) throw new HttpError(404, 'Rider not found.');
  if (x.status !== 'pending' || !x.id_file) throw new HttpError(409, 'This ID was already checked and its photo has been deleted.');
  await q('UPDATE reservation_riders SET id_verified=? WHERE id=?', [x.id_verified ? 0 : 1, x.id]);
  res.json({ ok: true });
}));

/* ───────── renters (walk-in accounts) ───────── */
router.post('/renters', staff, asyncH(async (req, res) => {
  const b = body(req);
  const first = str(b.first, 80), last = str(b.last, 80), phone = String(b.phone || ''), email = str(b.email, 190).toLowerCase(), pw = String(b.password || '');
  if (!first || !last) throw new HttpError(400, 'First and last name are required.');
  if (!validPhone(phone)) throw new HttpError(400, 'Contact number must be 11 digits starting with 09.');
  if (!validEmail(email)) throw new HttpError(400, 'Please enter a valid email address.');
  if (pw.length < 8 || pw.length > 72) throw new HttpError(400, 'Password must be 8–72 characters.');
  if ((await q('SELECT id FROM users WHERE email=?', [email])).length) throw new HttpError(409, 'This email is already registered.');
  await q('INSERT INTO users (email,password_hash,role,first_name,last_name,phone,notes,created_by) VALUES (?,?,?,?,?,?,?,?)',
    [email, await bcrypt.hash(pw, 10), 'customer', first, last, phone, str(b.notes, 500) || null, req.user.id]);
  res.status(201).json({ ok: true });
}));

/* ───────── rentals ───────── */
router.post('/rentals/start', staff, upload.single('proof'), asyncH(async (req, res) => {
  let d;
  try { d = JSON.parse(body(req).data || '{}'); } catch (_) { throw new HttpError(400, 'Invalid request.'); }
  const source = d.source === 'reservation' ? 'reservation' : 'walkin';
  const method = d.method === 'gcash' ? 'gcash' : 'cash';
  const timeIn = String(d.timeIn || '');
  if (!/^\d{2}:\d{2}$/.test(timeIn)) throw new HttpError(400, 'Please set a valid Time In.');
  const units = Array.isArray(d.units) ? d.units.map(String) : [];
  let proofFile = null;
  if (req.file) proofFile = await saveImage('proofs', req.file);
  try {
    const out = await tx(async (c) => {
      let pkg, riders, resv = null;
      if (source === 'reservation') {
        const [rr] = await c.query('SELECT * FROM reservations WHERE ref=? FOR UPDATE', [String(d.resRef || '')]);
        resv = rr[0];
        if (!resv) throw new HttpError(404, 'Reservation not found.');
        if (resv.status !== 'confirmed') throw new HttpError(409, 'Only confirmed reservations can be started.');
        pkg = (await c.query('SELECT * FROM packages WHERE id=?', [resv.package_id]))[0][0];
        const [rd] = await c.query('SELECT * FROM reservation_riders WHERE reservation_id=? ORDER BY id', [resv.id]);
        riders = rd.map((x) => ({ name: x.name, disc: !!x.discount_type, userId: null }));
      } else {
        pkg = (await c.query('SELECT * FROM packages WHERE id=? AND active=1', [idFrom(d.pkgKey)]))[0][0];
        if (!pkg) throw new HttpError(400, 'Choose a valid package.');
        const list = Array.isArray(d.riders) ? d.riders : [];
        if (!list.length || list.length > 20) throw new HttpError(400, 'Choose how many scooters to rent.');
        riders = [];
        for (const r of list) {
          const u = (await c.query("SELECT id,first_name,last_name FROM users WHERE id=? AND role='customer'", [Number(r.renterId) || 0]))[0][0];
          if (!u) throw new HttpError(400, 'Select a renter for every scooter.');
          riders.push({ name: u.first_name + ' ' + u.last_name, disc: !!r.disc, userId: u.id });
        }
      }
      if (units.length !== riders.length) throw new HttpError(400, 'Each rider needs a scooter.');
      if (new Set(units).size !== units.length) throw new HttpError(400, 'Each rider needs a different scooter.');
      const scs = [];
      for (const u of units) {
        const s = await findScooter(c, u);
        if (!s || s.status !== 'available') throw new HttpError(409, `${u} is not available.`);
        scs.push(s);
      }
      const prices = riders.map((r) => (r.disc ? pkg.discount_rate : pkg.regular_rate));
      const dues = prices.map((p) => (resv ? Math.max(0, p - 100) : p));
      if (method === 'gcash' && dues.some((x) => x > 0) && !proofFile) throw new HttpError(400, 'Upload the GCash proof of payment.');
      const timeOut = pkg.minutes > 0 ? addMins(timeIn, pkg.minutes) + ':00' : null;
      for (let i = 0; i < riders.length; i++) {
        const r = riders[i];
        const params = [scs[i].id, r.userId, r.name, pkg.id, pkg.name, resv ? resv.id : null, source, timeIn + ':00', timeOut];
        if (pkg.minutes > 0) params.push(pkg.minutes);
        params.push(prices[i], method);
        const [ins] = await c.query(
          `INSERT INTO rentals (scooter_id,user_id,renter_name,package_id,package_name,reservation_id,source,time_in,time_out,started_at,ends_at,amount,method,status)
           VALUES (?,?,?,?,?,?,?,?,?,NOW(),${pkg.minutes > 0 ? 'DATE_ADD(NOW(), INTERVAL ? MINUTE)' : 'NULL'},?,?,'active')`, params);
        await c.query("UPDATE scooters SET status='rented' WHERE id=?", [scs[i].id]);
        if (dues[i] > 0) {
          await c.query('INSERT INTO payments (rental_id,reservation_id,customer_name,package_name,method,amount,type,proof_file) VALUES (?,?,?,?,?,?,?,?)',
            [ins.insertId, resv ? resv.id : null, r.name, pkg.name, method, dues[i], r.disc ? 'discounted' : 'regular', method === 'gcash' ? proofFile : null]);
        }
      }
      if (resv) await c.query("UPDATE reservations SET status='started' WHERE id=?", [resv.id]);
      return { ok: true, count: riders.length };
    });
    res.json(out);
  } catch (e) {
    await removeFile('proofs', proofFile);
    throw e;
  }
}));

router.post('/rentals/:code/end', staff, upload.single('proof'), asyncH(async (req, res) => {
  let out = { ok: true, overtime: 0, late: 0 };
  const gcash = body(req).method === 'gcash', gRef = String(body(req).gcashRef || '').replace(/\D/g, '');
  let proofFile = null;
  if (gcash && req.file) proofFile = await saveImage('proofs', req.file);
  await tx(async (c) => {
    const [rows] = await c.query('SELECT * FROM rentals WHERE id=? FOR UPDATE', [idFrom(req.params.code)]);
    const r = rows[0];
    if (!r) throw new HttpError(404, 'Rental not found.');
    if (r.status !== 'active') throw new HttpError(409, 'This rental has already ended.');
    // Overtime: minutes past the timer's end, measured on the database clock
    let fee = 0, late = 0;
    if (r.ends_at) {
      const [[t]] = await c.query('SELECT GREATEST(0, TIMESTAMPDIFF(SECOND, ends_at, NOW())) AS s FROM rentals WHERE id=?', [r.id]);
      late = Math.floor(Number(t.s) / 60);
      const rate = async (mins, dflt) => {
        const [p] = await c.query('SELECT regular_rate FROM packages WHERE minutes=? AND active=1 ORDER BY id LIMIT 1', [mins]);
        return p.length ? p[0].regular_rate : dflt;
      };
      fee = overtimeFee(late, await rate(30, 125), await rate(60, 200));
    }
    await c.query("UPDATE rentals SET status='completed', ended_at=NOW(), overtime_fee=? WHERE id=?", [fee, r.id]);
    if (fee > 0) {
      if (gcash && !proofFile) throw new HttpError(400, `This rental has a ${fee} peso overtime fee. Please attach the GCash receipt, or choose Cash.`);
      if (gcash && !/^\d{10,20}$/.test(gRef)) throw new HttpError(400, 'Please enter the GCash reference number from the overtime receipt.');
      await c.query("INSERT INTO payments (rental_id,reservation_id,customer_name,package_name,method,amount,type,proof_file,gcash_ref) VALUES (?,?,?,?,?,?,'overtime',?,?)",
        [r.id, r.reservation_id, r.renter_name, `${r.package_name} — Overtime (${late} min)`, gcash ? 'gcash' : 'cash', fee, gcash ? proofFile : null, gcash ? gRef : null]);
    }
    out = { ok: true, overtime: fee, late };
    await c.query('UPDATE scooters SET trips=trips+1, hours=hours+TIMESTAMPDIFF(SECOND,(SELECT started_at FROM rentals WHERE id=?),NOW())/3600 WHERE id=?', [r.id, r.scooter_id]);
    await syncScooter(c, r.scooter_id);
  }).catch(async (e) => { if (proofFile) await removeFile('proofs', proofFile).catch(() => {}); throw e; });
  if (proofFile && !out.overtime) await removeFile('proofs', proofFile).catch(() => {});
  res.json(out);
}));

router.post('/rentals/:code/timer', staff, asyncH(async (req, res) => {
  const secs = Math.floor(Number(body(req).seconds));
  if (!(secs >= 0) || secs > 86400) throw new HttpError(400, 'Enter a valid timer (up to 24 hours).');
  const id = idFrom(req.params.code);
  const r = (await q("SELECT id FROM rentals WHERE id=? AND status='active'", [id]))[0];
  if (!r) throw new HttpError(404, 'Active rental not found.');
  if (secs > 0) await q('UPDATE rentals SET ends_at=DATE_ADD(NOW(), INTERVAL ? SECOND), time_out=TIME(DATE_ADD(NOW(), INTERVAL ? SECOND)) WHERE id=?', [secs, secs, id]);
  else await q('UPDATE rentals SET ends_at=NULL, time_out=NULL WHERE id=?', [id]);
  res.json({ ok: true });
}));

/* ───────── scooters ───────── */
const UNIT_RE = /^[A-Za-z0-9 _-]{1,40}$/;
router.post('/scooters', staff, asyncH(async (req, res) => {
  const b = body(req), unit = str(b.unit, 40).toUpperCase();
  if (!UNIT_RE.test(unit)) throw new HttpError(400, 'Unit ID is required (letters, numbers, dash).');
  if ((await q('SELECT id FROM scooters WHERE unit=?', [unit])).length) throw new HttpError(409, 'This unit ID already exists.');
  await q('INSERT INTO scooters (unit,color,trips,hours) VALUES (?,?,?,?)', [unit, str(b.color, 40), Math.max(0, parseInt(b.trips, 10) || 0), Math.max(0, parseFloat(b.hours) || 0)]);
  res.status(201).json({ ok: true });
}));
router.put('/scooters/:unit', staff, asyncH(async (req, res) => {
  const b = body(req);
  const r = await q('UPDATE scooters SET color=?, trips=?, hours=? WHERE unit=? AND deleted_at IS NULL', [str(b.color, 40), Math.max(0, parseInt(b.trips, 10) || 0), Math.max(0, parseFloat(b.hours) || 0), req.params.unit]);
  if (!r.affectedRows) throw new HttpError(404, 'Scooter not found.');
  res.json({ ok: true });
}));
router.delete('/scooters/:unit', staff, asyncH(async (req, res) => {
  await tx(async (c) => {
    const s = await findScooter(c, req.params.unit);
    if (!s) throw new HttpError(404, 'Scooter not found.');
    if (s.status === 'rented') throw new HttpError(409, 'End the active rental before deleting this scooter.');
    // soft delete: keeps rental / maintenance history, frees the unit ID for reuse
    await c.query("UPDATE scooters SET deleted_at=NOW(), unit=CONCAT(unit,'#del',id) WHERE id=?", [s.id]);
  });
  res.json({ ok: true });
}));
router.post('/scooters/:unit/resolve', staff, asyncH(async (req, res) => {
  await tx(async (c) => {
    const s = await findScooter(c, req.params.unit);
    if (!s) throw new HttpError(404, 'Scooter not found.');
    await c.query("UPDATE maintenance_logs SET status='resolved' WHERE scooter_id=? AND status='ongoing'", [s.id]);
    await syncScooter(c, s.id);
  });
  res.json({ ok: true });
}));

/* ───────── maintenance ───────── */
const PRI = ['high', 'medium', 'low'], STA = ['ongoing', 'scheduled', 'resolved'];   // the screens send 'High', 'Ongoing', …
async function saveMaint(req, res, id) {
  const b = body(req), issue = str(b.issue, 500), st = String(b.status || '').toLowerCase(), pr = String(b.priority || '').toLowerCase(),
    status = STA.includes(st) ? st : 'ongoing', priority = PRI.includes(pr) ? pr : 'high';
  if (!issue) throw new HttpError(400, 'Issue description is required.');
  await tx(async (c) => {
    const s = await findScooter(c, b.unit);
    if (!s) throw new HttpError(404, 'Scooter not found.');
    if (status === 'ongoing' && s.status === 'rented') throw new HttpError(409, `${s.unit} is currently rented — end the rental first.`);
    let old = null;
    if (id) {
      const m = (await c.query('SELECT * FROM maintenance_logs WHERE id=? FOR UPDATE', [id]))[0][0];
      if (!m) throw new HttpError(404, 'Log not found.');
      old = m.scooter_id;
      await c.query('UPDATE maintenance_logs SET scooter_id=?, issue=?, technician=?, priority=?, status=? WHERE id=?', [s.id, issue, str(b.tech, 80), priority, status, id]);
    } else {
      await c.query('INSERT INTO maintenance_logs (scooter_id,issue,technician,priority,status) VALUES (?,?,?,?,?)', [s.id, issue, str(b.tech, 80), priority, status]);
    }
    await syncScooter(c, s.id);
    if (old && old !== s.id) await syncScooter(c, old);
  });
  res.json({ ok: true });
}
router.post('/maintenance', staff, asyncH((req, res) => saveMaint(req, res, null)));
router.put('/maintenance/:code', staff, asyncH((req, res) => saveMaint(req, res, idFrom(req.params.code))));
router.post('/maintenance/:code/resolve', staff, asyncH(async (req, res) => {
  await tx(async (c) => {
    const m = (await c.query('SELECT * FROM maintenance_logs WHERE id=? FOR UPDATE', [idFrom(req.params.code)]))[0][0];
    if (!m) throw new HttpError(404, 'Log not found.');
    await c.query("UPDATE maintenance_logs SET status='resolved' WHERE id=?", [m.id]);
    await syncScooter(c, m.scooter_id);
  });
  res.json({ ok: true });
}));

/* ───────── packages (owner only) ───────── */
const rate = (v) => { const n = parseInt(v, 10); if (!(n > 0 && n < 1000000)) throw new HttpError(400, 'Enter valid prices.'); return n; };
router.post('/packages', owner, asyncH(async (req, res) => {
  const b = body(req), name = str(b.name, 80), mins = parseInt(b.mins, 10);
  if (!name || !(mins >= 0 && mins <= 1440)) throw new HttpError(400, 'Enter a name and a duration in minutes (0 = unlimited).');
  const reg = rate(b.reg), disc = rate(b.disc);
  await tx(async (c) => {
    const [ins] = await c.query('INSERT INTO packages (name,minutes,regular_rate,discount_rate) VALUES (?,?,?,?)', [name, mins, reg, disc]);
    // history: a new package is recorded with old prices of 0
    await c.query('INSERT INTO price_history (package_id,old_regular,new_regular,old_discount,new_discount,changed_by) VALUES (?,?,?,?,?,?)', [ins.insertId, 0, reg, 0, disc, req.user.id]);
  });
  res.status(201).json({ ok: true });
}));
router.put('/packages/:id', owner, asyncH(async (req, res) => {
  const b = body(req), reg = rate(b.reg), disc = rate(b.disc);
  await tx(async (c) => {
    const p = (await c.query('SELECT * FROM packages WHERE id=? AND active=1 FOR UPDATE', [idFrom(req.params.id)]))[0][0];
    if (!p) throw new HttpError(404, 'Package not found.');
    if (p.regular_rate !== reg || p.discount_rate !== disc) {
      await c.query('INSERT INTO price_history (package_id,old_regular,new_regular,old_discount,new_discount,changed_by) VALUES (?,?,?,?,?,?)', [p.id, p.regular_rate, reg, p.discount_rate, disc, req.user.id]);
      await c.query('UPDATE packages SET regular_rate=?, discount_rate=? WHERE id=?', [reg, disc, p.id]);
    }
  });
  res.json({ ok: true });
}));
router.delete('/packages/:id', owner, asyncH(async (req, res) => {
  const id = idFrom(req.params.id);
  await tx(async (c) => {
    const p = (await c.query('SELECT * FROM packages WHERE id=? AND active=1 FOR UPDATE', [id]))[0][0];
    if (!p) throw new HttpError(404, 'Package not found.');
    const [cnt] = await c.query('SELECT COUNT(*) AS n FROM packages WHERE active=1');
    if (cnt[0].n <= 1) throw new HttpError(409, 'At least one package is required.');
    const [a] = await c.query("SELECT COUNT(*) AS n FROM rentals WHERE package_id=? AND status='active'", [id]);
    const [r] = await c.query("SELECT COUNT(*) AS n FROM reservations WHERE package_id=? AND status IN ('pending','confirmed')", [id]);
    if (a[0].n || r[0].n) throw new HttpError(409, `Can't delete ${p.name}: ${a[0].n} active rental(s) and ${r[0].n} open reservation(s) still use it.`);
    await c.query('UPDATE packages SET active=0 WHERE id=?', [id]);   // soft delete keeps history intact
    // history: a deleted package is recorded with new prices of 0
    await c.query('INSERT INTO price_history (package_id,old_regular,new_regular,old_discount,new_discount,changed_by) VALUES (?,?,?,?,?,?)', [id, p.regular_rate, 0, p.discount_rate, 0, req.user.id]);
  });
  res.json({ ok: true });
}));
module.exports = router;
