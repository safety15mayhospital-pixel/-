import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BACKFILL_MODULES } from "./module-backfill.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const cli = resolve(root, "module-backfill-cli.mjs");

function run(args, t) {
  const directory = mkdtempSync(join(tmpdir(), "hesabatak-backfill-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [cli, ...args(directory)], {
    encoding: "utf8",
    maxBuffer: 2_000_000
  });
  return { ...result, directory };
}

function backupFile(directory, payload) {
  const path = join(directory, "company-backup.json");
  writeFileSync(path, JSON.stringify(payload));
  return path;
}

function zeroRevisions() {
  return Object.fromEntries(BACKFILL_MODULES.map(module => [module, 0]));
}

test("CLI reports dry-run counts without printing customer or transaction data", t => {
  const result = run(directory => {
    const backup = backupFile(directory, {
      simple: { entries: [{ description: "PRIVATE_SIMPLE_DESCRIPTION" }] },
      ledger: {
        documents: [{ id: "PRIVATE_INVOICE_ID", type: "sale", customerName: "PRIVATE_CUSTOMER" }]
      }
    });
    return [backup];
  }, t);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.mode, "dry-run");
  assert.equal(report.writesPerformed, false);
  assert.equal(report.applySupported, false);
  assert.equal(report.roundTrip.passed, true);
  assert.equal(report.modules.sales.fields.documents, 1);
  for (const secret of ["PRIVATE_SIMPLE_DESCRIPTION", "PRIVATE_INVOICE_ID", "PRIVATE_CUSTOMER"]) {
    assert.equal(result.stdout.includes(secret), false, "CLI must not print raw business records");
  }
});

test("CLI accepts a cloud API response envelope and a complete zero-revision snapshot", t => {
  const result = run(directory => {
    const backup = backupFile(directory, {
      revision: 12,
      payload: { simple: null, ledger: { accounts: [{ code: "1000" }] } },
      updatedAt: "2026-12-20T00:00:00.000Z"
    });
    const revisions = join(directory, "revisions.json");
    writeFileSync(revisions, JSON.stringify({ revisions: zeroRevisions() }));
    return [backup, "--destination-revisions", revisions];
  }, t);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.destination.inspected, true);
  assert.equal(report.destination.complete, true);
  assert.equal(report.destination.ready, true);
  assert.deepEqual(report.source.ledgerFields, ["accounts"]);
});

test("CLI returns a conflict exit code when any destination module already has data", t => {
  const result = run(directory => {
    const backup = backupFile(directory, { simple: null, ledger: {} });
    const revisions = zeroRevisions();
    revisions.inventory = 3;
    const file = join(directory, "revisions.json");
    writeFileSync(file, JSON.stringify(revisions));
    return [backup, "--destination-revisions", file];
  }, t);
  assert.equal(result.status, 2);
  const report = JSON.parse(result.stdout);
  assert.equal(report.destination.ready, false);
  assert.deepEqual(report.destination.conflicts, [{ module: "inventory", revision: 3 }]);
});

test("CLI leaves the selected backup file byte-for-byte unchanged", t => {
  const result = run(directory => {
    const path = backupFile(directory, { simple: { entries: [] }, ledger: { documents: [] } });
    writeFileSync(join(directory, "original.txt"), readFileSync(path));
    return [path, join(directory, "original.txt")];
  }, t);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    readFileSync(join(result.directory, "company-backup.json")),
    readFileSync(join(result.directory, "original.txt"))
  );
});

test("CLI rejects missing arguments and malformed input without producing a plan", t => {
  const missing = run(() => [], t);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing legacy backup file/);

  const invalid = run(directory => {
    const path = join(directory, "invalid.json");
    writeFileSync(path, "{not-json");
    return [path];
  }, t);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /not valid JSON/);
  assert.equal(invalid.stdout, "");
});

test("CLI enforces a bounded backup-file size before parsing", t => {
  const result = run(directory => {
    const path = join(directory, "too-large.json");
    writeFileSync(path, JSON.stringify({ simple: { note: "x".repeat(4_600_000) }, ledger: {} }));
    return [path];
  }, t);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /4.5 MB safety limit/);
});

test("CLI rejects unsupported flags instead of silently ignoring them", t => {
  const result = run(directory => {
    const backup = backupFile(directory, { simple: null, ledger: {} });
    return [backup, "--apply"];
  }, t);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid command arguments/);
});
