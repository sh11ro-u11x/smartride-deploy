require('dotenv').config();
process.env.TZ = process.env.TZ || 'Asia/Manila';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { attach, sameOrigin } = require('./src/auth');
const { HttpError } = require('./src/util');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('✗ JWT_SECRET is missing or shorter than 32 characters. See .env.example');
  if (require.main === module) process.exit(1);
}

const app = express();
app.set('trust proxy', 1);            // running behind nginx / a hosting proxy
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));   // the page uses inline scripts; see README → hardening
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(sameOrigin);
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  // the page itself is re-checked on every visit so an update reaches everyone at once
  setHeaders: (res, file) => { if (file.endsWith('.html') || file.endsWith('staff.js')) res.setHeader('Cache-Control', 'no-cache'); },
}));   // on Vercel, public/ is served by its CDN instead
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use('/api', attach);

// Daily data-retention job. Vercel Cron calls this with "Authorization: Bearer <CRON_SECRET>".
app.get('/api/cron/retention', async (req, res, next) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });
  try { res.json({ ok: true, ...(await require('./src/retention').runRetention()) }); } catch (e) { next(e); }
});
app.use('/api/auth', require('./src/routes/auth'));
app.use('/api/ai', require('./src/routes/ai'));
app.use('/api', require('./src/routes/booking'));
app.use('/api', require('./src/routes/admin'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Page paths people may type or share (e.g. /book) go to the matching section of the one-page site
const PAGE_PATHS = { home: '', howto: 'howto', 'how-it-works': 'howto', packages: 'packages', faq: 'faq', faqs: 'faq', gallery: 'gallery', photos: 'gallery', book: 'book', 'book-a-ride': 'book', bookings: 'myres', 'my-bookings': 'myres' };
app.get('/:page', (req, res, next) => {
  const k = String(req.params.page || '').toLowerCase().replace(/\/$/, '');
  if (!(k in PAGE_PATHS)) return next();
  res.redirect(302, PAGE_PATHS[k] ? '/#' + PAGE_PATHS[k] : '/');
});
// Anything else: a branded "page not found" page
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});

app.use((err, req, res, next) => {   // eslint-disable-line no-unused-vars
  let status = err.status || 500, msg = err.message;
  if (err.code === 'LIMIT_FILE_SIZE') { status = 400; msg = 'That photo is too large. Please try a smaller image.'; }
  else if (err.code && String(err.code).startsWith('LIMIT_')) { status = 400; msg = 'Too many files were uploaded.'; }
  else if (err.type === 'entity.parse.failed') { status = 400; msg = 'Invalid request.'; }
  else if (err.code === 'ER_DUP_ENTRY') { status = 409; msg = 'That already exists.'; }
  else if (!(err instanceof HttpError) && !err.status) { console.error('[error]', err); status = 500; msg = 'Something went wrong on our side. Please try again.'; }
  res.status(status).json({ error: msg });
});

// Local / VPS: `npm start` runs a server. Vercel imports this file and uses the exported app.
if (require.main === module) {
  const port = +(process.env.PORT || 3000);
  app.listen(port, () => console.log(`SmartRide running on port ${port} (${process.env.NODE_ENV || 'development'})`));
}
module.exports = app;
