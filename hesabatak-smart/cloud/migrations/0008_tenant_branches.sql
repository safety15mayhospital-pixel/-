-- Tenant-scoped branch registry.
-- A default main branch is created for every existing and future company.
-- Business transactions remain tenant-wide until branch-aware ledger filtering is implemented.
CREATE TABLE IF NOT EXISTS tenant_branches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 24 AND code = upper(code)),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 120),
  address TEXT NOT NULL DEFAULT '' CHECK (length(address) <= 240),
  phone TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  is_main INTEGER NOT NULL DEFAULT 0 CHECK (is_main IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, name),
  CHECK (is_main = 0 OR is_active = 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tenant_branches_one_active_main
  ON tenant_branches(tenant_id)
  WHERE is_main = 1 AND is_active = 1;

CREATE INDEX IF NOT EXISTS idx_tenant_branches_tenant_active
  ON tenant_branches(tenant_id, is_active, is_main, name);

INSERT INTO tenant_branches
  (id, tenant_id, code, name, address, phone, is_main, is_active, created_at, updated_at)
SELECT lower(hex(randomblob(16))), id, 'MAIN', name, '', '', 1, 1, created_at, created_at
FROM tenants
WHERE NOT EXISTS (
  SELECT 1 FROM tenant_branches b
  WHERE b.tenant_id = tenants.id AND b.is_main = 1
);

CREATE TRIGGER IF NOT EXISTS trg_tenants_create_main_branch
AFTER INSERT ON tenants
BEGIN
  INSERT INTO tenant_branches
    (id, tenant_id, code, name, address, phone, is_main, is_active, created_at, updated_at)
  VALUES
    (lower(hex(randomblob(16))), NEW.id, 'MAIN', NEW.name, '', '', 1, 1, NEW.created_at, NEW.created_at);
END;
