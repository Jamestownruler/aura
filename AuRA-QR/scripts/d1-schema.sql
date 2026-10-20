-- AuRA sync receiver — the server side of the kiosk's sync outbox.
--
-- The bundle the kiosk pushes is `aura-sync-v1` (kikodector-master/src/services/syncService.ts).
-- It carries RECORDS ONLY: attendance rows, roster rows, class rows. It never
-- carries biometric material — face templates, palm ridges and QR secrets stay
-- on the device. That property is the reason this schema has no vault column
-- anywhere, and it must stay that way.
--
-- Merge semantics mirror the device's own (docs/sync-outbox.md): last write wins
-- on the row timestamp, rows are additive and never deleted. A re-push of the
-- same bundle is a no-op.

CREATE TABLE IF NOT EXISTS attendance (
  lrn          TEXT NOT NULL,
  name         TEXT NOT NULL,
  gender       TEXT,
  school_date  TEXT NOT NULL,
  timestamp    TEXT NOT NULL,
  time         TEXT,
  status       TEXT,
  method       TEXT,
  confidence   REAL,
  verified     INTEGER,
  section      TEXT,
  device_id    TEXT,
  received_at  TEXT,
  PRIMARY KEY (lrn, school_date, section)
);

CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(school_date);
CREATE INDEX IF NOT EXISTS idx_attendance_method ON attendance(method);

CREATE TABLE IF NOT EXISTS students (
  lrn          TEXT PRIMARY KEY,
  name         TEXT,
  gender       TEXT,
  section      TEXT,
  updated_at   TEXT,
  device_id    TEXT,
  received_at  TEXT
);

CREATE TABLE IF NOT EXISTS classes (
  id           TEXT PRIMARY KEY,
  name         TEXT,
  period       TEXT,
  mode         TEXT,
  created_at   TEXT,
  device_id    TEXT,
  received_at  TEXT
);

-- One row per push, so a device that stops pushing is visible as a gap.
CREATE TABLE IF NOT EXISTS pushes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id    TEXT,
  received_at  TEXT,
  attendance   INTEGER,
  students     INTEGER,
  classes      INTEGER
);

CREATE INDEX IF NOT EXISTS idx_pushes_device ON pushes(device_id);
