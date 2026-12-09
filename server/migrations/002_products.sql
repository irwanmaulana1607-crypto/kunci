CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '/assets/keripik-bulat.webp',
  tone TEXT NOT NULL DEFAULT '#F6D9B0',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS products_active_order_idx
  ON products(active, sort_order, created_at);

PRAGMA user_version = 2;
