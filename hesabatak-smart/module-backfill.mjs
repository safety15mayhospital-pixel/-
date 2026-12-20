// Read-only planner for a future, owner-reviewed legacy-to-module backfill.
// This module deliberately has no network, browser-storage, or D1 dependencies.
import {
  splitLegacyCompanyPayload,
  mergeLegacyCompanyPayload
} from "./module-data.mjs";

export const BACKFILL_MODULES = Object.freeze([
  "accounting", "parties", "sales", "purchases", "inventory",
  "treasury", "production", "pos", "reports"
]);

const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isRecord = value => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

function assertJsonValue(value, path = "payload", active = new WeakSet()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(path + " contains a non-finite number.");
    return;
  }
  if (typeof value !== "object") {
    throw new TypeError(path + " contains a value that JSON cannot preserve.");
  }
  if (active.has(value)) throw new TypeError(path + " contains a circular reference.");
  if (!Array.isArray(value) && !isRecord(value)) {
    throw new TypeError(path + " contains a non-plain object.");
  }
  active.add(value);
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertJsonValue(item, path + "[" + index + "]", active));
  } else {
    if (Reflect.ownKeys(value).some(key => typeof key === "symbol")) {
      throw new TypeError(path + " contains a symbol key.");
    }
    for (const key of Object.keys(value)) {
      assertJsonValue(value[key], path + "." + key, active);
    }
  }
  active.delete(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (isRecord(value)) {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonicalJson(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

function summarizeModule(modulePayload) {
  const fields = {};
  let totalRecords = 0;
  if (isRecord(modulePayload)) {
    for (const [key, value] of Object.entries(modulePayload)) {
      if (Array.isArray(value)) {
        fields[key] = value.length;
        totalRecords += value.length;
      }
    }
  }
  return { fields, totalRecords };
}

function inspectDestinationRevisions(revisions) {
  if (revisions === undefined) {
    return {
      inspected: false,
      complete: false,
      ready: false,
      missingModules: [...BACKFILL_MODULES],
      conflicts: [],
      revisions: {}
    };
  }
  if (!isRecord(revisions)) throw new TypeError("destinationRevisions must be an object.");
  const unknown = Object.keys(revisions).filter(key => !BACKFILL_MODULES.includes(key));
  if (unknown.length) throw new TypeError("Unknown destination module: " + unknown.join(", "));
  for (const [module, revision] of Object.entries(revisions)) {
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw new TypeError("Invalid destination revision for " + module + ".");
    }
  }
  const missingModules = BACKFILL_MODULES.filter(module => !owns(revisions, module));
  const conflicts = BACKFILL_MODULES
    .filter(module => owns(revisions, module) && revisions[module] !== 0)
    .map(module => ({ module, revision: revisions[module] }));
  return {
    inspected: true,
    complete: missingModules.length === 0,
    ready: missingModules.length === 0 && conflicts.length === 0,
    missingModules,
    conflicts,
    revisions: cloneJson(revisions)
  };
}

export function createModuleBackfillPlan(payload, options = {}) {
  if (!isRecord(payload)) {
    throw new TypeError("Legacy company payload must be an object.");
  }
  const payloadKeys = Object.keys(payload);
  if (payloadKeys.length !== 2 || !owns(payload, "simple") || !owns(payload, "ledger")) {
    throw new TypeError("Legacy cloud payload must contain exactly simple and ledger.");
  }
  assertJsonValue(payload);
  if (payload.simple !== null && !isRecord(payload.simple)) {
    throw new TypeError("Legacy simple ledger must be an object or null.");
  }
  if (payload.ledger !== null && !isRecord(payload.ledger)) {
    throw new TypeError("Legacy double-entry ledger must be an object or null.");
  }
  if (!isRecord(options)) throw new TypeError("Backfill options must be an object.");
  const unknownOptions = Object.keys(options).filter(key => key !== "destinationRevisions");
  if (unknownOptions.length) throw new TypeError("Unknown backfill option: " + unknownOptions.join(", "));

  const split = splitLegacyCompanyPayload(payload);
  const reconstructed = mergeLegacyCompanyPayload(split);
  const roundTripPassed = canonicalJson(reconstructed) === canonicalJson(payload);
  if (!roundTripPassed) {
    throw new Error("Legacy payload failed the lossless round-trip check; no plan was produced.");
  }

  const modulePayloads = split.modules === null
    ? null
    : Object.fromEntries(BACKFILL_MODULES.map(module => [
      module,
      cloneJson(split.modules[module])
    ]));
  const moduleSummary = Object.fromEntries(BACKFILL_MODULES.map(module => [
    module,
    summarizeModule(modulePayloads?.[module] ?? null)
  ]));
  const destination = inspectDestinationRevisions(options.destinationRevisions);

  return {
    schema: "hesabatak-module-backfill-plan/v1",
    mode: "dry-run",
    writesPerformed: false,
    applySupported: false,
    source: {
      simpleState: payload.simple === null ? "null" : "present",
      simpleKeys: payload.simple === null ? [] : Object.keys(payload.simple),
      ledgerState: payload.ledger === null ? "null" : "present",
      ledgerKeys: payload.ledger === null ? [] : Object.keys(payload.ledger)
    },
    simplePayload: cloneJson(payload.simple),
    moduleNames: [...BACKFILL_MODULES],
    modulePayloads,
    moduleSummary,
    roundTrip: {
      passed: true,
      simplePreserved: canonicalJson(reconstructed.simple) === canonicalJson(payload.simple),
      ledgerPreserved: canonicalJson(reconstructed.ledger) === canonicalJson(payload.ledger)
    },
    destination
  };
}
