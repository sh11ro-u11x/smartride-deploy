const mysql = require('mysql2/promise');

// Settings shared by the app and the setup scripts.
// DB_SSL=true is required for cloud databases such as TiDB Cloud (uses the system's trusted certificates).
function dbConfig(extra) {
  const ssl = process.env.DB_SSL === 'true' ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } : undefined;
  return Object.assign({
    host: process.env.DB_HOST || 'localhost',
    port: +(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    charset: 'utf8mb4',
    ssl,
  }, extra || {});
}

const pool = mysql.createPool(dbConfig({
  waitForConnections: true,
  connectionLimit: 5,
  maxIdle: 5,
  idleTimeout: 60000,
  enableKeepAlive: true,
  dateStrings: true,        // keep DATE/DATETIME as plain strings (no timezone surprises)
  timezone: '+08:00',
}));
// Every connection works in Philippine time so NOW(), CURDATE() and UNIX_TIMESTAMP() agree.
pool.pool.on('connection', (c) => c.query("SET time_zone = '+08:00'"));

const q = (sql, params) => pool.query(sql, params).then(([rows]) => rows);

async function tx(fn) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const out = await fn(c);
    await c.commit();
    return out;
  } catch (e) {
    try { await c.rollback(); } catch (_) {}
    throw e;
  } finally {
    c.release();
  }
}
module.exports = { pool, q, tx, dbConfig };
