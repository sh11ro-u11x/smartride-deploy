const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const { q } = require('../db');
const { owner } = require('../auth');
const { HttpError, asyncH, str, todayStr } = require('../util');
const ai = require('../ai');

const limiter = rateLimit({ windowMs: 60 * 1000, limit: 12, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many questions — please wait a minute.' } });
const LAST30 = 'DATE_SUB(CURDATE(), INTERVAL 29 DAY)';
const MONTHS12 = "DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 11 MONTH),'%Y-%m-01')";   // first day of the month 11 months ago
const MONTHS2 = "DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 1 MONTH),'%Y-%m-01')";    // first day of last month

// Only totals and counts are sent to the AI — no customer names, emails, phone numbers or IDs.
async function snapshot() {
  const [fleet, rev7, today, split, byPkg, byHour, byDay, disc, resv, maint, pkgs, avg, byMonth, daily2, pkgMonth] = await Promise.all([
    q('SELECT status, COUNT(*) AS n FROM scooters WHERE deleted_at IS NULL GROUP BY status'),
    q("SELECT DATE_FORMAT(paid_at,'%Y-%m-%d') AS date, SUM(amount) AS revenue, COUNT(*) AS payments FROM payments WHERE paid_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) GROUP BY date ORDER BY date"),
    q('SELECT COALESCE(SUM(amount),0) AS revenue, COUNT(*) AS payments FROM payments WHERE DATE(paid_at)=CURDATE()'),
    q(`SELECT method, SUM(amount) AS revenue FROM payments WHERE paid_at >= ${LAST30} GROUP BY method`),
    q(`SELECT package_name, COUNT(*) AS rentals, SUM(amount) AS rental_value FROM rentals WHERE started_at >= ${LAST30} GROUP BY package_name ORDER BY rentals DESC`),
    q(`SELECT HOUR(started_at) AS hour, COUNT(*) AS rentals FROM rentals WHERE started_at >= ${LAST30} GROUP BY hour ORDER BY hour`),
    q(`SELECT DAYNAME(started_at) AS weekday, COUNT(*) AS rentals FROM rentals WHERE started_at >= ${LAST30} GROUP BY weekday`),
    q(`SELECT SUM(type='discounted') AS discounted_payments, COUNT(*) AS rental_payments FROM payments WHERE type IN ('regular','discounted') AND paid_at >= ${LAST30}`),
    q(`SELECT status, COUNT(*) AS n FROM reservations WHERE created_at >= ${LAST30} GROUP BY status`),
    q("SELECT priority, status, COUNT(*) AS n FROM maintenance_logs WHERE status <> 'resolved' GROUP BY priority, status"),
    q('SELECT name, minutes, regular_rate, discount_rate FROM packages WHERE active=1'),
    q(`SELECT ROUND(AVG(amount)) AS avg_rental_value FROM rentals WHERE started_at >= ${LAST30}`),
    q(`SELECT DATE_FORMAT(paid_at,'%Y-%m') AS month, SUM(amount) AS revenue, COUNT(*) AS payments,
         SUM(CASE WHEN method='cash' THEN amount ELSE 0 END) AS cash, SUM(CASE WHEN method='gcash' THEN amount ELSE 0 END) AS gcash,
         SUM(CASE WHEN type IN ('regular','discounted') THEN amount ELSE 0 END) AS rental_payments,
         SUM(CASE WHEN type='reservation_fee' THEN amount ELSE 0 END) AS reservation_fees,
         SUM(CASE WHEN type='overtime' THEN amount ELSE 0 END) AS overtime_fees
       FROM payments WHERE paid_at >= ${MONTHS12} GROUP BY month ORDER BY month`),
    q(`SELECT DATE_FORMAT(paid_at,'%Y-%m-%d') AS date, SUM(amount) AS revenue, COUNT(*) AS payments FROM payments WHERE paid_at >= ${MONTHS2} GROUP BY date ORDER BY date`),
    q(`SELECT DATE_FORMAT(started_at,'%Y-%m') AS month, package_name, COUNT(*) AS rentals, SUM(amount) AS rental_value FROM rentals WHERE started_at >= ${MONTHS12} GROUP BY month, package_name ORDER BY month, rentals DESC`),
  ]);
  return {
    generated_at: new Date().toISOString(), today: todayStr(),
    definitions: {
      revenue: 'Money actually received: the sum of all payments (GCash reservation fees, rental payments at the counter and overtime fees), counted on the payment date. Use this for any question about earnings, income, sales or revenue.',
      rental_value: 'The package price of rentals that started in the period, counted on the ride date. It is NOT money received and will not match revenue, because reservation fees are paid days before the ride, discounts and balances are paid at the counter, and overtime is charged separately.',
      months: 'Calendar months in Asia/Manila time (YYYY-MM). The current month is partial, up to today. Months with no row had no payments.',
    },
    revenue_by_month: byMonth, revenue_by_day_since_last_month: daily2, rentals_by_month_and_package: pkgMonth,
    fleet, revenue_today: today[0], revenue_last_7_days: rev7, last_30_days: {
      payment_split_by_method: split, rentals_by_package: byPkg, rentals_by_hour_of_day: byHour, rentals_by_weekday: byDay,
      discount_usage: disc[0], reservations_by_status: resv, average_rental_value: avg[0].avg_rental_value,
    }, open_maintenance: maint, packages: pkgs,
  };
}

router.post('/ask', owner, limiter, asyncH(async (req, res) => {
  const question = str((req.body || {}).question, 500);
  if (question.length < 3) throw new HttpError(400, 'Please type a question.');
  res.json({ answer: await ai.ask(question, await snapshot()) });
}));
module.exports = router;
