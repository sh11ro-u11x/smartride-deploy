const nodemailer = require('nodemailer');
const { esc, peso, DISC } = require('./util');

let transport;
function getTransport() {
  if (transport !== undefined) return transport;
  transport = process.env.SMTP_HOST
    ? nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: +(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      })
    : false;
  return transport;
}

// Never throws — a failed email must not break a booking.
async function send(to, subject, html, text, extra) {
  const tr = getTransport();
  if (!to) return false;
  if (!tr) { console.log(`[mail:not-configured] to=${to} subject="${subject}"\n${text}\n`); return false; }
  try {
    await tr.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, html, text, ...(extra || {}) });
    return true;
  } catch (e) { console.error('[mail] failed:', e.message); return false; }
}

const shell = (title, body) => `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#fff;border-radius:12px;overflow:hidden">
<tr><td style="background:#EFA945;padding:20px 28px"><div style="font-size:20px;font-weight:bold;color:#fff">Let's Ride</div><div style="font-size:12px;color:#fff;opacity:.9">Scooter Rental · Fairview Terraces</div></td></tr>
<tr><td style="padding:28px"><h2 style="margin:0 0 14px;font-size:20px">${esc(title)}</h2>${body}</td></tr>
<tr><td style="padding:16px 28px;background:#fafafa;font-size:11px;color:#6b7280">This is an automated message from Let's Ride. Please do not reply directly to this email.</td></tr>
</table></td></tr></table></body></html>`;

const row = (a, b) => `<tr><td style="padding:7px 0;color:#6b7280;font-size:13px">${esc(a)}</td><td style="padding:7px 0;text-align:right;font-size:13px;font-weight:bold">${b}</td></tr>`;

function detailsTable(r) {
  const riders = r.riders.map((x, i) => `Scooter ${i + 1}: ${esc(x.name)}${x.disc ? ' (' + DISC[x.disc] + ')' : ''}`).join('<br>');
  return `<table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eee;border-bottom:1px solid #eee;margin:14px 0">
${row('Reference No.', `<span style="color:#d4922e">${esc(r.ref)}</span>`)}${row('Package', esc(r.pkgName))}${row('Date & time', esc(r.dateLabel) + ' at ' + esc(r.timeLabel))}
${row('Scooters', r.riders.length)}${row('Riders', riders)}${row('Rental total', peso(r.total))}${row('Reservation fee paid', peso(r.fee))}${row('Balance due on arrival', peso(r.balance))}</table>`;
}

async function sendReset(to, name, link) {
  const html = shell('Reset your password', `<p style="font-size:14px;line-height:1.6">Hi ${esc(name)},<br>We received a request to reset your Let's Ride password. Click the button below to choose a new one. The link works for <b>1 hour</b>.</p>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#EFA945;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">Set a new password</a></p>
<p style="font-size:12px;color:#6b7280;line-height:1.6">If the button does not work, copy this link into your browser:<br>${esc(link)}<br><br>If you did not ask for this, you can safely ignore this email — your password will not change.</p>`);
  return send(to, 'Reset your Let\'s Ride password', html, `Hi ${name},\nReset your password (valid for 1 hour): ${link}\nIf you did not request this, ignore this email.`);
}

const COPY = {
  received: ['We received your reservation', 'Thank you! Your payment receipt is now <b>pending verification</b>. We will review it and send you another email once your reservation is confirmed — usually within 30 minutes.'],
  confirmed: ['Your reservation is confirmed ✓', 'Great news — your reservation is <b>confirmed</b>. Please arrive on time at Fairview Terraces and present your reference number. The balance is payable on arrival. Riders who claimed a discount should bring the same valid ID they uploaded.'],
  rejected: ['We could not confirm your reservation', 'Unfortunately this reservation was <b>not confirmed</b>. Your reservation fee will be <b>refunded in full</b> to the GCash number you paid from. Refunds usually take <b>24–48 hours</b> to complete, and we will email you once it has been sent.'],
  refunded: ['Your refund has been sent', 'We have sent your reservation fee back to the GCash number you paid from. It should already show in your GCash transaction history.'],
  cancelled: ['Your reservation was cancelled', 'As you requested, this reservation has been <b>cancelled</b> and the scooters were released. As stated in our Booking Policies, the reservation fee for a cancellation is not refunded.'],
  rescheduled: ['Your reservation was moved', 'Your reservation now has the <b>new date and time</b> shown below. Everything else stays the same.'],
  reminder: ['Your ride is today 🛴', 'Just a reminder that your scooter ride is <b>today</b>. Please arrive a few minutes early at our counter in Fairview Terraces and show your reference number. The balance is payable on arrival.'],
};
// Button to the customer's My Bookings page (asks them to sign in first if needed)
const siteUrl = () => (process.env.APP_URL || 'https://smartride-deploy.vercel.app').replace(/\/+$/, '');
const myBookingsButton = () => `<p style="margin:18px 0 6px"><a href="${esc(siteUrl())}/my-bookings" style="background:#EFA945;color:#1a1a1a;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">View My Bookings</a></p>`;
async function sendReservation(kind, r) {
  let [title, lead] = COPY[kind];
  if (kind === 'rejected' && !(r.refund && r.refund.status === 'pending')) {
    lead = 'Unfortunately this reservation was <b>not confirmed</b> because we could not verify a valid GCash payment for it, so <b>no refund is due</b>. If you did pay, reply at our counter or contact us with your GCash reference number and we will check again.';
  }
  const idNote = ['confirmed', 'rejected', 'cancelled'].includes(kind) && r.riders.some((x) => x.disc)
    ? '<p style="font-size:13px;line-height:1.6;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px 12px">🔒 <b>Your privacy:</b> the valid ID photo you uploaded was used only to check your discount and has now been <b>permanently deleted</b> from our system.</p>' : '';
  const why = kind === 'rejected' && r.rejectReason ? `<p style="font-size:13px;line-height:1.6;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 12px"><b>Reason:</b> ${esc(r.rejectReason)}</p>` : '';
  const rf = kind === 'refunded' ? `<p style="font-size:13px;line-height:1.6;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px 12px"><b>Refunded:</b> ${peso(r.fee)}${r.refund && r.refund.ref ? ` · GCash reference <b>${esc(r.refund.ref)}</b>` : ''}</p>` : '';
  const html = shell(title, `<p style="font-size:14px;line-height:1.6">Hi ${esc(r.holderName)},<br>${lead}</p>${why}${rf}${idNote}${detailsTable(r)}${myBookingsButton()}${kind === 'confirmed' || kind === 'rescheduled' ? '<p style="font-size:13px;line-height:1.6">📅 Open the attached calendar file to add this ride to your phone\'s calendar.</p>' : ''}<p style="font-size:12px;color:#6b7280;line-height:1.6">Reservation fees secure your slot and are deducted from the final rental payment. They are refunded if we reject or can't confirm your booking, and are not refunded for cancellations or no-shows.</p>`);
  const text = `Hi ${r.holderName},\n${title}${kind === 'rejected' && r.rejectReason ? '\nReason: ' + r.rejectReason : ''}\nReference: ${r.ref}\n${r.pkgName} · ${r.dateLabel} at ${r.timeLabel} · ${r.riders.length} scooter(s)\nTotal ${peso(r.total)} · Fee paid ${peso(r.fee)} · Balance ${peso(r.balance)}\nView My Bookings: ${siteUrl()}/my-bookings`;
  const extra = kind === 'confirmed' || kind === 'rescheduled' ? calendarInvite(r) : null;
  return send(r.holderEmail, `${title} — ${r.ref}`, html, text, extra);
}
// "Add to calendar": an .ics file on the confirmation email (Endless Ride is shown as 3 hours, ending by 8:00 PM)
function calendarInvite(r) {
  if (!r.dateStr || !r.time) return null;
  const [h, m] = r.time.split(':').map(Number), mins = Number(r.minutes) || 180;
  const y = +r.dateStr.slice(0, 4), mo = +r.dateStr.slice(4, 6) - 1, d = +r.dateStr.slice(6, 8);
  const utc = (t) => new Date(Date.UTC(y, mo, d, 0, t - 8 * 60)).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');   // Manila is UTC+8 all year
  const start = h * 60 + m, stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lets Ride//Booking//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${r.ref}@letsride`, `DTSTAMP:${stamp}`, `DTSTART:${utc(start)}`, `DTEND:${utc(Math.min(start + mins, 20 * 60))}`,
    `SUMMARY:Let's Ride scooter rental (${r.ref})`, "LOCATION:Let's Ride counter\\, Ayala Malls Fairview Terraces\\, Quezon City",
    `DESCRIPTION:${r.pkgName} · ${r.riders.length} scooter(s). Show reference ${r.ref} at the counter. Balance due on arrival.`,
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  return { attachments: [{ filename: `letsride-${r.ref}.ics`, content: ics, contentType: 'text/calendar; charset=utf-8' }] };
}
async function notifyStaff(r) {
  const to = process.env.NOTIFY_EMAIL;
  if (!to) return false;
  const html = shell('New reservation to verify', `<p style="font-size:14px">${esc(r.holderName)} just submitted a reservation. Open the Reservations page to check the receipt${r.riders.some((x) => x.disc) ? ' and discount ID(s)' : ''}.</p>${detailsTable(r)}`);
  return send(to, `New reservation ${r.ref} — ${r.holderName}`, html, `New reservation ${r.ref} from ${r.holderName}. Please verify it in the management system.`);
}
async function notifyStaffChange(r, what) {
  const to = process.env.NOTIFY_EMAIL;
  if (!to) return false;
  const html = shell(`Reservation ${what}`, `<p style="font-size:14px">${esc(r.holderName)} ${what} reservation ${esc(r.ref)} from their account.</p>${detailsTable(r)}`);
  return send(to, `Reservation ${r.ref} ${what} — ${r.holderName}`, html, `${r.holderName} ${what} reservation ${r.ref}.`);
}
async function notifyRefundDue(r, why) {
  const to = process.env.OWNER_EMAIL || process.env.NOTIFY_EMAIL;
  if (!to) return false;
  const html = shell('A refund is due', `<p style="font-size:14px;line-height:1.6">${esc(why)} Please send <b>${peso(r.fee)}</b> back to ${esc(r.holderName)}'s GCash within 24–48 hours, then click <b>Mark as Refunded</b> in Reservations → Refunds to send.</p>${detailsTable(r)}`);
  return send(to, `Refund due: ${peso(r.fee)} to ${r.holderName} (${r.ref})`, html, `${why} Send ${peso(r.fee)} to ${r.holderName} (${r.ref}) and mark it refunded.`);
}
async function sendOtp(to, name, code) {
  const html = shell('Verify your email', `<p style="font-size:14px;line-height:1.6">Hi ${esc(name)},<br>Use this code to finish creating your Let's Ride account:</p>
<p style="margin:20px 0;text-align:center"><span style="display:inline-block;font-family:'Courier New',monospace;font-size:32px;font-weight:bold;letter-spacing:10px;background:#fdf3e3;border:1px solid #f3d7a6;border-radius:10px;padding:14px 22px;color:#1a1a1a">${esc(code)}</span></p>
<p style="font-size:12px;color:#6b7280;line-height:1.6">The code expires in <b>10 minutes</b>. If you didn't try to sign up, you can ignore this email — no account will be created.</p>`);
  return send(to, `${code} is your Let's Ride verification code`, html, `Hi ${name},\nYour Let's Ride verification code is ${code}. It expires in 10 minutes.\nIf you didn't sign up, ignore this email.`);
}
// Sent when the booking page can't check scooter availability several times in a row
async function notifyOutage(detail) {
  const to = process.env.OWNER_EMAIL || process.env.NOTIFY_EMAIL || process.env.SMTP_USER;
  if (!to) return;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#1a1a1a">
    <p><b>Customers can't book online right now.</b> The booking page failed to check scooter availability several times in the last 10 minutes.</p>
    <p>Most likely fix: run <code>npm run db:init:cloud</code> from the project folder, then try Book a Ride again. If it still fails, check the Vercel function logs.</p>
    <p style="color:#6b7280;font-size:12px">Error: ${String(detail).replace(/[<>&]/g, '')}</p></div>`;
  return send(to, "Let's Ride: online booking is failing", html, "Customers can't book online right now. Run npm run db:init:cloud, then check the Vercel logs. Error: " + detail);
}
module.exports = { notifyOutage, sendReset, sendReservation, notifyStaff, notifyStaffChange, notifyRefundDue, sendOtp };
