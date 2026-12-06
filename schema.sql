-- SmartRide database schema (MySQL 5.7+ / 8.x / MariaDB 10.4+)
-- Create the database first, then run:  npm run db:init   (or import this file in phpMyAdmin)
-- All DATETIME values are stored in Philippine time (UTC+8); the app sets the connection time zone to match.
-- Works on MySQL/MariaDB (XAMPP) and on TiDB Cloud. The /*T![auto_id_cache] ... */ parts only apply on TiDB
-- (they keep record numbers like R-001, R-002 in order); MySQL and MariaDB treat them as comments.

-- Uploaded images (GCash receipts, valid IDs, payment proofs). Kept in the database so they survive on hosts without a permanent disk (Vercel).
CREATE TABLE IF NOT EXISTS files (
  name VARCHAR(80) PRIMARY KEY,
  kind ENUM('receipts','ids','proofs') NOT NULL,
  mime VARCHAR(30) NOT NULL,
  data MEDIUMBLOB NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  role ENUM('owner','staff','customer') NOT NULL DEFAULT 'customer',
  first_name VARCHAR(80) NOT NULL,
  last_name VARCHAR(80) NOT NULL,
  phone CHAR(11) NOT NULL,
  notes VARCHAR(500) NULL,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_users_role (role),
  CONSTRAINT fk_users_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

CREATE TABLE IF NOT EXISTS password_resets (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pr_token (token_hash),
  CONSTRAINT fk_pr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

-- Sign-ups waiting for the customer to type the 6-digit code emailed to them.
-- The account is only created in `users` after the code is verified.
CREATE TABLE IF NOT EXISTS pending_registrations (
  email VARCHAR(190) PRIMARY KEY,
  first_name VARCHAR(80) NOT NULL,
  last_name VARCHAR(80) NOT NULL,
  phone CHAR(11) NOT NULL,
  password_hash VARCHAR(100) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  sends TINYINT UNSIGNED NOT NULL DEFAULT 1,
  expires_at DATETIME NOT NULL,
  last_sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS packages (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  minutes INT UNSIGNED NOT NULL DEFAULT 0,          -- 0 = unlimited
  regular_rate INT UNSIGNED NOT NULL,
  discount_rate INT UNSIGNED NOT NULL,
  popular TINYINT(1) NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,             -- 0 = deleted (kept for history)
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

CREATE TABLE IF NOT EXISTS price_history (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  package_id INT UNSIGNED NOT NULL,
  old_regular INT UNSIGNED NOT NULL,
  new_regular INT UNSIGNED NOT NULL,
  old_discount INT UNSIGNED NOT NULL,
  new_discount INT UNSIGNED NOT NULL,
  changed_by INT UNSIGNED NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ph_pkg FOREIGN KEY (package_id) REFERENCES packages(id),
  CONSTRAINT fk_ph_changed_by FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

CREATE TABLE IF NOT EXISTS scooters (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  unit VARCHAR(40) NOT NULL UNIQUE,
  color VARCHAR(40) NOT NULL DEFAULT '',
  trips INT UNSIGNED NOT NULL DEFAULT 0,
  hours DECIMAL(10,1) NOT NULL DEFAULT 0,
  status ENUM('available','rented','maintenance') NOT NULL DEFAULT 'available',
  deleted_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

CREATE TABLE IF NOT EXISTS maintenance_logs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scooter_id INT UNSIGNED NOT NULL,
  issue VARCHAR(500) NOT NULL,
  technician VARCHAR(80) NOT NULL DEFAULT '',
  priority ENUM('high','medium','low') NOT NULL DEFAULT 'high',
  status ENUM('ongoing','scheduled','resolved') NOT NULL DEFAULT 'ongoing',
  reported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ml_scooter (scooter_id, status),
  CONSTRAINT fk_ml_scooter FOREIGN KEY (scooter_id) REFERENCES scooters(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

-- Reservation reference numbers (LR-YYYY-NNNN) are issued before payment so the customer can put them in the GCash note.
CREATE TABLE IF NOT EXISTS ref_seq (id TINYINT UNSIGNED PRIMARY KEY, n INT UNSIGNED NOT NULL) ENGINE=InnoDB;
INSERT IGNORE INTO ref_seq (id, n) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS ref_issued (
  ref VARCHAR(20) PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  used TINYINT(1) NOT NULL DEFAULT 0,
  hold_date DATE NULL,
  hold_time TIME NULL,
  hold_minutes INT UNSIGNED NULL,
  hold_pax INT UNSIGNED NULL,
  hold_until DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ri_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS reservations (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ref VARCHAR(20) NOT NULL UNIQUE,
  user_id INT UNSIGNED NOT NULL,
  package_id INT UNSIGNED NOT NULL,
  package_name VARCHAR(80) NOT NULL,
  res_date DATE NOT NULL,
  res_time TIME NOT NULL,
  pax TINYINT UNSIGNED NOT NULL,
  total INT UNSIGNED NOT NULL,
  fee INT UNSIGNED NOT NULL,
  balance INT UNSIGNED NOT NULL,
  status ENUM('pending','confirmed','rejected','started','expired','cancelled') NOT NULL DEFAULT 'pending',   -- expired = never answered before its date
  receipt_file VARCHAR(80) NULL,
  reminder_sent_at DATETIME NULL,                   -- morning-of reminder email
  gcash_number CHAR(11) NULL,                       -- GCash number the fee was paid from (refunds go here)
  gcash_name VARCHAR(120) NULL,                     -- name on that GCash account
  gcash_ref VARCHAR(30) NULL,                       -- GCash reference number on the receipt
  reject_reason VARCHAR(500) NULL,                  -- why staff rejected it (shown to the customer)
  refund_status ENUM('none','pending','refunded') NOT NULL DEFAULT 'none',
  refund_ref VARCHAR(60) NULL,                      -- GCash reference number of the refund
  refunded_at DATETIME NULL,
  refunded_by_id INT UNSIGNED NULL,                 -- owner (Admin) who sent the refund
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_res_status (status),
  KEY idx_res_user (user_id),
  CONSTRAINT fk_res_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_res_pkg FOREIGN KEY (package_id) REFERENCES packages(id),
  CONSTRAINT fk_res_ref FOREIGN KEY (ref) REFERENCES ref_issued(ref),
  CONSTRAINT fk_res_receipt FOREIGN KEY (receipt_file) REFERENCES files(name) ON DELETE SET NULL,
  CONSTRAINT fk_res_refunded_by FOREIGN KEY (refunded_by_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

CREATE TABLE IF NOT EXISTS reservation_riders (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  reservation_id INT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  phone CHAR(11) NOT NULL,
  email VARCHAR(190) NOT NULL,
  discount_type ENUM('senior','pwd','student') NULL,
  id_file VARCHAR(80) NULL,
  id_verified TINYINT(1) NOT NULL DEFAULT 0,
  id_consent_at DATETIME NULL,          -- when the rider agreed to the privacy notice for their ID
  id_checked_by_id INT UNSIGNED NULL,   -- staff/owner who confirmed or rejected the booking (NULL = removed by the system)
  id_deleted_at DATETIME NULL,          -- when the ID photo was permanently deleted (RA 10173: not kept longer than necessary)
  CONSTRAINT fk_rr_res FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE CASCADE,
  CONSTRAINT fk_rr_id_file FOREIGN KEY (id_file) REFERENCES files(name) ON DELETE SET NULL,
  CONSTRAINT fk_rr_checked_by FOREIGN KEY (id_checked_by_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

CREATE TABLE IF NOT EXISTS rentals (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scooter_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NULL,
  renter_name VARCHAR(120) NOT NULL,
  package_id INT UNSIGNED NOT NULL,
  package_name VARCHAR(80) NOT NULL,
  reservation_id INT UNSIGNED NULL,
  source ENUM('walkin','reservation') NOT NULL DEFAULT 'walkin',
  time_in TIME NOT NULL,
  time_out TIME NULL,
  started_at DATETIME NOT NULL,
  ends_at DATETIME NULL,                            -- NULL = open / unlimited ride (no countdown)
  ended_at DATETIME NULL,
  amount INT UNSIGNED NOT NULL,
  overtime_fee INT UNSIGNED NOT NULL DEFAULT 0,     -- charged when the rental ended late
  method ENUM('cash','gcash') NOT NULL,
  status ENUM('active','completed') NOT NULL DEFAULT 'active',
  KEY idx_rent_status (status),
  KEY idx_rent_scooter (scooter_id, status),
  CONSTRAINT fk_rent_scooter FOREIGN KEY (scooter_id) REFERENCES scooters(id),
  CONSTRAINT fk_rent_pkg FOREIGN KEY (package_id) REFERENCES packages(id),
  CONSTRAINT fk_rent_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_rent_res FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

CREATE TABLE IF NOT EXISTS payments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rental_id INT UNSIGNED NULL,
  reservation_id INT UNSIGNED NULL,
  customer_name VARCHAR(120) NOT NULL,
  package_name VARCHAR(80) NOT NULL,
  method ENUM('cash','gcash') NOT NULL,
  amount INT UNSIGNED NOT NULL,
  type ENUM('regular','discounted','reservation_fee','overtime') NOT NULL,
  gcash_ref VARCHAR(30) NULL,                       -- GCash reference number, when paid by GCash
  proof_file VARCHAR(80) NULL,
  paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pay_date (paid_at),
  CONSTRAINT fk_pay_rental FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE SET NULL,
  CONSTRAINT fk_pay_res FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE SET NULL,
  CONSTRAINT fk_pay_proof FOREIGN KEY (proof_file) REFERENCES files(name) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 /*T![auto_id_cache] AUTO_ID_CACHE=1 */;

-- ── Starting data (only inserted when the tables are empty) ──
INSERT INTO packages (name, minutes, regular_rate, discount_rate, popular)
SELECT * FROM (
  SELECT 'Fast Half Ride' AS name, 30 AS minutes, 125 AS regular_rate, 100 AS discount_rate, 0 AS popular
  UNION ALL SELECT 'Power Hour Ride', 60, 200, 160, 1
  UNION ALL SELECT 'Triple Play Ride', 180, 550, 440, 0
  UNION ALL SELECT 'Endless Ride', 0, 750, 600, 0
) AS seed
WHERE NOT EXISTS (SELECT 1 FROM packages);

INSERT IGNORE INTO scooters (unit, color) VALUES
 ('SC-01','Yellow'),('SC-02','Blue'),('SC-03','White'),('SC-04','Green'),('SC-05','Black'),
 ('SC-06','Red'),('SC-07','Orange'),('SC-08','Pink'),('SC-09','Silver'),('SC-10','Gray'),
 ('SC-11','Teal'),('SC-12','Navy'),('SC-13','Gold'),('SC-14','Brown'),('SC-15','Cyan'),
 ('SC-16','Maroon'),('SC-17','Lime'),('SC-18','Beige'),('SC-19','Violet'),('SC-20','Purple');
