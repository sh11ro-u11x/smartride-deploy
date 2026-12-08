# SmartRide — Developer Setup and Deployment Guide

> For the development team. For the project overview, see the [main README](../README.md).

Web-Based Scooter Rental Management and Reservation System for **Let's Ride (Fairview Terraces)**.

This folder is the complete, deployable system:

| Part | What it does |
|---|---|
| `public/index.html` | The website (reservation site + Owner/Staff management system), now talking to the server instead of demo data |
| `public/img/` | Let's Ride logo, scooter logo (management system + browser tab icon) and the business GCash QR |
| `server.js`, `src/` | Node.js + Express backend (API, sign-in, uploads, emails, AI) |
| `schema.sql` | MySQL tables + starting data (4 packages, 20 scooters) |
| `scripts/` | `init-db.js` creates the tables, `create-user.js` creates Owner/Staff accounts (add `:cloud` to run them on the online database) |
| `deploy/` | Ready-made Nginx and PM2 configs, if you host on a VPS (Part D) |
| `vercel.json` | Vercel settings (runs the app in Singapore, close to the Philippines) — used in Part V |
| `uploads/` | Not used anymore — receipts, valid IDs and payment proofs are now stored in the database (private, staff-only) |
| `.env.example` | All settings (database, email, Claude API key) — copy it to `.env` |

How the pieces connect:

```
Browser ──► Nginx (HTTPS, your domain) ──► Node.js app (port 3000) ──► MySQL database
                                                   ├──► SMTP (Gmail)   → password reset + reservation emails
                                                   └──► Claude API      → AI Analytics (Owner only)
```

Do the steps **in order**. Part A runs everything on your own laptop first, so you can fix problems before paying for hosting.

---

## Part A — Run it on your laptop (Windows)

### A1. Install the tools
1. **Node.js LTS** (version 18 or newer) from nodejs.org. Check in Command Prompt: `node -v`
2. **XAMPP** (gives you MySQL/MariaDB + phpMyAdmin). Open the XAMPP Control Panel and click **Start** on **MySQL** (Apache too, if you want phpMyAdmin).

### A2. Create the database
Open `http://localhost/phpmyadmin` → **SQL** tab → run:

```sql
CREATE DATABASE smartride CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'smartride'@'localhost' IDENTIFIED BY 'ChooseAStrongPassword123';
GRANT ALL PRIVILEGES ON smartride.* TO 'smartride'@'localhost';
FLUSH PRIVILEGES;
```

### A3. Configure the app
1. **Create your settings file, `.env`.**
   The project comes with a file called `.env.example`. It's a blank form listing every setting the app needs (database password, email, Claude key…). The app doesn't read that file — it reads a file named exactly **`.env`** (a dot, then `env`, with nothing after it). So you make a copy of the example and name the copy `.env`. You keep `.env.example` untouched as a reference, and you fill in your real values only in `.env`. `.env` holds passwords, so it is never uploaded to GitHub (the `.gitignore` file already blocks it).

   **Easiest way — Command Prompt** opened inside the `smartride-deploy` folder (see **A4** for how to open it there):
   ```
   copy .env.example .env
   ```
   Then open it to edit: `notepad .env`

   **Or in VS Code:** right-click `.env.example` → **Copy**, then right-click the empty space → **Paste**. Rename the new file `.env.example copy` to exactly `.env`.

   **Watch out — File Explorer:** if you rename the file in File Explorer, Windows may quietly save it as `.env.txt`, and the app won't find it. To check, in File Explorer go to **View → Show → File name extensions** (Windows 11) or tick **File name extensions** under **View** (Windows 10). The file must show as `.env` — not `.env.txt` and not `env`.

   You'll know it worked when the folder has **both** `.env.example` and `.env`, and `npm start` no longer says `JWT_SECRET is missing`.

   Fill in the values in `.env` using steps 2–5 below, and save it.
2. Set `DB_PASSWORD` to the password from A2.
3. Fill in `JWT_SECRET`, a long random password the server uses to sign logins. **Easiest:** in Command Prompt (inside the `smartride-deploy` folder, see A4), run this one line. It writes a fresh secret into `.env` for you:
   ```
   node -e "const fs=require('fs');let s=fs.readFileSync('.env','utf8');const k=require('crypto').randomBytes(48).toString('hex');s=/^JWT_SECRET=.*$/m.test(s)?s.replace(/^JWT_SECRET=.*$/gm,'JWT_SECRET='+k):s+'\nJWT_SECRET='+k+'\n';fs.writeFileSync('.env',s);console.log('JWT_SECRET set')"
   ```
   It prints `JWT_SECRET set`. If `.env` is open in Notepad, close it **without saving** and reopen it, otherwise saving Notepad would erase the secret again.

   **Or by hand:** run `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`, copy the long line of letters and numbers it prints (**not** the command itself), and paste it straight after `JWT_SECRET=` on the same line, with no spaces or quotes:
   ```
   JWT_SECRET=3f9a1c...(96 characters in total)
   ```
4. Keep `NODE_ENV=development` and `APP_URL=http://localhost:3000` for now.
5. Leave `SMTP_HOST` and `ANTHROPIC_API_KEY` empty for the first run — emails will be printed in the terminal instead of sent, and AI will show "not configured".

### A4. Install and create the tables
Open Command Prompt **in this folder** and run the commands below.

**How to open Command Prompt "in this folder":**
"In this folder" means the Command Prompt is pointed at the `smartride-deploy` folder (the one that contains `package.json`), so `npm` knows which project to work on.

0. **Unzip first.** If you still have `smartride-deploy.zip`, right-click it → **Extract All…** → **Extract**. Commands won't work from inside the zip.
1. Open the extracted `smartride-deploy` folder in File Explorer — you should see `package.json`, `server.js`, `.env.example` and the `src` folder.
2. Pick **one** of these:
   - **Address bar (works on Windows 10 and 11):** click the address bar at the top of File Explorer (where the folder path is shown), delete the text, type `cmd` and press **Enter**. A black Command Prompt window opens already inside the folder.
   - **Right-click (Windows 11):** right-click an empty white space inside the folder → **Open in Terminal**.
   - **Type the path yourself:** press **Windows key**, type `cmd`, press **Enter**, then type `cd /d ` followed by the folder path, e.g.
     ```
     cd /d C:\Users\YourName\Downloads\smartride-deploy
     ```
     (Tip: you can copy the exact path from File Explorer's address bar.)
3. **Check you're in the right place:** type `dir` and press **Enter**. If `package.json` appears in the list, you're good. The line before your cursor should end with `\smartride-deploy>`.

Keep this window open — you'll use it for every command in Part A. Now run:

```
npm install
npm run db:init
```

You should see `✓ Database is ready.` Refresh phpMyAdmin — the `smartride` database now has tables, 4 packages and 20 scooters.

> **Got `✗ Access denied for user 'smartride'@'localhost' (using password: YES)`?**
> The app found your `.env` and reached MySQL, but MySQL rejected the password. Almost always the password in `.env` is not the same as the one in the `CREATE USER` line from A2 — for example `DB_PASSWORD` was left as `change-this-password`, or the user was never created. Fix it by setting the password again in **both** places:
>
> 1. In phpMyAdmin → **SQL** tab, run (choose your own password — use only letters and numbers):
>    ```sql
>    DROP USER IF EXISTS 'smartride'@'localhost';
>    CREATE USER 'smartride'@'localhost' IDENTIFIED BY 'SmartRide2026';
>    GRANT ALL PRIVILEGES ON smartride.* TO 'smartride'@'localhost';
>    FLUSH PRIVILEGES;
>    ```
> 2. In `.env`, make the line match **exactly** — no quotes, no spaces before or after, then **save** the file:
>    ```
>    DB_PASSWORD=SmartRide2026
>    ```
> 3. Run `npm run db:init` again.
>
> **Still denied?** Test the password directly with XAMPP's own MySQL client:
> ```
> C:\xampp\mysql\bin\mysql -u smartride -p
> ```
> Type the password when asked (nothing shows while typing — that's normal).
> - It logs in (`MariaDB [(none)]>` appears, type `exit` to leave) → the password is right, so `.env` is the problem: check it's saved, named exactly `.env`, and that `DB_PASSWORD` appears only once.
> - It's denied here too → you may have **two MySQL servers** installed (e.g. MySQL Installer *and* XAMPP), and the user was created on the other one. Stop the other one (Windows **Services** → `MySQL80` → **Stop**), restart MySQL in XAMPP, and repeat step 1.
>
> **Shortcut for laptop testing only:** XAMPP's built-in `root` account has no password. Setting `DB_USER=root` and leaving `DB_PASSWORD=` empty also works. Never do this on the live server.

### A5. Create the Owner and Staff accounts
Accounts are no longer hard-coded. Passwords must be **8+ characters** (so the old demo passwords `owner` / `staff` won't work — that's intentional).

```
npm run create-user -- --role owner --email owner@gmail.com --password "Owner12345" --first Juan --last Owner --phone 09171234567
npm run create-user -- --role staff --email staff@gmail.com --password "Staff12345" --first Ana --last Staff --phone 09171234568
```

Customers create their own accounts with **Register**, or staff add walk-ins under **Rentals → Add Renter**.

### A6. Start it
```
npm start
```

> **Got `✗ JWT_SECRET is missing or shorter than 32 characters`?**
> `JWT_SECRET` in `.env` is still empty (or too short). Step A3.3 was skipped, or the secret didn't get saved. Common causes:
> - The **command** was pasted into `.env` instead of the **result** it prints.
> - The secret landed on its own line instead of right after `JWT_SECRET=`.
> - `.env` was edited in Notepad but never saved, or Notepad saved over it after the secret was added.
> - There are **two** `JWT_SECRET=` lines. The last one wins, so an empty one at the bottom erases yours.
>
> **Fix:** close Notepad, run the one-line command from **A3 step 3** (it fixes every `JWT_SECRET` line at once), then run `npm start` again. To check, open `.env`. You should see exactly one line starting `JWT_SECRET=`, followed by 96 letters and numbers.
Open **http://localhost:3000**. Try the full flow:
1. Register a customer → a 6-digit **verification code** is printed in the terminal (until Gmail is set up in Part B) → type it in → book 2 scooters with a student discount → upload an ID and a receipt.
2. Watch the terminal: a "We received your reservation" email is printed.
3. Sign out → sign in as staff → **Reservations** → View Receipt / View ID → Confirm.
4. **Rentals → Add Rental → From Reservation** → start it → End Rental.
5. Forgot password: the reset link is printed in the terminal — open it to set a new password.

If all of that works, the database connection is done. ✅

---

## Part B — Turn on real emails (Gmail)

The system sends:
- **Email verification code** (6 digits, valid 10 minutes) — customers must enter it to finish registering
- **Password reset** link (valid 1 hour)
- **"We received your reservation"** — right after the customer submits
- **"Your reservation is confirmed"** / **"could not confirm"** — when staff confirm or reject
- **New reservation alert** to the staff inbox in `NOTIFY_EMAIL` (optional)

Using a Gmail account for the business:
1. Turn on **2-Step Verification** on that Google account.
2. Google Account → Security → **App passwords** → create one (name it "SmartRide"). Copy the 16-character password.
3. In `.env`:
   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=letsride.business@gmail.com
   SMTP_PASS=the16characterapppassword
   MAIL_FROM="Let's Ride <letsride.business@gmail.com>"
   NOTIFY_EMAIL=letsride.business@gmail.com
   ```
4. Restart (`Ctrl+C`, then `npm start`) and test Forgot Password with your own email.

Gmail is fine for a small business. If emails land in spam or you outgrow Gmail's daily limits, switch to a transactional provider (Brevo, Mailgun, SendGrid, Amazon SES) — only the five SMTP values change.

> Email failures never block a booking — they're logged in the terminal as `[mail] failed: …`.

---

## Part C — Turn on AI Analytics (Claude Haiku 5.5)

1. Sign in to the **Claude Console** at [platform.claude.com](https://platform.claude.com/) and set up billing/credits for API usage.
2. Go to **API keys** (`platform.claude.com/settings/keys`) → **Create key**. **Select a workspace** for the key (keys not scoped to a workspace need an extra header this app doesn't send). Copy the key — it starts with `sk-ant-` and is shown **only once**.
3. In `.env`:
   ```
   ANTHROPIC_API_KEY=sk-ant-...
   ANTHROPIC_MODEL=claude-haiku-5-5
   ```
4. Restart, sign in as **Owner** → **Analytics → AI Insights** → ask "Which package earns the most this month?"

What the AI receives: **only totals and counts** (revenue by day, package popularity, busiest hours, fleet status, maintenance counts). No customer names, emails, phone numbers, IDs or receipts are ever sent. The key stays on the server — it is never visible in the browser. Only the Owner can use it, limited to 12 questions per minute.

---

## Part C2 — Share it with your groupmates for free (before the defense)

You don't need a VPS yet. Your laptop can act as the server, and a free **tunnel** gives it a public `https://` link your groupmates can open from anywhere, on phone or laptop. Everyone uses the **same** database, so bookings made by one person show up for everyone.

**The catch:** the site only works while your laptop is **on**, connected to the internet, XAMPP MySQL is **started**, and `npm start` is **running**. When you shut down, the link stops working.

### Option 1 — Cloudflare Quick Tunnel (free, no account)
1. Install it once. In Command Prompt:
   ```
   winget install --id Cloudflare.cloudflared
   ```
   Close and reopen Command Prompt afterwards. (If `winget` isn't available, download the Windows installer from Cloudflare's *cloudflared downloads* page.)
2. Start MySQL in XAMPP and run `npm start` as usual (Part A).
3. Open a **second** Command Prompt window and run:
   ```
   cloudflared tunnel --url http://localhost:3000
   ```
4. Look for a line with a link like `https://random-words-here.trycloudflare.com`. Send that link to your groupmates.
5. So the password-reset email links work for them, put the same link in `.env` and restart the app (Ctrl+C, then `npm start`):
   ```
   APP_URL=https://random-words-here.trycloudflare.com
   ```

The link **changes every time** you start the tunnel, so you'll send a new one each session.

### Option 2 — ngrok (free account, link stays the same)
1. Sign up at ngrok.com, install ngrok, and run the `ngrok config add-authtoken …` command shown on your dashboard.
2. Your account comes with one free domain, like `your-name.ngrok-free.app`. It stays the same every time, so set it once in `APP_URL`.
3. With the app running, in a second window:
   ```
   ngrok http 3000 --url=https://your-name.ngrok-free.app
   ```
   (Copy the exact command from your ngrok dashboard. It shows yours.)

Free-plan limits: about **1 GB of traffic a month** and a one-time "You are about to visit…" warning page in each browser (click **Visit Site**). That's plenty for group testing.

### Groupmates on the same Wi-Fi (no tunnel needed)
Run `ipconfig` and find your **IPv4 Address** (like `192.168.1.25`). Groupmates on the **same network** can open `http://192.168.1.25:3000`. If Windows asks to allow Node.js through the firewall, allow it on **Private** networks. This doesn't work on school or public Wi-Fi that blocks devices from seeing each other.

### Accounts for your groupmates
- **Customers:** they click **Register** on the site.
- **Staff or Owner:** you create them on your laptop with `npm run create-user -- --role staff --email … --password "…" --first … --last … --phone 09XXXXXXXXX`.

### Safety while the tunnel is on
- Anyone with the link can open the site. Only share it with your group.
- Use test data only (no real customer IDs or receipts).
- Stop the tunnel (Ctrl+C in its window) when you're done testing.

### At the defense
Pick one:
- **Do Part D 1–2 weeks before the defense.** A real link on a real domain looks most professional. Use the tunnel as your backup.
- **Demo from your laptop with the tunnel.** Free, but it depends on the venue's internet. Your laptop still works at `http://localhost:3000` even offline; only emails and AI Analytics need internet.

---

## Part V — Put it online for free with Vercel

Vercel hosts the website and the Node.js server for free (Hobby plan). Vercel does **not** host MySQL, so the database goes on **TiDB Cloud Starter**, a free MySQL-compatible cloud database. The code is already prepared for both.

```
Browser ──► Vercel (website + server, Singapore) ──► TiDB Cloud (database, Singapore)
                                   ├──► Gmail (emails)
                                   └──► Claude API (AI Analytics)
```

Before you start, finish Part A on your laptop. Parts B and C are optional, since you can add the email and Claude settings to Vercel later.

> **Updating from an earlier copy of this folder?** Run `npm run db:init` once on your laptop. It adds the new `files` table, which is where uploaded photos are kept now. Photos uploaded during earlier laptop testing won't show anymore; that's only test data.

### V1. Create the free online database (TiDB Cloud)
1. Go to **tidbcloud.com** and sign up (you can use your Google or GitHub account).
2. Create a **Starter** cluster (the free tier). For the region, choose **AWS · Singapore (ap-southeast-1)**. Name it `smartride`.
3. When it's ready, open it and click **Connect** (top right).
4. Click **Generate Password** and **copy it right away**; it's shown only once.
5. Note these 4 values from the connection screen:
   - **Host** (like `gateway01.ap-southeast-1.prod.aws.tidbcloud.com`)
   - **Port**: `4000`
   - **User** (like `4AbCdEfGh.root`, including the part before the dot)
   - **Password**: the one you just generated

### V2. Set up the tables on the online database (from your laptop)
1. In your `smartride-deploy` folder, make a second settings file for the cloud database:
   ```
   copy .env.example .env.cloud
   notepad .env.cloud
   ```
2. Fill in the database part with your TiDB values:
   ```
   DB_HOST=gateway01.ap-southeast-1.prod.aws.tidbcloud.com
   DB_PORT=4000
   DB_USER=4AbCdEfGh.root
   DB_PASSWORD=the-generated-password
   DB_NAME=smartride
   DB_SSL=true
   ```
   Save and close.
3. Create the database, tables and starting data (it creates the `smartride` database for you):
   ```
   npm run db:init:cloud
   ```
   It should say `Using settings from .env.cloud → database smartride on gateway01…`, then `✓ Database is ready.`
4. Create the Owner and Staff accounts **on the online database**:
   ```
   npm run create-user:cloud -- --role owner --email owner@gmail.com --password "Owner12345" --first Juan --last Owner --phone 09171234567
   npm run create-user:cloud -- --role staff --email staff@gmail.com --password "Staff12345" --first Ana --last Staff --phone 09171234568
   ```

Your laptop keeps using `.env` (XAMPP). `.env.cloud` is only used by these `:cloud` commands and for copying values into Vercel. Neither file is ever uploaded.

### V3. Put the code on GitHub (private)
Vercel deploys from GitHub. The easiest way is **GitHub Desktop**:
1. Create a GitHub account at github.com, then install **GitHub Desktop** and sign in.
2. **File → Add local repository…** → choose your `smartride-deploy` folder. It will say it's not a repository yet; click **create a repository** → **Create Repository**.
3. In the **Changes** list, **check that `.env` and `.env.cloud` are NOT listed.** The `.gitignore` file keeps them out. If you see them, stop and don't publish.
4. Type a summary like `First version`, then click **Commit to main**.
5. Click **Publish repository**. Keep **"Keep this code private"** ticked, then click **Publish**.

To add groupmates, open the repository on github.com → **Settings → Collaborators** → invite them.

### V4. Deploy on Vercel
1. Go to **vercel.com** → **Sign Up** → choose **Hobby** → **Continue with GitHub**.
2. Click **Add New… → Project**. Find `smartride-deploy` and click **Import**. If it's not listed, click **Adjust GitHub App Permissions** and allow access to that repository.
3. Vercel should detect **Express**. Leave the build settings as they are.
4. Open **Environment Variables** and add each of these (you can copy most from `.env.cloud`):

   | Name | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `APP_URL` | `https://smartride.vercel.app` for now; you'll fix it in V5 |
   | `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Your TiDB values from V2 |
   | `DB_SSL` | `true` |
   | `JWT_SECRET` | A **new** long random value (generate it the same way as in A3) |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `NOTIFY_EMAIL` | From Part B (Gmail app password) |
   | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | From Part C |
   | `CRON_SECRET` | Any long random value (generate it like `JWT_SECRET`). Lets Vercel run the daily data-cleanup job |
   | `OWNER_EMAIL` *(optional)* | Where refund-due alerts go. If left out, `NOTIFY_EMAIL` is used |
   | `CONTACT_EMAIL` *(optional)* | The business email shown in the Privacy Notice. If left out, `NOTIFY_EMAIL` is used |

   Don't add `TZ` or `PORT`; the app handles both on Vercel.
5. Click **Deploy** and wait about a minute.

### V5. Set the real web address
1. When it finishes, Vercel shows your address, like `https://smartride-deploy-abc.vercel.app`. You can rename it under **Settings → Domains** → **Edit** (for example `letsride-smartride.vercel.app`) if the name is free.
2. Go to **Settings → Environment Variables**, set `APP_URL` to that exact address (with `https://`, no `/` at the end) and save.
3. **Environment variable changes only apply after a redeploy:** **Deployments** → **⋯** on the newest one → **Redeploy**.

### V6. Test it online
Open your `vercel.app` address on your phone and do the A6 test flow: register (the code arrives by email), book with an ID and receipt, sign in as staff, confirm, start and end a rental, and try Forgot Password. Then send the link to your groupmates. Unlike the tunnel, it works even when your laptop is off.

### Updating the online site later
Change files in your `smartride-deploy` folder → GitHub Desktop → **Commit to main** → **Push origin**. Vercel redeploys automatically in about a minute.

### Updating after a change to the database (like the privacy update)
Some updates add new columns to the tables. After pasting the new files into your folder, open Command Prompt in the folder and run both:
```
npm run db:init
npm run db:init:cloud
```
The first updates your laptop database (start MySQL in XAMPP first), the second updates TiDB. It is safe to run again: existing data stays and you'll see lines like `+ added rentals.overtime_fee`. Then commit and push as above.

### Good to know
- **Free plan rules:** Vercel's free Hobby plan is for **personal, non-commercial** use, which fits a school project and its defense. If the client later runs their real business on it, they should move to Vercel **Pro** or a VPS (Part D).
- **Free database limits:** TiDB Cloud Starter has a monthly free allowance. Check your usage on the TiDB dashboard. A class project stays far below it.
- **Photos are shrunk automatically** in the browser before upload, so they fit Vercel's 4.5 MB per-request limit and load fast.
- **The first visit after a quiet period** may take a second or two longer while the server wakes up.
- **Errors:** open your project on Vercel → **Logs**. They show the same messages your Command Prompt shows on the laptop.

---

## Part D — Put it online

> **Only needed if you don't use Vercel (Part V).** **When to do this:** about **1–2 weeks before the defense**, not now. That leaves time to fix problems while keeping cost to about one month of hosting. Many VPS providers bill by the hour or month with no contract, so you can delete the server after the defense. Also check the [GitHub Student Developer Pack](https://education.github.com/pack): as a student you may qualify for free hosting credits and a free domain (offers change, so check what's currently listed). Everything you build in Parts A–C carries over: copy the same folder to the server and export your laptop database if you want to keep its data.

You need: a **server that runs Node.js + MySQL**, a **domain name**, and **HTTPS**.

### Which hosting?
| Option | Good for | Notes |
|---|---|---|
| **VPS** (DigitalOcean, Hostinger VPS, Vultr, AWS Lightsail…) running Ubuntu | **Recommended** — full control, steps below | You manage updates |
| Platform hosting (Railway, Render) + a MySQL add-on | Less setup | Their disks may reset — receipts/IDs need a persistent volume |
| Shared hosting with cPanel "Setup Node.js App" | Cheapest | Works if the plan supports Node 18+ and MySQL; follow your host's Node guide using the same `.env` |

### D1. Prepare the server (Ubuntu 22.04/24.04)
```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs mysql-server nginx
sudo npm install -g pm2
sudo mysql_secure_installation
```

### D2. Create the production database
```bash
sudo mysql
```
```sql
CREATE DATABASE smartride CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'smartride'@'localhost' IDENTIFIED BY 'A-DIFFERENT-strong-password';
GRANT ALL PRIVILEGES ON smartride.* TO 'smartride'@'localhost';
FLUSH PRIVILEGES;
EXIT;
```

### D3. Upload the code
Use Git (recommended — `.gitignore` already keeps `.env`, `node_modules` and uploads out of the repo) or WinSCP/FileZilla to copy this folder to `/var/www/smartride` (don't upload `node_modules` or your laptop's `.env`).

```bash
cd /var/www/smartride
npm ci --omit=dev
cp .env.example .env && nano .env
```

Production `.env` differences:
```
NODE_ENV=production
APP_URL=https://your-domain.com
DB_PASSWORD=A-DIFFERENT-strong-password
JWT_SECRET=<generate a NEW one, don't reuse the laptop's>
```
plus the same SMTP and Claude values from Parts B and C. Then:
```bash
chmod 600 .env
npm run db:init
npm run create-user -- --role owner --email ... --password "..." --first ... --last ... --phone 09XXXXXXXXX
```

### D4. Keep it running (PM2)
```bash
pm2 start deploy/ecosystem.config.js
pm2 save
pm2 startup        # run the command it prints, so the app starts after a reboot
pm2 logs smartride # see email logs / errors
```

### D5. Domain + Nginx + HTTPS
1. At your domain registrar, add an **A record** for `@` (and `www`) pointing to your server's IP.
2. ```bash
   sudo cp deploy/nginx-smartride.conf /etc/nginx/sites-available/smartride
   sudo nano /etc/nginx/sites-available/smartride     # replace your-domain.com
   sudo ln -s /etc/nginx/sites-available/smartride /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```
3. Free HTTPS certificate:
   ```bash
   sudo apt install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d your-domain.com -d www.your-domain.com
   ```
4. Firewall:
   ```bash
   sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
   ```

> **HTTPS is required in production.** With `NODE_ENV=production` the sign-in cookie is marked secure, so logging in over plain `http://` will appear to do nothing.

Open `https://your-domain.com` and repeat the A6 test flow — this time real emails arrive.

### D6. Backups (do this before real customers use it)
Everything important is in two places: the **database** and the **uploads/** folder.
```bash
sudo mkdir -p /var/backups/smartride
sudo crontab -e
```
Add (daily at 2 AM, keeps 14 days):
```
0 2 * * * mysqldump -u root smartride | gzip > /var/backups/smartride/db-$(date +\%F).sql.gz && tar czf /var/backups/smartride/uploads-$(date +\%F).tgz -C /var/www/smartride uploads && find /var/backups/smartride -mtime +14 -delete
```
Copy backups off the server regularly (e.g. download them weekly).

### D7. Updating the site later
```bash
cd /var/www/smartride && git pull && npm ci --omit=dev && pm2 restart smartride
```
`npm run db:init` is safe to re-run — it only creates missing tables and never deletes data.

**Changing the GCash QR or logos later:** replace the files in `public/img/` with new ones using the **same file names** (`gcash-qr.png` = the full GCash screenshot that gets saved, `gcash-qr-code.png` = the QR shown on the Summary step, `letsride-logo.png`, `scooter-logo.png`, `favicon.png`).

---

## Round 12 fixes

- Big group bookings: ID photos are shrunk to 1200 px when picked. If all photos together are still over 4 MB (the host allows 4.5 MB per request), they are shrunk further automatically before sending. Tested with 20 riders each uploading an ID: 7.7 MB shrunk to 2.9 MB and submitted. If it's somehow still too big, the customer is told to split the group or message on WhatsApp.
- Clearer errors: "too large" (413) and server errors (500+) now show plain messages instead of "Request failed (…)".
- Booking emails (received, confirmed, rejected, refunded, cancelled, moved, reminder) have a **View My Bookings** button linking to `APP_URL/my-bookings`. Set `APP_URL` on Vercel to `https://smartride-deploy.vercel.app` (it falls back to that address if missing).
- Today's time picker starts at the earliest time you can book today.
- Package cards: one Tab stop for the group; arrow keys move between packages.
- Top menu and bottom bar are named "Main" and "Quick links" for screen readers.
- No database change.

## Booking submit fix (December 5)

- **Fixed: "Submit Reservation" did nothing on the live site.** The receipt and ID photos were turned into files with `fetch()` on a `data:` URL, which the site's security policy (`connect-src 'self'` in vercel.json) blocks. Now converted directly in the browser. The same fix applies to staff uploading a GCash proof when starting or ending a rental.
- Any unexpected error on Submit, Sign in, Forgot password, Reset password or the Details step now shows a message instead of failing silently.
- Opening the My Bookings link (/my-bookings or /#myres) while signed out now asks you to sign in, then shows your bookings.
- Number of scooters: the − and + buttons are named for screen readers and fade at 1 and at the maximum.
- No database change.

## Gallery update (December 4)

- Order: the two photos first, then the videos (Laps around the Gorilla → Gorilla Attack! → Gorilla Attacked again! → the team ride).
- New files: `ride-laps.mp4/.jpg` (with sound) replaces `ride-circle`; `ride-attack-again.mp4/.jpg` (with sound) replaces `ride-gorilla`. New names so browsers don't show the cached old videos.
- Captions no longer say "Part" or "(with sound)".
- `ride-team-out.mp4/.jpg` (with sound) replaces `ride-doors` for the team video.
- `ride-circle.*`, `ride-gorilla.*` and `ride-doors.*` are no longer used and can be deleted.

## Round 10 fixes (gallery prequel video)

- New video `public/media/ride-circle.mp4` (+ poster `ride-circle.jpg`), sound removed. It's "Part 1" of the gorilla story; the stopping and pushing videos are now Part 2 and Part 3. The gallery has 6 items, so rows are even on phones (2 columns) and desktop (3 columns).
- Video tiles show only the orange play button and length until played; the browser's controls appear after you press play.
- More menu: has a screen-reader name and closes when keyboard focus leaves it.
- Sign-up form marks fields with errors as invalid for screen readers (including the consent box).
- Wording: confirmation time says "usually within 30 minutes during opening hours"; Endless Ride shows "Unlimited until 8 PM"; overtime "Over 1 hour, per full hour"; How It Works step 4 reworded; search preview says "start at ₱125".
- Tablet (600–899 px): bottom bar items are centered within 560 px.
- No database change.

## Round 9 fixes (gallery and phone menu)

- Phone bottom bar: FAQs moved into a new **More** button (opens a small menu with FAQs and Gallery). Closes on tap outside or Esc; More lights up on those pages.
- Gallery: two columns on phones, orange play badge and duration on each video, new captions for the gorilla videos and the team ride video.
- Photo viewer uses the full description as the large photo's alt text.
- vercel.json: `/media/*` and `/img/*` are cached for 7 days. If you replace a photo or video, give the new file a new name so visitors don't see the old one.
- No database change.

## Gallery and Round 8 fixes
- **Gallery page** (`/#gallery`, also `/gallery`): 2 photos and 3 videos in `public/media/`. Photos open larger when tapped; videos load only when played (with a preview image) and only one plays at a time. Linked from the top menu, the Home hero ("Photos & videos") and the footer. To add more, put a compressed JPG or MP4 in `public/media/` and copy one of the `<figure class="gl-it">` blocks in index.html.
- **Same-day lead time:** the booking page offers start times at least 30 minutes from now (`LEAD_MIN` in index.html); the server refuses same-day starts less than 15 minutes away (`SAME_DAY_LEAD` in src/routes/booking.js), leaving time to pay.
- **Fonts** load with `<link>` tags instead of a CSS `@import`.
- **Home-screen icon:** `img/apple-touch-icon.png`, `img/icon-192.png`, `img/icon-512.png` and `manifest.webmanifest`.

## Round 7 fixes (signed-in screens)
- Light-mode text in the staff and owner dashboard is darker (`--a-muted` #5f6570), and the red, green and amber status colours were darkened a step so badges, toasts, the fee row and "Cancel booking" pass 4.5:1 contrast. Dark mode is unchanged.
- Move to another date/time uses the same rules as booking: up to 60 days ahead, past dates flagged straight away, times rounded to 15 minutes.
- Owner → Packages: each price box is a labeled, full-height tap target with a visible focus ring.
- Staff and owner: Confirm/Reject and other small buttons are at least 36 px tall; filter chips and "Scooters ›"/"View All ›" are 44 px on phones; toasts sit bottom-right on the desktop dashboard.

## Round 6 fixes
- Home badge on phones is a short one-line version ("Open now · 20 available"), so the facts strip stays above the bottom bar. "Free" now reads "available" everywhere.
- Privacy Notice lists the GCash number, account name and reference number (and keeps them with payment records for 5 years); privacy requests can also go through WhatsApp.
- Booking Policies cover the 60-day booking window, 15-minute start times, the 15-minute hold while paying, and changing or cancelling.
- New FAQ: "How can I contact you?" (WhatsApp, Facebook, email, counter). Visit Us lists WhatsApp first.
- Fewer requests: one availability check when the Book page opens, the Home badge only refreshes while Home is open, and the background photo only downloads on pages that show it.

## Round 5 fixes and contact links
- **Contact:** WhatsApp (+63 915 217 5526, opens wa.me/639152175526) and the Facebook page (facebook.com/letsridescooterrental) appear in Visit Us, the FAQ "Still have a question?" buttons and the footer.
- **Home:** the page is the hero only again (no section underneath, no pause button). The moving strip still stops while hovered or focused, and "reduce motion" turns it off.
- **Availability messages:** if the availability check fails, the booking page says it couldn't check and offers "Try again" instead of "all booked". A really full slot shows an amber warning.
- **Safety net:** if the hold columns are missing from the database, availability still works (holds are skipped and the log says to run `npm run db:init:cloud`). If availability checks fail 3 times within 10 minutes, the owner gets one email (at most once an hour) at OWNER_EMAIL, else NOTIFY_EMAIL.
- **Small fixes:** "Rides start at ₱125" stays on one line, the hero badge says "Opens tomorrow at 11 AM" after closing, and the Packages subtitle no longer repeats the fee.

## Round 4 audit fixes
**Database change:** run `npm run db:init` (local) and `npm run db:init:cloud` (TiDB) once before pushing. It adds five hold_* columns to the `ref_issued` table.

- **Scooter hold while paying:** when a customer reaches the payment step, their scooters are held for 15 minutes so nobody else can book them. The page shows a countdown; if the hold runs out they can still submit and the server re-checks availability.
- **Booking window:** dates can be booked up to 60 days ahead (`MAX_DAYS` in src/util.js and public/index.html). Past or too-far dates show an error as soon as they are picked, and start times snap to 15-minute steps.
- **Phone numbers** must be 11 digits starting with 09 (registration and staff-added renters).
- **Registration** needs a tick box agreeing to the Booking Policies and Privacy Notice.
- **Confirmation and reschedule emails** carry a calendar file (.ics) the customer can open to add the ride to their calendar.
- **Wrong addresses:** /book, /packages, /faq, /howto and /my-bookings redirect to the right page; anything else shows a branded "page not found" (public/404.html).
- **Header:** the top menu shows from 900 px wide; narrower screens (phones and tablets) use the bottom bar. Signed in on smaller desktops, the name and "Log Out" text fold into icons.
- **Home page:** a short section under the hero (three steps, package cards, Visit us), a "How booking works" link, a pause button for the moving facts strip, and "X scooters free now" in the badge during opening hours.
- **Packages page:** a "Good to know" section (discounts, fee, ride hours, overtime). How It Works and Packages use the same centred header as FAQs.
- **FAQs:** answers start closed and open smoothly; the whole question row is tappable.
- **Accessibility and search:** skip link and main region, a page title per page, "current page" announced in the menus, FAQ structured data, robots.txt and sitemap.xml, and security headers in vercel.json.

## Home page hero and page backgrounds
The site opens on its own Home page (nav order: Home > How It Works > Packages > FAQs > Book a Ride; the logo also goes Home). How It Works is now a separate page at /#howto. The Home page is a full-screen dark navy hero: a glowing orange arc, the headline with highlighted words, an "Open now / Opens 11 AM" badge (Manila time), a Book a Ride button and a scrolling strip of key facts. While you are at the top of the Home page the header turns see-through with the white logo; it becomes solid again once you scroll. All other public pages (How It Works, Packages, FAQs, Book a Ride, My Bookings) show a faded, blurred black-and-white photo of the counter behind the content (public/img/bg-mall.jpg). To use a different photo, replace that file with another wide JPG of the same name. The moving strip stops for visitors who turn on "reduce motion".

## Dark and light mode
The moon/sun button sits next to Sign In on the public site, and in the top bar of the staff and owner dashboard (next to the phone menu on small screens). The first visit follows the device's own setting; once someone taps the button, their choice is saved in that browser and kept across pages and visits. In dark mode the logo switches to a white version (letsride-logo-white.png and scooter-logo-white.png in public/img) so the navy parts stay visible. The Let's Ride orange stays the same in both modes, and text on orange buttons and cards stays dark so it is easy to read. No database changes are needed.

## Overtime fees
When staff end a rental after its timer ran out, the system adds the overtime fee automatically. It goes into **Payments** (type *Overtime*) and into the revenue, the dashboard, AI Analytics and the Excel export.
- Less than 15 min late: grace period, no fee
- 15–44 min late: + 30-min rate (the Fast Half Ride regular rate, ₱125)
- 45–60 min late: + 1-hour rate (the Power Hour Ride regular rate, ₱200)
- More than 1 hour: each full hour adds the 1-hour rate, and the extra minutes follow the same rule (for example, 1 hr 20 min late = ₱200 + ₱125)

The End Rental window shows the fee before ending and lets staff pick Cash or GCash. The rates follow the package prices, so if the owner changes the 30-min or 1-hour package price, the overtime rate changes too. Rentals with no timer (Endless Ride) never get an overtime fee.

## Booking hours rule
Rides must **end by 8:00 PM** (mall closing). The latest start time is 8:00 PM minus the ride length: Fast Half 7:30 PM, Power Hour 7:00 PM, Triple Play 5:00 PM. **Endless Ride** uses the same 5:00 PM cut-off, because starting later would give less riding time than the cheaper Triple Play Ride. The rule is checked on the booking page, when a customer moves a booking, and on the server (`src/availability.js` → `latestStart`). To change closing time, edit `20 * 60` there and in `latestStart` in `public/index.html`.

## Refund alerts for the owner
When a booking is rejected with a refund, or expires unanswered, an email goes to `OWNER_EMAIL` (optional; falls back to `NOTIFY_EMAIL`). The owner dashboard also shows a **Refunds to Send** tile. For expired bookings, the refund dialog shows the GCash receipt and offers **Receipt is invalid — no refund due**.

## Page caching
`index.html` and `staff.js` are served with `Cache-Control: no-cache` (in `vercel.json` and `server.js`), so every visitor gets an update as soon as you push.

## GCash details and receipts
- **Bookings:** with the receipt, customers enter the **GCash number they paid from**, the **name on that GCash account** and the **GCash reference no.** (number and name are pre-filled from their account). Staff see these on each reservation card and in the receipt viewer, so they can match the payment in the shop's GCash inbox.
- **Refunds:** the owner's *Mark as Refunded* dialog shows exactly where to send the money (number, account name, with Copy buttons), the customer's original payment ref, and the receipt — no need to scroll back through GCash history. My Bookings shows the customer which number the refund goes to.
- **Overtime paid by GCash:** the End Rental dialog asks for a photo of the GCash receipt and its reference number. Both appear under **Payments → View**. Cash overtime needs nothing extra.
- Bookings made before this update have no saved GCash details; the refund dialog then shows the receipt and the customer's phone instead.

## Rejections and refunds
- **Reject** asks staff for a reason (pick a common one or type a message). The customer gets it by email and sees it in **My Bookings**.
- When rejecting, staff also choose whether to **refund the fee**. Picking an invalid or reused GCash receipt sets it to **No** automatically (no valid payment was received, so nothing is refunded); other reasons set it to **Yes**. Staff can change the choice.
- A rejection with a refund — or a booking that expired because nobody answered it — is marked **Refund pending** and appears in **Reservations → Refunds to send**.
- After sending the money back by GCash, the **owner** clicks **💸 Mark as Refunded** (optionally entering the GCash reference number). The customer is emailed and My Bookings changes to **Refunded ✓**. Staff accounts can see refund status but only the owner can mark it.
- The Booking Policies and FAQ tell customers refunds usually take 24–48 hours.

## Customer features
- **My Bookings** (shown after a customer signs in): status of each reservation, reference number, totals, and — before the ride starts — **Add to Calendar**, **Move** (checks free scooters for the new time) and **Cancel** (fee not refunded, ID photos deleted). Staff get an email about each move or cancellation (`NOTIFY_EMAIL`) and see cancelled bookings in Reservations → Cancelled.
- **How It Works** page also has **Visit Us** (location, hours, contact email from `CONTACT_EMAIL`) and an **FAQ**. Edit these in `public/index.html` (search for `id="visit"` and `class="faq"`).
- **Link previews:** when the site link is shared on Facebook or Messenger it shows `public/img/og-image.png`. If your site address changes from `smartride-deploy.vercel.app`, update the `og:image` line at the top of `public/index.html`.
- **Staff screens load separately:** their code is in `public/staff.js` and downloads only when a staff or owner account signs in, so the customer page is about a third of its old size. If you edit `staff.js`, change the `?v=` number in `STAFF_JS` in `index.html` so browsers fetch the new copy.

## Booking Policies and availability
- **Booking Policies** (footer link, Register form, Packages, How It Works, receipt step) is one text in `public/index.html` → `id="policyModal"`. The overtime amounts are filled in automatically from the 30-minute and 1-hour package prices. **Have the owner confirm the refund rules** before launch: refunded when staff reject or don't confirm in time; not refunded for cancellations or no-shows.
- **Availability per time slot:** the booking form asks the server how many scooters are free for the chosen date, time and package (`src/availability.js`). It subtracts reservations (pending and confirmed) that overlap in time, scooters under maintenance, and — for today — rentals still out. Endless Ride counts until the end of the day. The server checks again when the booking is submitted, so two people can't take the same last scooters.
- **Past times:** for today, only times after the current Philippine time can be booked.

## Automatic data cleanup (retention)
Runs once a day at about 8:00 AM Philippine time (Vercel Cron, needs `CRON_SECRET`) and also whenever staff open the dashboard, so it works on your laptop too. Code: `src/retention.js`.
| What | When |
|---|---|
| Pending reservations nobody answered | Marked **Expired** the day after the reservation date; their ID photos are deleted |
| Riders' phone numbers and emails on reservations | Erased 1 year after the reservation date (name, date and package stay) |
| Payments, GCash receipts, rentals, reservations | Kept for 5 years as the Tax Code requires (Sec. 235, as amended by RA 11976), deleted after the 6th full year |
| Unused sign-up codes and password-reset links | Deleted once expired |
| Confirmed bookings for today | A reminder email is sent to the customer (once per booking; again if they move it) |

## Starting fresh (reset revenue and reservations to 0)
Deletes **all** reservations, rentals, payments and uploaded receipts/IDs. Accounts, packages, scooters and maintenance logs stay. Reference numbers start again at 0001. **This cannot be undone.**
```
npm run reset-data:cloud     (the online site)
npm run reset-data           (your laptop copy; start MySQL first)
```
It asks you to type `RESET` before deleting anything.

## Data privacy (RA 10173 — Data Privacy Act of 2012)
- **Privacy Notice:** linked in the page footer and on the register form. It says what is collected, why, who can see it, how long it is kept, and the customer's rights, with the business contact email.
- **Consent:** a rider who picks a discount must tick *"I agree to the Privacy Notice..."* before the valid ID can be submitted. The time of consent is saved.
- **ID photos are deleted automatically:** when staff or the owner confirm or reject a reservation, the uploaded ID photos are permanently removed from the database. Only a record stays: whether the ID was verified, who checked it and when. The customer's confirmation/rejection email says the ID has been deleted.
- **Only staff and the owner** (signed in) can open an ID before the decision. Customers and the public cannot.
- **GCash receipts are kept** as payment records (proof of payment for the business's sales and books).
- **Security:** passwords are hashed (bcrypt), the site runs over HTTPS, and TiDB encrypts the database in transit and at rest.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `ER_ACCESS_DENIED_ERROR` | `DB_USER`/`DB_PASSWORD` in `.env` don't match the MySQL user from A2/D2 |
| `ER_BAD_DB_ERROR` | The `smartride` database wasn't created — run the `CREATE DATABASE` step |
| `JWT_SECRET is missing or shorter than 32 characters` | Generate one (A3 step 3) |
| Login does nothing on the live site | You're on `http://` with `NODE_ENV=production` — finish D5 (HTTPS) |
| "Cross-site request blocked" | Set `APP_URL` in `.env` to the exact link you're opening (tunnel or domain) and restart. On a VPS, use the provided Nginx config unchanged apart from the domain |
| Tunnel link shows an error / "502" | `npm start` isn't running, or MySQL isn't started in XAMPP |
| Emails not arriving | Check `pm2 logs`. `[mail:not-configured]` = `SMTP_HOST` empty. `Invalid login` = use a Gmail **App password**, not your normal password. Check spam |
| Reset link points to localhost | Set `APP_URL` to your real `https://` domain and restart |
| AI says "not configured" | `ANTHROPIC_API_KEY` missing — restart after adding it |
| AI says "unavailable right now" | `pm2 logs` shows the reason: 401 = wrong key, 403/400 about workspace = create a workspace-scoped key, billing/credit errors = add credits in the Console |
| Upload rejected | Only JPG, PNG, WEBP or GIF up to 10 MB are accepted |
| `413 Request Entity Too Large` | Nginx is missing `client_max_body_size 30M;` |
| `db:init:cloud` says `Could not read .env.cloud` | Create the file in the `smartride-deploy` folder (V2 step 1). Check it's not named `.env.cloud.txt` |
| `db:init:cloud`: `Access denied` or `connections using insecure transport are prohibited` | Use the TiDB **User** with its prefix (like `4AbCdEfGh.root`), `DB_PORT=4000` and `DB_SSL=true`. Generate a new password in TiDB if unsure |
| Vercel site shows "Something went wrong" / 500 | Vercel → **Logs**. Usually a missing or misspelled environment variable. Fix it, then **Redeploy** |
| Login doesn't stay signed in on Vercel | `APP_URL` must be your exact `https://…vercel.app` address. Redeploy after changing it |
| Changed an environment variable but nothing changed | Environment variables only apply after **Redeploy** |
| "The photos are too large to send together" | Re-upload the photos; very large or many photos can exceed the 4.5 MB per-request limit |

## What changed from the demo version
- Demo accounts and sample data are gone — everything is stored in MySQL.
- Passwords are hashed (bcrypt); sessions use a secure, http-only cookie.
- Prices, totals and scooter availability are **recalculated on the server**, so they can't be tampered with from the browser.
- Reservation reference numbers are issued by the server and can't collide.
- Receipts, IDs and payment proofs are checked to be real images and are only viewable by Staff/Owner.
- Deleting a scooter or package keeps its history (it's hidden, not erased), so old payments and reports stay correct.
- The Excel export (Ayala Malls Annex A-1 template) works the same — it's built into the page.

## Credits
Animated icons (home, dashboard, map pin, clock, mail, download, lock, wallet, plug, discount badge) are adapted from **itshover** (https://www.itshover.com), licensed under Apache-2.0 — see `public/img/ITSHOVER-LICENSE.txt`. The original React/Motion animations were rewritten as plain SVG + CSS, so the site needs no React. They play when the button or card around them is hovered or focused, and stop when the device is set to reduce motion.

---

## Upgrade — December 2026 data-integrity update

This update changes the database structure. Run it **once** on each database after pulling the new code:

```
npm run db:init          # your laptop (XAMPP) — try this first
npm run db:init:cloud    # the live TiDB Cloud database
```

What it does (safe to run more than once — every step checks first):
1. **Foreign keys for every relationship.** 13 new constraints, so a rental, payment, booking or photo can never point to a record that doesn't exist. Broken references are cleaned (set to empty) before the keys are added.
2. **Staff IDs instead of typed names.** `reservations.refunded_by` → `refunded_by_id` and `reservation_riders.id_checked_by` → `id_checked_by_id`. Existing names are matched to the staff/owner accounts automatically.
3. **One lowercase style for stored values.** Payment method/type and maintenance priority/status are stored in lowercase (`gcash`, `reservation_fee`, `ongoing` …). The screens still show the same labels (GCash, Reservation Fee, Ongoing).

Then push the code to GitHub so Vercel redeploys. Run the database step **before** the new code goes live.
