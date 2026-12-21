import test from "node:test";
import assert from "node:assert/strict";
import {
  filesToRemove,
  isSafeBackupFilename,
  makeBackupFilename,
  validateSqlBackup
} from "./backup.mjs";

test("backup filename uses a Windows-safe timestamp and SQL extension", () => {
  const filename = makeBackupFilename(new Date("2026-12-21T12:34:56.789Z"));
  assert.equal(filename, "backup-2026-12-21T12-34-56-789Z.sql");
  assert.equal(isSafeBackupFilename(filename), true);
});

test("backup validation requires a SQL table schema", () => {
  assert.equal(validateSqlBackup("-- exported\nCREATE TABLE customers (id INTEGER);"), true);
  assert.equal(validateSqlBackup("export failed"), false);
  assert.equal(validateSqlBackup(""), false);
});

test("backup filenames reject path traversal and unexpected extensions", () => {
  assert.equal(isSafeBackupFilename("../backup-2026-12-21T12-34-56-789Z.sql"), false);
  assert.equal(isSafeBackupFilename("backup-2026-12-21T12-34-56-789Z.txt"), false);
  assert.equal(isSafeBackupFilename("random.sql"), false);
});

test("backup rotation keeps the newest requested number of snapshots", () => {
  const files = [
    "backup-2026-12-18T00-00-00-000Z.sql",
    "backup-2026-12-20T00-00-00-000Z.sql",
    "backup-2026-12-19T00-00-00-000Z.sql",
    "safety-before-restore-2026-12-21T00-00-00-000Z.sql"
  ];
  assert.deepEqual(
    filesToRemove(files, 2, "backup-"),
    ["backup-2026-12-18T00-00-00-000Z.sql"]
  );
});
