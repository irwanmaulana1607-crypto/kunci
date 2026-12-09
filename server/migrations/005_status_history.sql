CREATE INDEX IF NOT EXISTS order_status_history_order_idx
  ON order_status_history(order_id, id);

CREATE INDEX IF NOT EXISTS order_status_history_changed_by_idx
  ON order_status_history(changed_by);
