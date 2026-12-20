-- Separate tenant module payloads from the legacy all-company app_data snapshot.
-- No legacy data is copied here; a reviewed, non-destructive backfill is a separate step.
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_id_tenant_unique ON users(id, tenant_id);
CREATE TABLE IF NOT EXISTS tenant_module_data (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL CHECK (module_key IN ('accounting','parties','sales','purchases','inventory','treasury','production','pos','reports')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, module_key)
);
CREATE TABLE IF NOT EXISTS tenant_module_permissions (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  module_key TEXT NOT NULL CHECK (module_key IN ('accounting','parties','sales','purchases','inventory','treasury','production','pos','reports')),
  can_read INTEGER NOT NULL DEFAULT 0 CHECK (can_read IN (0, 1)),
  can_write INTEGER NOT NULL DEFAULT 0 CHECK (can_write IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id, module_key),
  CHECK (can_write <= can_read),
  CHECK (module_key != 'reports' OR can_write = 0),
  FOREIGN KEY (user_id, tenant_id) REFERENCES users(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_tenant_module_permissions_user ON tenant_module_permissions(tenant_id, user_id, module_key);
