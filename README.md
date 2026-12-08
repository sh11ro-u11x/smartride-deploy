# SmartRide — Let's Ride Scooter Rental System

A web-based reservation and rental management system for **Let's Ride Scooter Rental**, an e-scooter rental business at Ayala Malls Fairview Terraces, Quezon City.

**Live site:** https://smartride-deploy.vercel.app

Project-Based Learning (PBL) project · Team FOZ · Section IT244 · National University – Fairview · 2026

![Home page](docs/screenshots/home.jpg)

---

## The problem

Let's Ride took every booking at its counter, tracked ride times by hand and recorded sales on paper. Customers queued without knowing whether a scooter was free, overtime was easy to miss, and the owner had no quick view of revenue.

## What the system does

SmartRide moves the business online in two parts that share one database.

**For customers (public website)**
- See packages, prices and discounts (Senior Citizen, PWD, Student)
- Book a ride for a date and time, with live scooter availability for that slot
- Pay the ₱100 reservation fee by GCash and upload the receipt
- Track, move or cancel bookings in **My Bookings**, with email updates

**For staff and the admin (management system)**
- **Dashboard:** today's revenue, active rentals, available scooters, bookings to verify and a monthly revenue chart
- **Reservations:** verify GCash receipts and discount IDs, then confirm or reject
- **Rentals:** start walk-in or reserved rentals with an on-screen timer; overtime is charged automatically
- **Scooters:** fleet status and maintenance log
- **Payments:** every cash and GCash payment, with Excel export in the mall's Annex A-1 format
- **Packages** (admin): change prices, with a full change history
- **Analytics** (admin): revenue trends, payment split, top customers, revenue forecast and an AI assistant that answers questions about the business

| Customer booking | Staff dashboard |
|---|---|
| ![Booking](docs/screenshots/booking.jpg) | ![Dashboard](docs/screenshots/staff-dashboard.jpg) |
| **My Bookings** | **Admin analytics** |
| ![My Bookings](docs/screenshots/my-bookings.jpg) | ![Analytics](docs/screenshots/admin-analytics.jpg) |

## User roles

| Role | Can do |
|---|---|
| Customer | Register, book, pay the reservation fee, manage own bookings |
| Staff | Verify bookings, run rentals, record payments, log maintenance |
| Admin | Everything staff can do, plus packages, prices, analytics and refunds |

## Technology

| Layer | Technology |
|---|---|
| Front end | HTML, CSS and JavaScript (single-page app, responsive, light and dark mode) |
| Back end | Node.js and Express |
| Database | MySQL (TiDB Cloud in production) |
| Hosting | Vercel (Singapore region) |
| Email | Gmail SMTP (sign-up codes, password reset, booking updates) |
| AI | Claude API (Anthropic) for the Analytics assistant |

```
Browser ──► Vercel (website + Node.js server) ──► TiDB Cloud (MySQL database)
                       ├──► Gmail SMTP  → emails to customers
                       └──► Claude API  → AI Analytics (receives totals only)
```

## Security and data privacy

Built to follow the **Data Privacy Act of 2012 (RA 10173)**:
- Passwords are hashed (bcrypt); sessions use secure, HTTP-only cookies; the site runs on HTTPS.
- Prices, totals and availability are recalculated on the server, so they can't be changed from the browser.
- Discount ID photos are deleted as soon as staff confirm or reject the booking.
- Old contact details are erased after 1 year by a daily retention job; payment records are kept for the legal period.
- The AI assistant receives only aggregated totals, never customer names or records.
- Receipts and IDs can be viewed only by signed-in staff and the admin.

## Testing and quality

- **Bug log:** [docs/SmartRide_Bug_Log.xlsx](docs/SmartRide_Bug_Log.xlsx) lists all 50 bugs found and fixed, with severity, cause and fix.
- Each bug-fix commit in this repository's history names the bug IDs it fixes (for example, *Fix BUG-04 to BUG-11*), so every entry in the log can be traced to its code change.

## Repository structure

| Path | Contents |
|---|---|
| `public/` | The website: `index.html` (customer pages) and `staff.js` (management screens) |
| `server.js`, `src/` | Back end: API routes, sign-in, uploads, emails, AI, data retention |
| `schema.sql` | Database tables and starting data |
| `scripts/` | Database setup and account creation tools |
| `docs/` | Bug log, screenshots and the developer setup guide |

## Running it locally

Requires Node.js 18+ and MySQL.

```
npm install
cp .env.example .env      # then fill in the database settings
npm run db:init
npm start                 # http://localhost:3000
```

Full setup and deployment steps for the development team are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Team FOZ

Curaza · Maniulit · Nengasca · Romero · Tanaka

## Credits

Animated icons adapted from **itshover** (https://www.itshover.com), Apache-2.0 — see `public/img/ITSHOVER-LICENSE.txt`.
