// Turns database rows into the exact objects the website's screens expect.
const { q } = require('./db');
const { fmt12, addMins, codeR, codeP, codeM } = require('./util');

// Database ENUMs are lowercase; the screens and the Excel export show these labels.
const METHOD_LABEL = { cash: 'Cash', gcash: 'GCash' };
const TYPE_LABEL = { regular: 'Regular', discounted: 'Discounted', reservation_fee: 'Reservation Fee', overtime: 'Overtime' };
const cap = (v) => (v ? String(v).charAt(0).toUpperCase() + String(v).slice(1) : v);
// Who removed a rider's ID photo: the staff member who decided, or the system (cancel / expiry)
const checkedByLabel = (x, status) => x.checked_by_name
  || (x.id_deleted_at ? (status === 'cancelled' ? 'System (cancelled by customer)' : 'System (reservation expired)') : '');
const REFUNDER_SQL = "(SELECT CONCAT(ru.first_name,' ',ru.last_name) FROM users ru WHERE ru.id=r.refunded_by_id) AS refunded_by";

const pkg = (p) => ({ key: String(p.id), name: p.name, mins: p.minutes, reg: p.regular_rate, disc: p.discount_rate, popular: !!p.popular });
const scooter = (s) => ({ unit: s.unit, color: s.color, status: s.status, trips: s.trips, hours: Number(s.hours), rentalId: s.rid ? codeR(s.rid) : null });
const rental = (r) => ({
  id: codeR(r.id), unit: r.unit, renter: r.renter_name, pkgKey: String(r.package_id), pkgName: r.package_name,
  startLabel: fmt12(r.tin), timeOut: r.tout ? fmt12(r.tout) : 'Open', amount: r.amount, method: r.method, source: r.source,
  resRef: r.res_ref || '', startedAt: Number(r.started_ms), endsAt: r.ends_ms == null ? null : Number(r.ends_ms),
  overtime: Number(r.overtime_fee || 0), status: r.status, endedLabel: r.tend ? fmt12(r.tend) : undefined,
});
const payment = (p) => ({
  ref: codeP(p.id), customer: p.customer_name, date: p.d, time: p.t, pkg: p.package_name, method: METHOD_LABEL[p.method] || p.method,
  amount: p.amount, type: TYPE_LABEL[p.type] || p.type, receipt: p.method === 'gcash', gcashRef: p.gcash_ref || '', proof: p.proof_file ? `/api/files/${p.type === 'reservation_fee' ? 'receipts' : 'proofs'}/${p.proof_file}` : '',
});
const maint = (m) => ({ id: codeM(m.id), unit: m.unit, issue: m.issue, tech: m.technician, priority: cap(m.priority), status: cap(m.status), reported: m.rep });

// refund details shared by the staff screens and the customer's My Bookings
const gcashOf = (r) => ({ number: r.gcash_number || '', name: r.gcash_name || '', ref: r.gcash_ref || '' });
const refundOf = (r) => ({ status: r.refund_status || 'none', ref: r.refund_ref || '', at: r.refunded_label || '', by: r.refunded_by || '' });
function reservation(r, riders) {
  return {
    ref: r.ref, status: r.status, holder: { name: r.first_name + ' ' + r.last_name, phone: r.uphone, email: r.uemail },
    pkgKey: String(r.package_id), pkgName: r.package_name, date: r.d, time: r.t, pax: r.pax,
    riders: riders.map((x) => ({
      name: x.name, phone: x.phone, email: x.email, disc: x.discount_type || '',
      idName: x.id_file ? 'ID on file' : '', idData: x.id_file ? '/api/files/ids/' + x.id_file : '', verified: !!x.id_verified,
      idDeleted: x.id_deleted_at ? x.del_label : '', checkedBy: checkedByLabel(x, r.status), consented: !!x.id_consent_at,
    })),
    total: r.total, fee: r.fee, balance: r.balance, gcash: gcashOf(r),
    receipt: r.receipt_file ? '/api/files/receipts/' + r.receipt_file : '', created: Number(r.created_ms),
    rejectReason: r.reject_reason || '', refund: refundOf(r),
  };
}

// Everything an email needs about one reservation
async function loadForMail(reservationId) {
  const rows = await q(
    `SELECT r.*, u.first_name, u.last_name, u.email AS uemail,
            DATE_FORMAT(r.res_date,'%a, %b %e, %Y') AS dlabel, DATE_FORMAT(r.res_date,'%Y%m%d') AS dstr, (SELECT minutes FROM packages WHERE id=r.package_id) AS pminutes, TIME_FORMAT(r.res_time,'%H:%i') AS t, DATE_FORMAT(r.refunded_at,'%b %e, %Y %l:%i %p') AS refunded_label, ${REFUNDER_SQL}
     FROM reservations r JOIN users u ON u.id=r.user_id WHERE r.id=?`, [reservationId]);
  const r = rows[0];
  if (!r) return null;
  const riders = await q('SELECT * FROM reservation_riders WHERE reservation_id=? ORDER BY id', [reservationId]);
  return {
    ref: r.ref, holderName: r.first_name + ' ' + r.last_name, holderEmail: r.uemail, pkgName: r.package_name,
    dateLabel: r.dlabel, timeLabel: fmt12(r.t), date: r.res_date instanceof Date ? r.res_date : null, dateStr: r.dstr, time: r.t, minutes: r.pminutes, total: r.total, fee: r.fee, balance: r.balance,
    riders: riders.map((x) => ({ name: x.name, disc: x.discount_type || '' })),
    rejectReason: r.reject_reason || '', refund: refundOf(r),
  };
}

const RENTAL_SQL = `SELECT r.*, s.unit, rs.ref AS res_ref,
  TIME_FORMAT(r.time_in,'%H:%i') AS tin, TIME_FORMAT(r.time_out,'%H:%i') AS tout, TIME_FORMAT(r.ended_at,'%H:%i') AS tend,
  UNIX_TIMESTAMP(r.started_at)*1000 AS started_ms, UNIX_TIMESTAMP(r.ends_at)*1000 AS ends_ms
  FROM rentals r JOIN scooters s ON s.id=r.scooter_id LEFT JOIN reservations rs ON rs.id=r.reservation_id`;

module.exports = { REFUNDER_SQL, METHOD_LABEL, TYPE_LABEL, gcashOf, refundOf, pkg, scooter, rental, payment, maint, reservation, loadForMail, RENTAL_SQL, addMins };
