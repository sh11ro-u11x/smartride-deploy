// Loads settings for the setup scripts.
//   default:            .env               (your laptop / XAMPP)
//   --env .env.cloud    another file       (e.g. your TiDB Cloud database for Vercel)
const path = require('path');
const i = process.argv.indexOf('--env');
const file = i > -1 ? process.argv[i + 1] : '.env';
if (i > -1) process.argv.splice(i, 2);
const r = require('dotenv').config({ path: path.resolve(process.cwd(), file) });
if (r.error) { console.error(`✗ Could not read ${file}. Make sure the file exists in this folder.`); process.exit(1); }
console.log(`Using settings from ${file} → database ${process.env.DB_NAME} on ${process.env.DB_HOST}`);
