-- Assign cloud employees to one or more branches within their own company.
-- Existing users and newly-created users receive the main branch by default.
CREATE TABLE IF NOT EXISTS tenant_user_branches (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES tenant_branches(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_user_branches_user
  ON tenant_user_branches(tenant_id, user_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_tenant_user_branches_branch
  ON tenant_user_branches(tenant_id, branch_id, user_id);

CREATE TRIGGER IF NOT EXISTS trg_tenant_user_branches_same_tenant
BEFORE INSERT ON tenant_user_branches
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM users
    WHERE id = NEW.user_id AND tenant_id = NEW.tenant_id
  ) THEN RAISE(ABORT, 'branch assignment user must belong to tenant') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM tenant_branches
    WHERE id = NEW.branch_id AND tenant_id = NEW.tenant_id
  ) THEN RAISE(ABORT, 'branch assignment branch must belong to tenant') END;
END;

INSERT OR IGNORE INTO tenant_user_branches(tenant_id,user_id,branch_id,created_at)
SELECT u.tenant_id,u.id,b.id,u.created_at
FROM users u
JOIN tenant_branches b ON b.tenant_id=u.tenant_id AND b.is_main=1;

CREATE TRIGGER IF NOT EXISTS trg_users_assign_main_branch
AFTER INSERT ON users
BEGIN
  INSERT OR IGNORE INTO tenant_user_branches(tenant_id,user_id,branch_id,created_at)
  SELECT NEW.tenant_id,NEW.id,b.id,NEW.created_at
  FROM tenant_branches b
  WHERE b.tenant_id=NEW.tenant_id AND b.is_main=1;
END;
