from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
WORKER = (ROOT / "cloud" / "src" / "worker.js").read_text(encoding="utf-8")
CLOUD_CLIENT = (ROOT / "module-cloud.js").read_text(encoding="utf-8")
INIT_UI = (ROOT / "module-initialize.mjs").read_text(encoding="utf-8")
DEPLOY = (ROOT.parent / ".github" / "workflows" / "deploy-hesabatak-worker.yml").read_text(encoding="utf-8")


class SafeLegacyBackfillTests(unittest.TestCase):
    def test_backfill_is_owner_only_and_reads_the_server_snapshot(self):
        start = WORKER.index('path==="/api/modules/backfill"')
        end = WORKER.index('path==="/api/modules/initialize"', start)
        route = WORKER[start:end]
        self.assertIn("canManageCompanyData(session)", route)
        self.assertIn("FROM app_data WHERE tenant_id=?", route)
        self.assertIn("splitLegacyLedger(legacy.ledger)", route)
        self.assertIn("legacySnapshotPreserved:true", route)
        self.assertNotIn("UPDATE app_data", route)
        self.assertNotIn("DELETE FROM app_data", route)

    def test_backfill_refuses_existing_modules_and_uses_atomic_guard(self):
        start = WORKER.index('path==="/api/modules/backfill"')
        end = WORKER.index('path==="/api/modules/initialize"', start)
        route = WORKER[start:end]
        self.assertIn("FROM tenant_module_data WHERE tenant_id=?", route)
        self.assertIn("tenant_module_write_guard", route)
        self.assertIn("await env.DB.batch(statements)", route)
        self.assertIn("conflict:true", route)
        self.assertIn("NOT EXISTS(SELECT 1 FROM tenant_module_data WHERE tenant_id=?)", route)

    def test_ui_uses_cloud_backfill_not_local_device_upload(self):
        self.assertIn("cloud.backfillLegacy()", INIT_UI)
        self.assertNotIn("cloud.initialize(", INIT_UI)
        self.assertNotIn("localStorage", INIT_UI)
        self.assertIn("backfillLegacy", CLOUD_CLIENT)
        self.assertIn("backfillLegacy,write", CLOUD_CLIENT)

    def test_production_workflow_encrypts_backup_before_migrations(self):
        export_at = DEPLOY.index("wrangler d1 export")
        encrypt_at = DEPLOY.index("gpg --batch")
        upload_at = DEPLOY.index("actions/upload-artifact")
        migrate_at = DEPLOY.index("wrangler d1 migrations apply")
        deploy_at = DEPLOY.index("wrangler deploy")
        self.assertLess(export_at, encrypt_at)
        self.assertLess(encrypt_at, upload_at)
        self.assertLess(upload_at, migrate_at)
        self.assertLess(migrate_at, deploy_at)
        self.assertIn("D1_BACKUP_PASSPHRASE", DEPLOY)
        self.assertIn("CLOUDFLARE_API_TOKEN", DEPLOY)


if __name__ == "__main__":
    unittest.main()
