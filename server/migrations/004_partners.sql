CREATE TABLE IF NOT EXISTS partners (
  id TEXT PRIMARY KEY,
  partner_code TEXT NOT NULL COLLATE NOCASE UNIQUE,
  partner_name TEXT NOT NULL,
  contact_person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS partners_name_idx ON partners(partner_name COLLATE NOCASE);
