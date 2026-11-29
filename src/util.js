class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const pad = (n, l = 2) => String(n).padStart(l, '0');
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 190;
const validPhone = (p) => /^09\d{9}$/.test(p);
// bookings are accepted up to this many days ahead
const MAX_DAYS = 60;
const maxDateStr = () => { const d = new Date(Date.now() + MAX_DAYS * 864e5); return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(d); };
const validDate = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};
// Always Philippine date/year, even when the server itself runs in UTC (e.g. Vercel).
const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const yearNow = () => Number(todayStr().slice(0, 4));
const fmt12 = (t) => {
  if (!t) return '';
  let [h, m] = String(t).split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return h + ':' + pad(m) + ' ' + ap;
};
const addMins = (t, mins) => {
  const [h, m] = String(t).split(':').map(Number);
  const x = (h * 60 + m + mins) % 1440;
  return pad(Math.floor(x / 60)) + ':' + pad(x % 60);
};
const DISC = { senior: 'Senior Citizen', pwd: 'PWD', student: 'Student' };
const codeR = (id) => 'R-' + pad(id, 3);
const codeP = (id) => 'PAY-' + pad(id, 3);
const codeM = (id) => 'MNT-' + pad(id, 3);
const idFrom = (code) => { const n = parseInt(String(code).split('-').pop(), 10); return Number.isFinite(n) ? n : 0; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const peso = (n) => '₱' + Number(n || 0).toLocaleString('en-PH');
/* Overtime policy: under 15 min late = grace (free). 15–44 min = +30-min rate. 45–60 min = +1-hr rate.
   Past an hour, every full hour adds the 1-hr rate and the leftover minutes follow the same rule. */
const overtimeFee = (lateMin, r30, r60) => {
  const m = Math.max(0, Math.floor(lateMin));
  const h = Math.floor(m / 60), rem = m % 60;
  return h * r60 + (rem >= 45 ? r60 : rem >= 15 ? r30 : 0);
};
module.exports = { MAX_DAYS, maxDateStr, overtimeFee, HttpError, asyncH, pad, str, validEmail, validPhone, validDate, todayStr, yearNow, fmt12, addMins, DISC, codeR, codeP, codeM, idFrom, esc, peso };
