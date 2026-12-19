-- A transient check row makes every compare-and-swap in a D1 batch fail atomically
-- when any module revision is stale. The row is inserted and deleted inside the same batch.
CREATE TABLE IF NOT EXISTS tenant_module_write_guard (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  success INTEGER NOT NULL CHECK (success = 1)
);
