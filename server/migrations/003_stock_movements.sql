CREATE INDEX IF NOT EXISTS stock_movements_variant_created_idx
  ON stock_movements(variant_id, created_at DESC);

PRAGMA user_version = 3;
