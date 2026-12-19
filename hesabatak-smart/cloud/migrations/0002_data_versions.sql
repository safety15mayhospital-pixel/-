CREATE TABLE IF NOT EXISTS app_data_versions (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_app_data_versions_recent
ON app_data_versions(tenant_id, revision DESC);