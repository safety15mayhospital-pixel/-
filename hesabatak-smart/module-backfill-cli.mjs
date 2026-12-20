// Command-line wrapper for the read-only module backfill planner.
// It prints structural counts only and never writes to the input file or any database.
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createModuleBackfillPlan } from "./module-backfill.mjs";

const MAX_FILE_BYTES = 4_500_000;
const USAGE = [
  "Usage:",
  "  npm run backfill:dry-run -- <legacy-backup.json> [--destination-revisions revisions.json]",
  "",
  "The backup may be a {simple, ledger} payload or a cloud response containing {payload: {simple, ledger}}.",
  "The command prints counts and conflict status only. It never writes to Worker, D1, or the input file."
].join("\n");

function readJsonFile(filePath, label) {
  const absolutePath = resolve(filePath);
  const stat = statSync(absolutePath);
  if (!stat.isFile()) throw new Error(label + " must be a regular file.");
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(label + " exceeds the 4.5 MB safety limit.");
  }
  try {
    return JSON.parse(readFileSync(absolutePath, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(label + " is not valid JSON.");
    throw error;
  }
}

function isRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function runBackfillCli(args) {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write(USAGE + "\n");
    return 0;
  }
  if (args.length < 1) throw new Error("Missing legacy backup file.\n" + USAGE);

  const backupPath = args[0];
  let revisionsPath;
  for (let index = 1; index < args.length; index++) {
    if (args[index] !== "--destination-revisions" || revisionsPath || !args[index + 1]) {
      throw new Error("Invalid command arguments.\n" + USAGE);
    }
    revisionsPath = args[++index];
  }

  const backup = readJsonFile(backupPath, "Legacy backup");
  const payload = isRecord(backup) && Object.prototype.hasOwnProperty.call(backup, "payload")
    ? backup.payload
    : backup;
  const destinationRevisions = revisionsPath
    ? readJsonFile(revisionsPath, "Destination revisions")
    : undefined;
  const revisions = isRecord(destinationRevisions) && isRecord(destinationRevisions.revisions)
    ? destinationRevisions.revisions
    : destinationRevisions;

  const plan = createModuleBackfillPlan(
    payload,
    revisions === undefined ? {} : { destinationRevisions: revisions }
  );
  const report = {
    mode: plan.mode,
    writesPerformed: plan.writesPerformed,
    applySupported: plan.applySupported,
    source: {
      simpleState: plan.source.simpleState,
      ledgerState: plan.source.ledgerState,
      ledgerFields: plan.source.ledgerKeys
    },
    modules: plan.moduleSummary,
    roundTrip: plan.roundTrip,
    destination: plan.destination,
    message: "Dry-run completed. No local or cloud data was changed."
  };
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  return plan.destination.conflicts.length ? 2 : 0;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && fileURLToPath(import.meta.url) === invokedPath) {
  try {
    process.exitCode = runBackfillCli(process.argv.slice(2));
  } catch (error) {
    process.stderr.write("Backfill dry-run failed: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  }
}
