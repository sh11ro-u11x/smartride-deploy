const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { q, tx } = require('../db');
const { issue, clear, dto } = require('../auth');
const { HttpError, asyncH, str, validEmail, validPhone } = require('../util');
const mail = require('../mail');

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Please wait a few minutes and try again.' } });
const forgotLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many reset requests. Please try again later.' } });
const DUMMY = bcrypt.hashSync('not-a-real-password', 10);   // keeps login timing the same for unknown emails
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const checkPw = (pw) => { if (pw.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.'); if (pw.length > 72) throw new HttpError(400, 'Password is too long (max 72 characters).'); };

router.get('/me', (req, res) => res.json({ user: req.user ? dto(req.user) : null }));

/* ── Sign-up with email verification (6-digit code) ── */
const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Please wait a few minutes and try again.' } });
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const OTP_MINUTES = 10, RESEND_SECONDS = 60, MAX_ATTEMPTS = 5, MAX_SENDS = 5;

// Step 1: check the details, hold them, and email a code. No account exists yet.
router.post('/register/start', otpLimiter, asyncH(async (req, res) => {
  const b = req.body || {};
  const first = str(b.first, 80), last = str(b.last, 80), email = str(b.email, 190).toLowerCase(), phone = String(b.phone || ''), pw = String(b.password || '');
  if (!first || !last) throw new HttpError(400, 'First and last name are required.');
  if (!validEmail(email)) throw new HttpError(400, 'Please enter a valid email address.');
  if (!validPhone(phone)) throw new HttpError(400, 'Phone number must be 11 digits starting with 09.');
  if (b.consent !== true) throw new HttpError(400, 'Please agree to the Booking Policies and Privacy Notice.');
  checkPw(pw);
  if ((await q('SELECT id FROM users WHERE email=?', [email])).length) throw new HttpError(409, 'This email is already registered.');
  const prev = (await q('SELECT TIMESTAMPDIFF(SECOND,last_sent_at,NOW()) AS ago FROM pending_registrations WHERE email=?', [email]))[0];
  if (prev && prev.ago < RESEND_SECONDS) throw new HttpError(429, `Please wait ${RESEND_SECONDS - prev.ago}s before requesting another code.`);
  const code = newCode();
  await q(`INSERT INTO pending_registrations (email,first_name,last_name,phone,password_hash,code_hash,attempts,sends,expires_at,last_sent_at)
           VALUES (?,?,?,?,?,?,0,1,DATE_ADD(NOW(), INTERVAL ${OTP_MINUTES} MINUTE),NOW())
           ON DUPLICATE KEY UPDATE first_name=VALUES(first_name), last_name=VALUES(last_name), phone=VALUES(phone), password_hash=VALUES(password_hash),
             code_hash=VALUES(code_hash), attempts=0, sends=1, expires_at=VALUES(expires_at), last_sent_at=NOW()`,
    [email, first, last, phone, await bcrypt.hash(pw, 10), sha(code)]);
  const sent = await mail.sendOtp(email, first, code);
  if (!sent && process.env.SMTP_HOST) throw new HttpError(502, "We couldn't send the verification email. Please check the address and try again.");
  res.json({ ok: true, wait: RESEND_SECONDS });
}));

// Resend a fresh code (same held details)
router.post('/register/resend', otpLimiter, asyncH(async (req, res) => {
  const email = str((req.body || {}).email, 190).toLowerCase();
  const p = (await q('SELECT *, TIMESTAMPDIFF(SECOND,last_sent_at,NOW()) AS ago FROM pending_registrations WHERE email=?', [email]))[0];
  if (!p) throw new HttpError(410, 'Your sign-up session expired. Please fill in the form again.');
  if (p.ago < RESEND_SECONDS) throw new HttpError(429, `Please wait ${RESEND_SECONDS - p.ago}s before requesting another code.`);
  if (p.sends >= MAX_SENDS) throw new HttpError(429, 'Too many codes requested. Please try again later or contact us.');
  const code = newCode();
  await q(`UPDATE pending_registrations SET code_hash=?, attempts=0, sends=sends+1, expires_at=DATE_ADD(NOW(), INTERVAL ${OTP_MINUTES} MINUTE), last_sent_at=NOW() WHERE email=?`, [sha(code), email]);
  const sent = await mail.sendOtp(email, p.first_name, code);
  if (!sent && process.env.SMTP_HOST) throw new HttpError(502, "We couldn't send the verification email. Please try again.");
  res.json({ ok: true, wait: RESEND_SECONDS });
}));

// Step 2: correct code → create the account and sign in
router.post('/register/verify', otpLimiter, asyncH(async (req, res) => {
  const email = str((req.body || {}).email, 190).toLowerCase(), code = String((req.body || {}).code || '');
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, 'Enter the 6-digit code.');
  const userId = await tx(async (c) => {
    const [rows] = await c.query('SELECT *, expires_at > NOW() AS live FROM pending_registrations WHERE email=? FOR UPDATE', [email]);
    const p = rows[0];
    if (!p) throw new HttpError(410, 'Your sign-up session expired. Please fill in the form again.');
    if (!p.live) throw new HttpError(400, 'This code has expired. Tap "Resend code" to get a new one.');
    if (p.attempts >= MAX_ATTEMPTS) throw new HttpError(429, 'Too many wrong codes. Tap "Resend code" to get a new one.');
    const a = Buffer.from(sha(code)), b = Buffer.from(p.code_hash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      await c.query('UPDATE pending_registrations SET attempts=attempts+1 WHERE email=?', [email]);
      const left = MAX_ATTEMPTS - p.attempts - 1;
      throw new HttpError(400, left > 0 ? `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many wrong codes. Tap "Resend code" to get a new one.');
    }
    const [dup] = await c.query('SELECT id FROM users WHERE email=?', [email]);
    if (dup.length) throw new HttpError(409, 'This email is already registered. Please sign in.');
    const [ins] = await c.query('INSERT INTO users (email,password_hash,role,first_name,last_name,phone) VALUES (?,?,?,?,?,?)',
      [email, p.password_hash, 'customer', p.first_name, p.last_name, p.phone]);
    await c.query('DELETE FROM pending_registrations WHERE email=?', [email]);
    return ins.insertId;
  });
  const u = (await q('SELECT * FROM users WHERE id=?', [userId]))[0];
  issue(res, u);
  q('DELETE FROM pending_registrations WHERE created_at < DATE_SUB(NOW(), INTERVAL 1 DAY)').catch(() => {});   // tidy up old sign-ups
  res.status(201).json({ user: dto(u) });
}));

router.post('/login', limiter, asyncH(async (req, res) => {
  const email = str((req.body || {}).email, 190).toLowerCase(), pw = String((req.body || {}).password || '');
  const u = (await q('SELECT * FROM users WHERE email=?', [email]))[0];
  const ok = await bcrypt.compare(pw, u ? u.password_hash : DUMMY);
  if (!u || !ok) throw new HttpError(401, 'Incorrect email or password.');
  issue(res, u);
  res.json({ user: dto(u) });
}));

router.post('/logout', (req, res) => { clear(res); res.json({ ok: true }); });

// Always answers "ok" so nobody can use this form to find out which emails are registered.
router.post('/forgot', forgotLimiter, asyncH(async (req, res) => {
  const email = str((req.body || {}).email, 190).toLowerCase();
  if (!validEmail(email)) throw new HttpError(400, 'Please enter a valid email address.');
  const u = (await q('SELECT * FROM users WHERE email=?', [email]))[0];
  if (u) {
    const token = crypto.randomBytes(32).toString('hex');
    await q('DELETE FROM password_resets WHERE user_id=?', [u.id]);
    await q('INSERT INTO password_resets (user_id,token_hash,expires_at) VALUES (?,?,DATE_ADD(NOW(), INTERVAL 1 HOUR))', [u.id, sha(token)]);
    const base = (process.env.APP_URL || '').replace(/\/+$/, '');
    await mail.sendReset(u.email, u.first_name, `${base}/?reset=${token}`).catch(() => {});
  }
  res.json({ ok: true });
}));

router.post('/reset', limiter, asyncH(async (req, res) => {
  const token = String((req.body || {}).token || ''), pw = String((req.body || {}).password || '');
  checkPw(pw);
  if (!/^[a-f0-9]{64}$/.test(token)) throw new HttpError(400, 'This reset link is invalid or has expired.');
  const hash = await bcrypt.hash(pw, 10);
  await tx(async (c) => {
    const [rows] = await c.query('SELECT * FROM password_resets WHERE token_hash=? AND used_at IS NULL AND expires_at>NOW() FOR UPDATE', [sha(token)]);
    if (!rows[0]) throw new HttpError(400, 'This reset link is invalid or has expired.');
    await c.query('UPDATE users SET password_hash=? WHERE id=?', [hash, rows[0].user_id]);
    await c.query('DELETE FROM password_resets WHERE user_id=?', [rows[0].user_id]);
  });
  res.json({ ok: true });
}));
module.exports = router;
