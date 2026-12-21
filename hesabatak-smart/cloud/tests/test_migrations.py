"""SQLite regression tests for the Cloudflare D1 schema and atomic writes.

These tests apply the repository migration SQL to an in-memory database only.
They never connect to Cloudflare or read/write production data.
"""
from pathlib import Path
import sqlite3
import unittest

CLOUD_DIR = Path(__file__).resolve().parents[1]
MIGRATIONS_DIR = CLOUD_DIR / "migrations"
MIGRATION_FILES = (
    "0001_initial.sql",
    "0002_data_versions.sql",
    "0003_user_status.sql",
    "0004_module_isolation.sql",
    "0005_atomic_module_transactions.sql",
    "0006_module_data_versions.sql",
    "0007_auth_rate_limits.sql",
    "0008_tenant_branches.sql",
    "0009_user_branch_assignments.sql",
    "0010_registered_devices.sql",
)

UPSERT_MODULE_SQL = """
INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at)
SELECT ?, ?, 1, ?, ?
WHERE (?=0 OR EXISTS(
  SELECT 1 FROM tenant_module_data WHERE tenant_id=? AND module_key=?
))
AND EXISTS(
  SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role=?
)
AND (?='owner' OR EXISTS(
  SELECT 1 FROM tenant_module_permissions
  WHERE tenant_id=? AND user_id=? AND module_key=? AND can_write=1
))
ON CONFLICT(tenant_id,module_key) DO UPDATE
SET payload=excluded.payload,
    revision=tenant_module_data.revision+1,
    updated_at=excluded.updated_at
WHERE tenant_module_data.revision=?
"""

MODULE_READ_SQL = """
WITH access AS (
  SELECT 1 FROM users u
  WHERE u.id=? AND u.tenant_id=? AND u.is_active=1
    AND (u.role='owner' OR EXISTS(
      SELECT 1 FROM tenant_module_permissions p
      WHERE p.tenant_id=u.tenant_id AND p.user_id=u.id
        AND p.module_key=? AND p.can_read=1
    ))
)
SELECT d.revision,d.payload,d.updated_at,
       CASE WHEN EXISTS(SELECT 1 FROM access) THEN 1 ELSE 0 END AS authorized
FROM (SELECT 1) AS request_guard
LEFT JOIN tenant_module_data d
  ON d.tenant_id=? AND d.module_key=? AND EXISTS(SELECT 1 FROM access)
"""


class D1MigrationTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.row_factory = sqlite3.Row

        # Apply the original migrations, then seed an existing company before
        # the new schema is installed. This models an already-used D1 database.
        self.apply_migration("0001_initial.sql")
        self.apply_migration("0002_data_versions.sql")
        self.db.executemany(
            "INSERT INTO tenants(id,name,created_at) VALUES(?,?,?)",
            [
                ("tenant-a", "شركة اختبار أ", "2026-12-01"),
                ("tenant-b", "شركة اختبار ب", "2026-12-01"),
            ],
        )
        self.db.executemany(
            """INSERT INTO users(id,tenant_id,email,password_salt,password_hash,role,created_at)
               VALUES(?,?,?,?,?,?,?)""",
            [
                ("owner-a", "tenant-a", "owner-a@example.test", "salt", "hash", "owner", "2026-12-01"),
                ("staff-a", "tenant-a", "staff-a@example.test", "salt", "hash", "accountant", "2026-12-01"),
                ("owner-b", "tenant-b", "owner-b@example.test", "salt", "hash", "owner", "2026-12-01"),
            ],
        )
        self.db.execute(
            "INSERT INTO app_data(tenant_id,revision,payload,updated_at) VALUES(?,?,?,?)",
            ("tenant-a", 7, '{"simple":{"kept":true},"ledger":{"kept":true}}', "2026-12-10"),
        )
        self.db.execute(
            """INSERT INTO app_data_versions(tenant_id,revision,payload,updated_at,archived_at)
               VALUES(?,?,?,?,?)""",
            ("tenant-a", 6, '{"previous":"snapshot"}', "2026-12-09", "2026-12-10"),
        )
        self.db.commit()

        for filename in MIGRATION_FILES[2:]:
            self.apply_migration(filename)

    def tearDown(self):
        self.db.close()

    def apply_migration(self, filename):
        sql = (MIGRATIONS_DIR / filename).read_text(encoding="utf-8")
        self.db.executescript(sql)

    def module_row(self, tenant_id, module_key):
        return self.db.execute(
            "SELECT revision,payload FROM tenant_module_data WHERE tenant_id=? AND module_key=?",
            (tenant_id, module_key),
        ).fetchone()

    def permission_row(self, tenant_id, user_id, module_key):
        return self.db.execute(
            """SELECT can_read,can_write FROM tenant_module_permissions
               WHERE tenant_id=? AND user_id=? AND module_key=?""",
            (tenant_id, user_id, module_key),
        ).fetchone()

    def module_read_row(self, tenant_id, user_id, module_key):
        """Run the same access-gated single-statement read used by the Worker."""
        return self.db.execute(
            MODULE_READ_SQL,
            (user_id, tenant_id, module_key, tenant_id, module_key),
        ).fetchone()

    def write_batch(self, tenant_id, user_id, role, updates):
        """Run the same compare-and-swap + guard statement sequence as Worker."""
        with self.db:
            for update in updates:
                module = update["module"]
                expected = update["expected_revision"]
                payload = update["payload"]
                now = "2026-12-20T00:00:00.000Z"
                self.db.execute(
                    UPSERT_MODULE_SQL,
                    (
                        tenant_id, module, payload, now,
                        expected, tenant_id, module,
                        user_id, tenant_id, role,
                        role, tenant_id, user_id, module, expected,
                    ),
                )
                self.db.execute(
                    "INSERT INTO tenant_module_write_guard(id,success) VALUES(1,changes())"
                )
                self.db.execute("DELETE FROM tenant_module_write_guard WHERE id=1")

    def test_existing_company_payload_and_versions_survive_all_new_migrations(self):
        data = self.db.execute(
            "SELECT revision,payload FROM app_data WHERE tenant_id='tenant-a'"
        ).fetchone()
        version = self.db.execute(
            """SELECT revision,payload FROM app_data_versions
               WHERE tenant_id='tenant-a' AND revision=6"""
        ).fetchone()

        self.assertEqual(data["revision"], 7)
        self.assertEqual(data["payload"], '{"simple":{"kept":true},"ledger":{"kept":true}}')
        self.assertEqual(version["revision"], 6)
        self.assertEqual(version["payload"], '{"previous":"snapshot"}')
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM tenant_module_data").fetchone()[0],
            0,
            "schema migration must not silently backfill or overwrite company payloads",
        )
        active = self.db.execute(
            "SELECT is_active FROM users WHERE id='staff-a'"
        ).fetchone()[0]
        self.assertEqual(active, 1)

    def test_module_allowlist_revision_bounds_and_tenant_composite_key(self):
        for tenant_id in ("tenant-a", "tenant-b"):
            self.db.execute(
                """INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at)
                   VALUES(?,?,?,?,?)""",
                (tenant_id, "inventory", 0, "{}", "now"),
            )
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM tenant_module_data WHERE module_key='inventory'"
            ).fetchone()[0],
            2,
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at)
                   VALUES(?,?,?,?,?)""",
                ("tenant-a", "inventory", 0, "{}", "now"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at)
                   VALUES(?,?,?,?,?)""",
                ("tenant-a", "payroll", 0, "{}", "now"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at)
                   VALUES(?,?,?,?,?)""",
                ("tenant-a", "sales", -1, "{}", "now"),
            )

    def test_permission_checks_reject_invalid_flags_cross_tenant_users_and_report_writes(self):
        self.db.execute(
            """INSERT INTO tenant_module_permissions
               (tenant_id,user_id,module_key,can_read,can_write,updated_at)
               VALUES(?,?,?,?,?,?)""",
            ("tenant-a", "staff-a", "inventory", 1, 1, "now"),
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_module_permissions
                   (tenant_id,user_id,module_key,can_read,can_write,updated_at)
                   VALUES(?,?,?,?,?,?)""",
                ("tenant-a", "staff-a", "sales", 0, 1, "now"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_module_permissions
                   (tenant_id,user_id,module_key,can_read,can_write,updated_at)
                   VALUES(?,?,?,?,?,?)""",
                ("tenant-a", "staff-a", "sales", 2, 0, "now"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_module_permissions
                   (tenant_id,user_id,module_key,can_read,can_write,updated_at)
                   VALUES(?,?,?,?,?,?)""",
                ("tenant-a", "staff-a", "reports", 1, 1, "now"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_module_permissions
                   (tenant_id,user_id,module_key,can_read,can_write,updated_at)
                   VALUES(?,?,?,?,?,?)""",
                ("tenant-b", "staff-a", "sales", 1, 0, "now"),
            )
        self.db.execute(
            """INSERT INTO tenant_module_permissions
               (tenant_id,user_id,module_key,can_read,can_write,updated_at)
               VALUES(?,?,?,?,?,?)""",
            ("tenant-a", "staff-a", "reports", 1, 0, "now"),
        )
        reports = self.permission_row("tenant-a", "staff-a", "reports")
        self.assertEqual((reports["can_read"], reports["can_write"]), (1, 0))

    def test_module_read_rechecks_current_user_and_permission_in_the_data_query(self):
        self.db.execute(
            """INSERT INTO tenant_module_data
               (tenant_id,module_key,revision,payload,updated_at)
               VALUES(?,?,?,?,?)""",
            ("tenant-a", "inventory", 3, '{"stock":17}', "now"),
        )
        self.db.execute(
            """INSERT INTO tenant_module_permissions
               (tenant_id,user_id,module_key,can_read,can_write,updated_at)
               VALUES(?,?,?,?,?,?)""",
            ("tenant-a", "staff-a", "inventory", 1, 0, "now"),
        )

        allowed = self.module_read_row("tenant-a", "staff-a", "inventory")
        self.assertEqual(allowed["authorized"], 1)
        self.assertEqual(allowed["payload"], '{"stock":17}')

        # Revoke permission after the request's initial check. The SQL that
        # fetches the data must reject access rather than return the payload.
        self.db.execute(
            "DELETE FROM tenant_module_permissions WHERE tenant_id=? AND user_id=? AND module_key=?",
            ("tenant-a", "staff-a", "inventory"),
        )
        revoked = self.module_read_row("tenant-a", "staff-a", "inventory")
        self.assertEqual(revoked["authorized"], 0)
        self.assertIsNone(revoked["revision"])

        # A saved permission must not keep working after account deactivation.
        self.db.execute(
            """INSERT INTO tenant_module_permissions
               (tenant_id,user_id,module_key,can_read,can_write,updated_at)
               VALUES(?,?,?,?,?,?)""",
            ("tenant-a", "staff-a", "inventory", 1, 0, "now"),
        )
        self.db.execute("UPDATE users SET is_active=0 WHERE id='staff-a'")
        inactive = self.module_read_row("tenant-a", "staff-a", "inventory")
        self.assertEqual(inactive["authorized"], 0)

        # Owners can read company modules without an individual permission row.
        self.db.execute(
            "UPDATE users SET is_active=1,role='owner' WHERE id='staff-a'"
        )
        self.db.execute(
            "DELETE FROM tenant_module_permissions WHERE tenant_id='tenant-a' AND user_id='staff-a'"
        )
        owner = self.module_read_row("tenant-a", "staff-a", "inventory")
        self.assertEqual(owner["authorized"], 1)
        self.assertEqual(owner["payload"], '{"stock":17}')

    def test_tenant_deletion_cascades_module_payloads_and_permissions(self):
        self.db.execute(
            """INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at)
               VALUES(?,?,?,?,?)""",
            ("tenant-a", "inventory", 1, '{"items":[]}', "now"),
        )
        self.db.execute(
            """INSERT INTO tenant_module_permissions
               (tenant_id,user_id,module_key,can_read,can_write,updated_at)
               VALUES(?,?,?,?,?,?)""",
            ("tenant-a", "staff-a", "inventory", 1, 1, "now"),
        )
        self.db.execute("DELETE FROM tenants WHERE id='tenant-a'")
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM tenant_module_data WHERE tenant_id='tenant-a'"
            ).fetchone()[0],
            0,
        )
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM tenant_module_permissions WHERE tenant_id='tenant-a'"
            ).fetchone()[0],
            0,
        )
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM users WHERE tenant_id='tenant-a'"
            ).fetchone()[0],
            0,
        )

    def test_atomic_batch_rolls_back_earlier_module_when_later_revision_is_stale(self):
        self.write_batch(
            "tenant-a",
            "owner-a",
            "owner",
            [
                {"module": "sales", "expected_revision": 0, "payload": '{"version":"sales-v1"}'},
                {"module": "inventory", "expected_revision": 0, "payload": '{"version":"inventory-v1"}'},
            ],
        )
        self.assertEqual(self.module_row("tenant-a", "sales")["revision"], 1)
        self.assertEqual(self.module_row("tenant-a", "inventory")["revision"], 1)
        with self.assertRaises(sqlite3.IntegrityError):
            self.write_batch(
                "tenant-a",
                "owner-a",
                "owner",
                [
                    {"module": "inventory", "expected_revision": 1, "payload": '{"version":"inventory-v2"}'},
                    {"module": "sales", "expected_revision": 0, "payload": '{"version":"sales-stale"}'},
                ],
            )
        self.assertEqual(
            tuple(self.module_row("tenant-a", "inventory")),
            (1, '{"version":"inventory-v1"}'),
            "the first module update must roll back when the later module conflicts",
        )
        self.assertEqual(
            tuple(self.module_row("tenant-a", "sales")),
            (1, '{"version":"sales-v1"}'),
        )
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM tenant_module_write_guard").fetchone()[0],
            0,
            "the transient check row must not survive the transaction",
        )
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM tenant_module_data_versions WHERE tenant_id='tenant-a'"
            ).fetchone()[0],
            0,
            "a failed atomic batch must roll back the history trigger insert too",
        )

    def test_inactive_employee_cannot_create_module_data_even_with_a_saved_permission(self):
        self.db.execute(
            "UPDATE users SET is_active=0 WHERE id='staff-a'"
        )
        self.db.execute(
            """INSERT INTO tenant_module_permissions
               (tenant_id,user_id,module_key,can_read,can_write,updated_at)
               VALUES(?,?,?,?,?,?)""",
            ("tenant-a", "staff-a", "inventory", 1, 1, "now"),
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.write_batch(
                "tenant-a",
                "staff-a",
                "accountant",
                [{"module": "inventory", "expected_revision": 0, "payload": '{"qty":3}'}],
            )
        self.assertIsNone(self.module_row("tenant-a", "inventory"))
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM tenant_module_write_guard").fetchone()[0],
            0,
        )



    def test_permission_primary_key_index_covers_lookup_without_duplicate_secondary_index(self):
        indexes = self.db.execute(
            "PRAGMA index_list('tenant_module_permissions')"
        ).fetchall()
        names = {row["name"] for row in indexes}
        self.assertNotIn(
            "idx_tenant_module_permissions_user",
            names,
            "the explicit index duplicates the tenant/user/module primary-key index",
        )
        primary_key_indexes = [row for row in indexes if row["origin"] == "pk"]
        self.assertEqual(len(primary_key_indexes), 1)
        primary_key_columns = [
            row["name"]
            for row in self.db.execute(
                'PRAGMA index_info("' + primary_key_indexes[0]["name"] + '")'
            ).fetchall()
        ]
        self.assertEqual(
            primary_key_columns,
            ["tenant_id", "user_id", "module_key"],
            "the primary key itself must cover tenant-scoped permission lookups",
        )


    def test_module_history_trigger_archives_previous_payloads_and_keeps_only_twenty(self):
        self.db.execute(
            """INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at)
               VALUES(?,?,?,?,?)""",
            ("tenant-a", "inventory", 1, '{"value":1}', "time-1"),
        )
        for revision in range(2, 26):
            self.db.execute(
                """UPDATE tenant_module_data
                   SET revision=?,payload=?,updated_at=?
                   WHERE tenant_id=? AND module_key=? AND revision=?""",
                (revision, '{"value":%d}' % revision, "time-%d" % revision,
                 "tenant-a", "inventory", revision - 1),
            )
        versions = self.db.execute(
            """SELECT revision,payload,updated_at,archived_at
               FROM tenant_module_data_versions
               WHERE tenant_id=? AND module_key=? ORDER BY revision""",
            ("tenant-a", "inventory"),
        ).fetchall()
        self.assertEqual(len(versions), 20)
        self.assertEqual([row["revision"] for row in versions], list(range(5, 25)))
        self.assertEqual(versions[0]["payload"], '{"value":5}')
        self.assertEqual(versions[-1]["payload"], '{"value":24}')
        self.assertTrue(all(row["archived_at"] for row in versions))
        current = self.module_row("tenant-a", "inventory")
        self.assertEqual(current["revision"], 25)
        self.assertEqual(current["payload"], '{"value":25}')


    def test_restore_style_update_archives_live_revision_before_replacing_payload(self):
        self.db.execute(
            """INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at)
               VALUES(?,?,?,?,?)""",
            ("tenant-a", "sales", 3, '{"value":"live-v3"}', "time-v3"),
        )
        self.db.executemany(
            """INSERT INTO tenant_module_data_versions
               (tenant_id,module_key,revision,payload,updated_at,archived_at)
               VALUES(?,?,?,?,?,?)""",
            [
                ("tenant-a", "sales", 1, '{"value":"old-v1"}', "time-v1", "archived-v1"),
                ("tenant-a", "sales", 2, '{"value":"old-v2"}', "time-v2", "archived-v2"),
            ],
        )
        with self.db:
            self.db.execute(
                """UPDATE tenant_module_data
                   SET payload=(
                         SELECT payload FROM tenant_module_data_versions
                          WHERE tenant_id=? AND module_key=? AND revision=?
                       ),
                       revision=revision+1,
                       updated_at=?
                   WHERE tenant_id=? AND module_key=? AND revision=?
                     AND EXISTS(
                       SELECT 1 FROM tenant_module_data_versions
                        WHERE tenant_id=? AND module_key=? AND revision=?
                     )""",
                ("tenant-a", "sales", 1, "restore-time",
                 "tenant-a", "sales", 3,
                 "tenant-a", "sales", 1),
            )
        current = self.module_row("tenant-a", "sales")
        self.assertEqual(tuple(current), (4, '{"value":"old-v1"}'))
        archived_live = self.db.execute(
            """SELECT payload,updated_at FROM tenant_module_data_versions
               WHERE tenant_id=? AND module_key=? AND revision=3""",
            ("tenant-a", "sales"),
        ).fetchone()
        self.assertEqual(tuple(archived_live), ('{"value":"live-v3"}', "time-v3"))
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM tenant_module_data_versions WHERE tenant_id='tenant-a' AND module_key='sales'"
            ).fetchone()[0],
            3,
        )


    def test_module_history_cascades_when_parent_module_row_is_deleted(self):
        self.db.execute(
            """INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at)
               VALUES(?,?,?,?,?)""",
            ("tenant-a", "inventory", 1, '{"qty":1}', "time-1"),
        )
        self.db.execute(
            """UPDATE tenant_module_data
               SET revision=2,payload=?,updated_at=?
               WHERE tenant_id=? AND module_key=? AND revision=1""",
            ('{"qty":2}', "time-2", "tenant-a", "inventory"),
        )
        before = self.db.execute(
            """SELECT COUNT(*) FROM tenant_module_data_versions
               WHERE tenant_id=? AND module_key=?""",
            ("tenant-a", "inventory"),
        ).fetchone()[0]
        self.assertEqual(before, 1)
        with self.db:
            self.db.execute(
                "DELETE FROM tenant_module_data WHERE tenant_id=? AND module_key=?",
                ("tenant-a", "inventory"),
            )
        after = self.db.execute(
            """SELECT COUNT(*) FROM tenant_module_data_versions
               WHERE tenant_id=? AND module_key=?""",
            ("tenant-a", "inventory"),
        ).fetchone()[0]
        self.assertEqual(after, 0, "module history must not outlive its parent module row")

    def test_auth_rate_limit_table_stores_hmac_buckets_and_resets_windows_atomically(self):
        upsert = """INSERT INTO auth_rate_limits(bucket_key,window_started_at,attempts)
                    VALUES(?,?,1)
                    ON CONFLICT(bucket_key) DO UPDATE SET
                      attempts=CASE WHEN auth_rate_limits.window_started_at<=? THEN 1
                                    ELSE auth_rate_limits.attempts+1 END,
                      window_started_at=CASE WHEN auth_rate_limits.window_started_at<=? THEN ?
                                              ELSE auth_rate_limits.window_started_at END
                    RETURNING attempts,window_started_at"""
        key = "a" * 43
        now = 1_000_000

        first = self.db.execute(upsert, (key, now, now - 900_000, now - 900_000, now)).fetchone()
        second = self.db.execute(upsert, (key, now + 100, now - 899_900, now - 899_900, now + 100)).fetchone()
        self.assertEqual((first["attempts"], first["window_started_at"]), (1, now))
        self.assertEqual((second["attempts"], second["window_started_at"]), (2, now))

        reset_at = now + 900_000
        reset = self.db.execute(
            upsert,
            (key, reset_at, reset_at - 900_000, reset_at - 900_000, reset_at),
        ).fetchone()
        self.assertEqual((reset["attempts"], reset["window_started_at"]), (1, reset_at))

        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO auth_rate_limits(bucket_key,window_started_at,attempts) VALUES(?,?,?)",
                ("raw-email@example.test", now, 1),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO auth_rate_limits(bucket_key,window_started_at,attempts) VALUES(?,?,?)",
                ("b" * 43, -1, 1),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO auth_rate_limits(bucket_key,window_started_at,attempts) VALUES(?,?,?)",
                ("b" * 43, now, 0),
            )

        self.db.execute(
            "DELETE FROM auth_rate_limits WHERE window_started_at < ?",
            (reset_at - 86_400_000,),
        )
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM auth_rate_limits").fetchone()[0], 1)


    def test_default_main_branch_is_seeded_for_existing_and_new_tenants(self):
        for tenant_id, expected_name in (
            ("tenant-a", "شركة اختبار أ"),
            ("tenant-b", "شركة اختبار ب"),
        ):
            rows = self.db.execute(
                """SELECT code,name,is_main,is_active
                   FROM tenant_branches WHERE tenant_id=?""",
                (tenant_id,),
            ).fetchall()
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["code"], "MAIN")
            self.assertEqual(rows[0]["name"], expected_name)
            self.assertEqual(rows[0]["is_main"], 1)
            self.assertEqual(rows[0]["is_active"], 1)

        self.db.execute(
            "INSERT INTO tenants(id,name,created_at) VALUES(?,?,?)",
            ("tenant-c", "شركة اختبار ج", "2026-12-20"),
        )
        created = self.db.execute(
            """SELECT code,name,is_main,is_active
               FROM tenant_branches WHERE tenant_id=?""",
            ("tenant-c",),
        ).fetchone()
        self.assertEqual(
            tuple(created),
            ("MAIN", "شركة اختبار ج", 1, 1),
            "new companies must receive a main branch through the tenant insert trigger",
        )

    def test_branch_codes_and_names_are_unique_per_tenant_not_globally(self):
        self.db.executemany(
            """INSERT INTO tenant_branches
               (id,tenant_id,code,name,is_main,is_active,created_at,updated_at)
               VALUES(?,?,?,?,0,1,?,?)""",
            [
                ("branch-a-north", "tenant-a", "NORTH", "فرع الشمال", "2026-12-20", "2026-12-20"),
                ("branch-b-north", "tenant-b", "NORTH", "فرع الشمال", "2026-12-20", "2026-12-20"),
            ],
        )
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM tenant_branches WHERE code='NORTH'"
            ).fetchone()[0],
            2,
            "different companies may reuse their own branch code and name",
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_branches
                   (id,tenant_id,code,name,is_main,is_active,created_at,updated_at)
                   VALUES(?,?,?,?,0,1,?,?)""",
                ("branch-a-north-duplicate", "tenant-a", "NORTH", "فرع جديد", "now", "now"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_branches
                   (id,tenant_id,code,name,is_main,is_active,created_at,updated_at)
                   VALUES(?,?,?,?,0,1,?,?)""",
                ("branch-a-name-duplicate", "tenant-a", "SOUTH", "فرع الشمال", "now", "now"),
            )

    def test_branch_main_and_status_constraints_prevent_multiple_or_inactive_main_branches(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_branches
                   (id,tenant_id,code,name,is_main,is_active,created_at,updated_at)
                   VALUES(?,?,?,?,1,1,?,?)""",
                ("second-main", "tenant-a", "SECOND", "فرع رئيسي ثانٍ", "now", "now"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "UPDATE tenant_branches SET is_active=0 WHERE tenant_id=? AND is_main=1",
                ("tenant-a",),
            )

    def test_existing_and_new_users_receive_a_main_branch_assignment(self):
        for user_id in ("owner-a", "staff-a"):
            row = self.db.execute(
                """SELECT b.code FROM tenant_user_branches a
                   JOIN tenant_branches b ON b.id=a.branch_id AND b.tenant_id=a.tenant_id
                   WHERE a.tenant_id=? AND a.user_id=?""",
                ("tenant-a", user_id),
            ).fetchone()
            self.assertEqual(row["code"], "MAIN")

        self.db.execute(
            """INSERT INTO users(id,tenant_id,email,password_salt,password_hash,role,created_at,is_active)
               VALUES(?,?,?,?,?,?,?,1)""",
            ("staff-a-new", "tenant-a", "new-staff-a@example.test", "salt", "hash", "accountant", "2026-12-20"),
        )
        created = self.db.execute(
            """SELECT b.code FROM tenant_user_branches a
               JOIN tenant_branches b ON b.id=a.branch_id AND b.tenant_id=a.tenant_id
               WHERE a.tenant_id=? AND a.user_id=?""",
            ("tenant-a", "staff-a-new"),
        ).fetchone()
        self.assertEqual(created["code"], "MAIN")

    def test_employee_branch_assignments_are_unique_and_tenant_scoped(self):
        self.db.execute(
            """INSERT INTO tenant_branches
               (id,tenant_id,code,name,is_main,is_active,created_at,updated_at)
               VALUES(?,?,?,?,0,1,?,?)""",
            ("branch-a-east", "tenant-a", "EAST", "فرع الشرق", "2026-12-20", "2026-12-20"),
        )
        self.db.execute(
            """INSERT INTO tenant_user_branches(tenant_id,user_id,branch_id,created_at)
               VALUES(?,?,?,?)""",
            ("tenant-a", "staff-a", "branch-a-east", "2026-12-20"),
        )
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM tenant_user_branches WHERE tenant_id=? AND user_id=?",
                ("tenant-a", "staff-a"),
            ).fetchone()[0],
            2,
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_user_branches(tenant_id,user_id,branch_id,created_at)
                   VALUES(?,?,?,?)""",
                ("tenant-a", "staff-a", "branch-a-east", "2026-12-20"),
            )

    def test_branch_assignment_trigger_rejects_cross_tenant_user_or_branch(self):
        branch_b = self.db.execute(
            "SELECT id FROM tenant_branches WHERE tenant_id=? AND is_main=1",
            ("tenant-b",),
        ).fetchone()["id"]
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_user_branches(tenant_id,user_id,branch_id,created_at)
                   VALUES(?,?,?,?)""",
                ("tenant-a", "staff-a", branch_b, "2026-12-20"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_user_branches(tenant_id,user_id,branch_id,created_at)
                   VALUES(?,?,?,?)""",
                ("tenant-b", "staff-a", branch_b, "2026-12-20"),
            )

    def test_branch_reads_are_scoped_by_both_branch_id_and_tenant_id(self):
        branch = self.db.execute(
            "SELECT id FROM tenant_branches WHERE tenant_id=? AND is_main=1",
            ("tenant-a",),
        ).fetchone()
        self.assertIsNotNone(branch)
        self.assertIsNone(
            self.db.execute(
                "SELECT id FROM tenant_branches WHERE id=? AND tenant_id=?",
                (branch["id"], "tenant-b"),
            ).fetchone(),
            "a company must not resolve another tenant's branch id",
        )

    def test_auth_rate_limit_table_stores_hmac_buckets_and_resets_windows_atomically(self):
        upsert = """INSERT INTO auth_rate_limits(bucket_key,window_started_at,attempts)
                    VALUES(?,?,1)
                    ON CONFLICT(bucket_key) DO UPDATE SET
                      attempts=CASE WHEN auth_rate_limits.window_started_at<=? THEN 1
                                    ELSE auth_rate_limits.attempts+1 END,
                      window_started_at=CASE WHEN auth_rate_limits.window_started_at<=? THEN ?
                                              ELSE auth_rate_limits.window_started_at END
                    RETURNING attempts,window_started_at"""
        key = "a" * 43
        now = 1_000_000

        first = self.db.execute(upsert, (key, now, now - 900_000, now - 900_000, now)).fetchone()
        second = self.db.execute(upsert, (key, now + 100, now - 899_900, now - 899_900, now + 100)).fetchone()
        self.assertEqual((first["attempts"], first["window_started_at"]), (1, now))
        self.assertEqual((second["attempts"], second["window_started_at"]), (2, now))

        reset_at = now + 900_000
        reset = self.db.execute(
            upsert,
            (key, reset_at, reset_at - 900_000, reset_at - 900_000, reset_at),
        ).fetchone()
        self.assertEqual((reset["attempts"], reset["window_started_at"]), (1, reset_at))

        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO auth_rate_limits(bucket_key,window_started_at,attempts) VALUES(?,?,?)",
                ("raw-email@example.test", now, 1),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO auth_rate_limits(bucket_key,window_started_at,attempts) VALUES(?,?,?)",
                ("b" * 43, -1, 1),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO auth_rate_limits(bucket_key,window_started_at,attempts) VALUES(?,?,?)",
                ("b" * 43, now, 0),
            )

        self.db.execute(
            "DELETE FROM auth_rate_limits WHERE window_started_at < ?",
            (reset_at - 86_400_000,),
        )
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM auth_rate_limits").fetchone()[0], 1)

    def test_registered_devices_are_company_scoped_and_owner_approval_status_is_enforced(self):
        created = "2026-12-21T10:00:00.000Z"
        self.db.execute(
            """INSERT INTO tenant_devices
               (id,tenant_id,user_id,name,platform,user_agent,status,first_seen_at,last_seen_at,updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?)""",
            ("11111111-1111-4111-8111-111111111111", "tenant-a", "owner-a",
             "كمبيوتر المالك", "Windows", "test-agent", "active", created, created, created),
        )
        self.db.execute(
            """INSERT INTO tenant_devices
               (id,tenant_id,user_id,name,platform,user_agent,status,first_seen_at,last_seen_at,updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?)""",
            ("22222222-2222-4222-8222-222222222222", "tenant-a", "staff-a",
             "جهاز الموظف", "Android", "test-agent", "pending", created, created, created),
        )
        self.db.execute(
            """INSERT INTO tenant_devices
               (id,tenant_id,user_id,name,platform,user_agent,status,first_seen_at,last_seen_at,updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?)""",
            ("33333333-3333-4333-8333-333333333333", "tenant-b", "owner-b",
             "جهاز شركة أخرى", "Linux", "test-agent", "active", created, created, created),
        )
        rows = self.db.execute(
            "SELECT id,status FROM tenant_devices WHERE tenant_id=? ORDER BY id",
            ("tenant-a",),
        ).fetchall()
        self.assertEqual([(row["id"], row["status"]) for row in rows], [
            ("11111111-1111-4111-8111-111111111111", "active"),
            ("22222222-2222-4222-8222-222222222222", "pending"),
        ])
        self.db.execute(
            "UPDATE tenant_devices SET status='active' WHERE id=? AND tenant_id=?",
            ("22222222-2222-4222-8222-222222222222", "tenant-a"),
        )
        self.assertEqual(
            self.db.execute(
                "SELECT status FROM tenant_devices WHERE id=? AND tenant_id=?",
                ("22222222-2222-4222-8222-222222222222", "tenant-a"),
            ).fetchone()["status"],
            "active",
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO tenant_devices
                   (id,tenant_id,user_id,name,status,first_seen_at,last_seen_at,updated_at)
                   VALUES(?,?,?,?,?,?,?,?)""",
                ("44444444-4444-4444-8444-444444444444", "tenant-a", "owner-b",
                 "محاولة عابرة للشركات", "active", created, created, created),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "UPDATE tenant_devices SET status='unknown' WHERE tenant_id='tenant-a'"
            )

    def test_registered_devices_are_removed_when_company_or_user_is_deleted(self):
        created = "2026-12-21T10:00:00.000Z"
        self.db.execute(
            """INSERT INTO tenant_devices
               (id,tenant_id,user_id,name,status,first_seen_at,last_seen_at,updated_at)
               VALUES(?,?,?,?,?,?,?,?)""",
            ("55555555-5555-4555-8555-555555555555", "tenant-a", "staff-a",
             "جهاز موظف", "active", created, created, created),
        )
        self.db.execute("DELETE FROM users WHERE id='staff-a'")
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM tenant_devices WHERE id=?",
                            ("55555555-5555-4555-8555-555555555555",)).fetchone()[0],
            0,
        )


if __name__ == "__main__":
    unittest.main()
