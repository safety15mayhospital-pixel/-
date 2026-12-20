-- Bounded per-module history, separate from the legacy whole-company snapshots.
-- The trigger archives the previous revision in the same write statement/transaction.
CREATE TABLE IF NOT EXISTS tenant_module_data_versions (
  tenant_id TEXT NOT NULL,
  module_key TEXT NOT NULL CHECK (module_key IN ('accounting','parties','sales','purchases','inventory','treasury','production','pos','reports')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, module_key, revision),
  FOREIGN KEY (tenant_id, module_key)
    REFERENCES tenant_module_data(tenant_id, module_key) ON DELETE CASCADE
);

CREATE TRIGGER IF NOT EXISTS tenant_module_data_archive_after_update
AFTER UPDATE ON tenant_module_data
WHEN OLD.revision <> NEW.revision
BEGIN
  INSERT OR IGNORE INTO tenant_module_data_versions
    (tenant_id,module_key,revision,payload,updated_at,archived_at)
  VALUES
    (OLD.tenant_id,OLD.module_key,OLD.revision,OLD.payload,OLD.updated_at,
     strftime('%Y-%m-%dT%H:%M:%fZ','now'));

  DELETE FROM tenant_module_data_versions
   WHERE tenant_id=OLD.tenant_id
     AND module_key=OLD.module_key
     AND revision NOT IN (
       SELECT revision FROM tenant_module_data_versions
        WHERE tenant_id=OLD.tenant_id AND module_key=OLD.module_key
        ORDER BY revision DESC LIMIT 20
     );
END;
