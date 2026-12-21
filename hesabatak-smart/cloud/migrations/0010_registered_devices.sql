-- Devices are registered per company and user. New devices wait for owner approval.
CREATE TABLE IF NOT EXISTS tenant_devices (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  platform TEXT NOT NULL DEFAULT '' CHECK (length(platform) <= 80),
  user_agent TEXT NOT NULL DEFAULT '' CHECK (length(user_agent) <= 512),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'blocked')),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tenant_devices_company_status_seen
  ON tenant_devices(tenant_id, status, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_tenant_devices_user
  ON tenant_devices(tenant_id, user_id, last_seen_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_tenant_devices_same_tenant_insert
BEFORE INSERT ON tenant_devices
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM users
    WHERE id = NEW.user_id AND tenant_id = NEW.tenant_id
  ) THEN RAISE(ABORT, 'device user must belong to tenant') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_tenant_devices_same_tenant_update
BEFORE UPDATE OF tenant_id, user_id ON tenant_devices
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM users
    WHERE id = NEW.user_id AND tenant_id = NEW.tenant_id
  ) THEN RAISE(ABORT, 'device user must belong to tenant') END;
END;
