PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS citizens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS police_officers (
  id TEXT PRIMARY KEY,
  police_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  station TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('citizen', 'police')),
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_reset_codes (
  id TEXT PRIMARY KEY,
  citizen_id TEXT NOT NULL REFERENCES citizens(id),
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS missing_persons (
  id TEXT PRIMARY KEY,
  citizen_id TEXT NOT NULL REFERENCES citizens(id),
  name TEXT NOT NULL,
  age INTEGER NOT NULL CHECK (age BETWEEN 0 AND 120),
  gender TEXT NOT NULL DEFAULT '',
  height INTEGER,
  weight INTEGER,
  build TEXT NOT NULL DEFAULT '',
  identification_marks TEXT NOT NULL DEFAULT '',
  languages TEXT NOT NULL DEFAULT '',
  photo TEXT NOT NULL,
  last_seen_date TEXT NOT NULL,
  last_seen_time TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL,
  clothing TEXT NOT NULL DEFAULT '',
  belongings TEXT NOT NULL DEFAULT '',
  circumstances TEXT NOT NULL DEFAULT '',
  reporter_name TEXT NOT NULL,
  reporter_relation TEXT NOT NULL DEFAULT '',
  reporter_phone TEXT NOT NULL,
  reporter_email TEXT NOT NULL,
  police_station_contacted TEXT NOT NULL DEFAULT '',
  complaint_reference TEXT NOT NULL DEFAULT '',
  police_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL UNIQUE,
  missing_person_id TEXT NOT NULL UNIQUE REFERENCES missing_persons(id),
  citizen_id TEXT NOT NULL REFERENCES citizens(id),
  assigned_officer_id TEXT REFERENCES police_officers(id),
  assigned_officer_name TEXT NOT NULL DEFAULT '',
  assigned_station TEXT NOT NULL DEFAULT '',
  current_remarks TEXT NOT NULL DEFAULT '',
  current_status TEXT NOT NULL CHECK (current_status IN (
    'Report Submitted',
    'Under Verification',
    'FIR Registered',
    'Investigation Started',
    'Person Found',
    'Case Closed'
  )),
  verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL REFERENCES cases(id),
  status TEXT NOT NULL CHECK (status IN (
    'Report Submitted',
    'Under Verification',
    'FIR Registered',
    'Investigation Started',
    'Person Found',
    'Case Closed'
  )),
  remarks TEXT NOT NULL DEFAULT '',
  actor_type TEXT NOT NULL CHECK (actor_type IN ('citizen', 'police')),
  actor_id TEXT NOT NULL,
  officer_id TEXT REFERENCES police_officers(id),
  citizen_id TEXT REFERENCES citizens(id),
  officer_name TEXT NOT NULL DEFAULT '',
  officer_police_id TEXT NOT NULL DEFAULT '',
  police_station TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  citizen_id TEXT NOT NULL REFERENCES citizens(id),
  case_id TEXT NOT NULL REFERENCES cases(id),
  message TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('citizen', 'police', 'system', 'public')),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS found_reports (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL UNIQUE,
  citizen_id TEXT NOT NULL REFERENCES citizens(id),
  age INTEGER CHECK (age IS NULL OR (age BETWEEN 0 AND 120)),
  gender TEXT NOT NULL DEFAULT '',
  height INTEGER CHECK (height IS NULL OR (height BETWEEN 30 AND 250)),
  clothing TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL,
  found_datetime TEXT NOT NULL,
  reporter_phone TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  photo TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Found information' CHECK (status IN (
    'Found information',
    'Under review',
    'Referred to police',
    'Matched to case',
    'Resolved'
  )),
  matched_case_id TEXT REFERENCES cases(id),
  assigned_officer_id TEXT REFERENCES police_officers(id),
  assigned_officer_name TEXT NOT NULL DEFAULT '',
  police_remarks TEXT NOT NULL DEFAULT '',
  verified_public INTEGER NOT NULL DEFAULT 0 CHECK (verified_public IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_tips (
  id TEXT PRIMARY KEY,
  tip_id TEXT NOT NULL UNIQUE,
  case_id TEXT NOT NULL REFERENCES cases(id),
  submitted_by_citizen_id TEXT REFERENCES citizens(id),
  sighting_location TEXT NOT NULL,
  sighting_datetime TEXT NOT NULL,
  description TEXT NOT NULL,
  reporter_name TEXT NOT NULL DEFAULT '',
  reporter_contact TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'New' CHECK (status IN (
    'New',
    'Reviewed',
    'Follow-up Required',
    'Dismissed'
  )),
  police_notes TEXT NOT NULL DEFAULT '',
  reviewed_by_officer_id TEXT REFERENCES police_officers(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user
  ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires
  ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_reset_codes_citizen
  ON password_reset_codes(citizen_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cases_citizen_updated
  ON cases(citizen_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cases_status_verified
  ON cases(current_status, verified);
CREATE INDEX IF NOT EXISTS idx_missing_persons_name
  ON missing_persons(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_missing_persons_location
  ON missing_persons(location COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_case_history_case_created
  ON case_status_history(case_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_notifications_citizen_created
  ON notifications(citizen_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created
  ON audit_log(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_found_reports_citizen
  ON found_reports(citizen_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_found_reports_status
  ON found_reports(status, verified_public);
CREATE INDEX IF NOT EXISTS idx_case_tips_case
  ON case_tips(case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_case_tips_status
  ON case_tips(status, created_at DESC);
