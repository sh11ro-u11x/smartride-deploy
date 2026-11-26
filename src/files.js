// Receipts, valid IDs and payment proofs are stored in the database (table `files`),
// so they survive on hosts without a permanent disk such as Vercel.
const crypto = require('crypto');
const multer = require('multer');
const { q } = require('./db');

const KINDS = ['receipts', 'ids', 'proofs'];
// The browser shrinks photos before upload; this is the server-side safety limit per file.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024, files: 25, fields: 6 } });

// Only real images are accepted — the file's first bytes are checked, not just its name/type.
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ['.jpg', 'image/jpeg'];
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['.png', 'image/png'];
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return ['.gif', 'image/gif'];
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return ['.webp', 'image/webp'];
  return null;
}
async function saveImage(kind, file) {
  const t = sniff(file && file.buffer);
  if (!t) { const e = new Error('Please upload a JPG, PNG, WEBP or GIF image.'); e.status = 400; throw e; }
  const name = crypto.randomUUID() + t[0];
  await q('INSERT INTO files (name, kind, mime, data) VALUES (?,?,?,?)', [name, kind, t[1], file.buffer]);
  return name;
}
const removeFile = (kind, name) => (name ? q('DELETE FROM files WHERE name=? AND kind=?', [name, kind]).catch(() => {}) : Promise.resolve());
const FILE_RE = /^[a-f0-9-]{36}\.(jpg|png|gif|webp)$/;
async function getFile(kind, name) {
  if (!KINDS.includes(kind) || !FILE_RE.test(name)) return null;
  return (await q('SELECT mime, data FROM files WHERE name=? AND kind=?', [name, kind]))[0] || null;
}
module.exports = { upload, saveImage, removeFile, getFile };
