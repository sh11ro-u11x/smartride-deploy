// How many scooters are free for a booking on a given date, start time and package.
//   free = usable fleet (not deleted, not under maintenance)
//          − rentals still out at that time (today only)
//          − the most reservations (pending or confirmed) riding at the same moment during the booking
// Endless rides (minutes = 0) are counted until the end of the day.
const { todayStr } = require('./util');

const DAY_END = 24 * 60;
// Rides must finish by mall closing. Endless Ride (minutes = 0) gets the same latest start as a
// 3-hour ride: starting later would give less riding time than the cheaper Triple Play Ride.
const OPEN = '11:00', CLOSE = '20:00', ENDLESS_MIN = 180;
const pad2 = (n) => String(n).padStart(2, '0');
const latestStart = (minutes) => { const t = 20 * 60 - (Number(minutes) || ENDLESS_MIN); return pad2(Math.floor(t / 60)) + ':' + pad2(t % 60); };
const fmt12 = (hm) => { let [h, m] = hm.split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${pad2(m)} ${ap}`; };
// returns an error message, or '' when the start time is allowed
function timeProblem(time, minutes, pkgName) {
  if (!/^\d{2}:\d{2}$/.test(time) || time < OPEN) return 'Rides start from 11:00 AM.';
  const last = latestStart(minutes);
  if (time > last) return `${pkgName || 'This ride'} must end by 8:00 PM, so the latest start time is ${fmt12(last)}.`;
  return '';
}
const toMin = (hm) => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + m; };

// Philippine time right now as "HH:MM"
const nowHM = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());

// excludeUser: a customer's own payment holds don't count against them
async function freeScooters(c, date, time, minutes, excludeId, excludeUser) {
  const [[{ fleet }]] = await c.query("SELECT COUNT(*) AS fleet FROM scooters WHERE deleted_at IS NULL AND status<>'maintenance'");
  let out = 0;
  if (date === todayStr()) {
    const [[r]] = await c.query("SELECT COUNT(*) AS n FROM rentals WHERE status='active' AND (ends_at IS NULL OR ends_at > ?)", [`${date} ${time}:00`]);
    out = Number(r.n);
  }
  const start = toMin(time), end = minutes ? start + Number(minutes) : DAY_END;
  const [rows] = await c.query(
    `SELECT r.pax, TIME_FORMAT(r.res_time,'%H:%i') AS t, p.minutes
       FROM reservations r JOIN packages p ON p.id=r.package_id
      WHERE r.res_date=? AND r.status IN ('pending','confirmed') AND r.id<>?`, [date, excludeId || 0]);
  // scooters held for 15 minutes while another customer pays (see POST /reservations/ref)
  // (if the database hasn't been updated with the hold columns yet, skip holds instead of failing)
  try {
    const [holds] = await c.query(
      `SELECT hold_pax AS pax, TIME_FORMAT(hold_time,'%H:%i') AS t, hold_minutes AS minutes FROM ref_issued
        WHERE used=0 AND hold_date=? AND hold_until > NOW() AND user_id<>?`, [date, excludeUser || 0]);
    rows.push(...holds);
  } catch (e) {
    if (e && e.code === 'ER_BAD_FIELD_ERROR') { if (!freeScooters.warned) { freeScooters.warned = true; console.error('ref_issued hold columns missing: run npm run db:init:cloud'); } }
    else throw e;
  }
  const iv = rows.map((x) => { const s = toMin(x.t); return { s, e: x.minutes ? s + Number(x.minutes) : DAY_END, n: Number(x.pax) }; })
    .filter((x) => x.s < end && start < x.e);
  // busiest moment inside the booking: check the start and every overlapping reservation's start
  let peak = 0;
  for (const p of [start, ...iv.map((x) => x.s).filter((s) => s > start)]) {
    const n = iv.reduce((a, x) => a + (x.s <= p && p < x.e ? x.n : 0), 0);
    if (n > peak) peak = n;
  }
  return { free: Math.max(0, Number(fleet) - out - peak), fleet: Number(fleet) };
}

module.exports = { freeScooters, nowHM, toMin, latestStart, timeProblem };
