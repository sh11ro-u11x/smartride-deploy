const jwt = require('jsonwebtoken');
const { q } = require('./db');
const { HttpError, asyncH } = require('./util');

const COOKIE = 'sr_token';
const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error('JWT_SECRET is missing or too short (use 32+ random characters).');
  return s;
};

function issue(res, user) {
  const seconds = user.role === 'customer' ? 7 * 86400 : 12 * 3600;   // staff sessions are shorter
  const token = jwt.sign({ id: user.id }, secret(), { expiresIn: seconds });
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    maxAge: seconds * 1000, path: '/',
  });
}
const clear = (res) => res.clearCookie(COOKIE, { path: '/' });

const dto = (u) => ({
  id: u.id, email: u.email, role: u.role, first: u.first_name, last: u.last_name,
  name: u.first_name + ' ' + u.last_name, phone: u.phone,
});

// Loads req.user (or null) on every request
const attach = asyncH(async (req, res, next) => {
  req.user = null;
  const t = req.cookies && req.cookies[COOKIE];
  if (t) {
    try {
      const p = jwt.verify(t, secret());
      const rows = await q('SELECT * FROM users WHERE id=?', [p.id]);
      req.user = rows[0] || null;
    } catch (_) { /* invalid / expired token → treated as signed out */ }
  }
  next();
});

const requireAuth = (...roles) => (req, res, next) => {
  if (!req.user) return next(new HttpError(401, 'Please sign in.'));
  if (roles.length && !roles.includes(req.user.role)) return next(new HttpError(403, 'You do not have access to this.'));
  next();
};
const staff = requireAuth('staff', 'owner');
const owner = requireAuth('owner');
const customer = requireAuth('customer');

// Blocks cross-site form posts: if a browser sends an Origin header it must match this site.
// Accepts the Host header, the X-Forwarded-Host set by proxies/tunnels (Nginx, Cloudflare Tunnel, ngrok),
// and the host in APP_URL — so it keeps working behind a tunnel that rewrites the Host header.
function allowedHosts(req) {
  const hosts = new Set();
  if (req.headers.host) hosts.add(req.headers.host.toLowerCase());
  String(req.headers['x-forwarded-host'] || '').split(',').forEach((h) => { h = h.trim().toLowerCase(); if (h) hosts.add(h); });
  try { if (process.env.APP_URL) hosts.add(new URL(process.env.APP_URL).host.toLowerCase()); } catch (_) {}
  return hosts;
}
function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const o = req.headers.origin;
  if (o) {
    try { if (!allowedHosts(req).has(new URL(o).host.toLowerCase())) return next(new HttpError(403, 'Cross-site request blocked.')); }
    catch (_) { return next(new HttpError(403, 'Bad origin.')); }
  }
  next();
}
module.exports = { issue, clear, dto, attach, requireAuth, staff, owner, customer, sameOrigin };
