import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKFILL_MODULES,
  createModuleBackfillPlan
} from "./module-backfill.mjs";

function samplePayload() {
  return {
    simple: {
      entries: [{ id: "simple-1", kind: "income", amount: 1250, memo: "دفتر مبسط" }],
      parties: [{ name: "عميل قديم", futureSimpleField: { keep: true } }]
    },
    ledger: {
      accounts: [{ code: "1000", name: "الصندوق", openingMinor: 9000 }],
      entries: [{ id: "J-1", debit: 500, credit: 500, futureEntryField: "keep" }],
      parties: [{ id: "P-1", name: "عميل", classification: "customer" }],
      products: [{ sku: "A-1", name: "صنف", custom: { tax: 14 } }],
      warehouses: [{ id: "W-1", name: "المخزن الرئيسي" }],
      vouchers: [{ id: "V-1", type: "income", amountMinor: 200 }],
      documents: [
        { id: "S-1", type: "بيع", amountMinor: 1000, nested: { keep: true } },
        { id: "P-1", type: "شراء", amountMinor: 800 },
        { id: "S-2", type: "sale", amountMinor: 500 }
      ],
      returns: [
        { id: "R-1", type: "مرتجع بيع", originalRef: "S-1" },
        { id: "R-2", type: "purchase return", originalRef: "P-1" }
      ],
      recipes: [{ id: "REC-1", outputSku: "A-1" }],
      productionOrders: [{ id: "MO-1", qty: 2 }],
      posSessions: [{ id: "POS-1", openedAt: "2026-12-01" }],
      futureLedgerField: { keep: ["unknown", "field"] }
    }
  };
}

function zeroRevisions() {
  return Object.fromEntries(BACKFILL_MODULES.map(module => [module, 0]));
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

test("dry-run splits the complete legacy ledger into all nine module payloads", () => {
  const plan = createModuleBackfillPlan(samplePayload());
  assert.deepEqual(plan.moduleNames, BACKFILL_MODULES);
  assert.equal(plan.mode, "dry-run");
  assert.equal(plan.writesPerformed, false);
  assert.equal(plan.applySupported, false);
  assert.deepEqual(Object.keys(plan.modulePayloads), BACKFILL_MODULES);
  assert.equal(plan.moduleSummary.accounting.fields.accounts, 1);
  assert.equal(plan.moduleSummary.parties.fields.parties, 1);
  assert.equal(plan.moduleSummary.sales.fields.documents, 2);
  assert.equal(plan.moduleSummary.purchases.fields.documents, 1);
  assert.equal(plan.moduleSummary.inventory.fields.products, 1);
  assert.equal(plan.moduleSummary.treasury.fields.vouchers, 1);
  assert.equal(plan.moduleSummary.production.fields.recipes, 1);
  assert.equal(plan.moduleSummary.pos.fields.posSessions, 1);
  assert.equal(plan.moduleSummary.reports.totalRecords, 0);
  assert.equal(plan.roundTrip.passed, true);
});

test("simple legacy ledger remains a separate unchanged payload and is never assigned to accounting", () => {
  const payload = samplePayload();
  const plan = createModuleBackfillPlan(payload);
  assert.deepEqual(plan.simplePayload, payload.simple);
  assert.equal(plan.modulePayloads.accounting.entries.length, 1);
  assert.notEqual(plan.modulePayloads.accounting.entries[0].id, payload.simple.entries[0].id);
  assert.deepEqual(plan.modulePayloads.accounting.entries[0], payload.ledger.entries[0]);
  assert.equal(plan.source.simpleState, "present");
  assert.equal(plan.roundTrip.simplePreserved, true);
});

test("dry-run preserves sale/purchase document and return ordering after split", () => {
  const plan = createModuleBackfillPlan(samplePayload());
  assert.deepEqual(
    plan.modulePayloads.sales.documents.map(row => row.id),
    ["S-1", "S-2"]
  );
  assert.deepEqual(
    plan.modulePayloads.purchases.documents.map(row => row.id),
    ["P-1"]
  );
  assert.deepEqual(
    plan.modulePayloads.sales.returns.map(row => row.id),
    ["R-1"]
  );
  assert.deepEqual(
    plan.modulePayloads.purchases.returns.map(row => row.id),
    ["R-2"]
  );
  assert.equal(plan.roundTrip.ledgerPreserved, true);
});

test("dry-run preserves unknown ledger fields, future row fields, and nested JSON values", () => {
  const payload = samplePayload();
  const plan = createModuleBackfillPlan(payload);
  assert.deepEqual(plan.modulePayloads.accounting.__legacyMeta.extras, {
    futureLedgerField: { keep: ["unknown", "field"] }
  });
  assert.deepEqual(plan.modulePayloads.accounting.entries[0].futureEntryField, "keep");
  assert.deepEqual(plan.modulePayloads.sales.documents[0].nested, { keep: true });
  assert.deepEqual(plan.modulePayloads.inventory.products[0].custom, { tax: 14 });
});

test("planner does not mutate frozen caller input", () => {
  const payload = deepFreeze(samplePayload());
  const plan = createModuleBackfillPlan(payload);
  assert.equal(plan.roundTrip.passed, true);
  assert.notEqual(plan.simplePayload, payload.simple);
  assert.notEqual(plan.modulePayloads.accounting, payload.ledger);
});

test("null and empty ledgers retain their distinct source meaning", () => {
  const nullPlan = createModuleBackfillPlan({ simple: null, ledger: null });
  assert.equal(nullPlan.source.ledgerState, "null");
  assert.equal(nullPlan.modulePayloads, null);
  assert.equal(nullPlan.roundTrip.passed, true);

  const emptyPlan = createModuleBackfillPlan({ simple: {}, ledger: {} });
  assert.equal(emptyPlan.source.ledgerState, "present");
  assert.deepEqual(Object.keys(emptyPlan.modulePayloads), BACKFILL_MODULES);
  assert.equal(emptyPlan.roundTrip.ledgerPreserved, true);
});

test("duplicate identifiers are retained as separate rows in original document order", () => {
  const payload = {
    simple: null,
    ledger: {
      documents: [
        { id: "DUP", type: "sale", amount: 10 },
        { id: "DUP", type: "purchase", amount: 20 },
        { id: "DUP", type: "sale", amount: 30 }
      ]
    }
  };
  const plan = createModuleBackfillPlan(payload);
  const merged = [
    ...plan.modulePayloads.sales.documents,
    ...plan.modulePayloads.purchases.documents
  ];
  assert.equal(merged.filter(row => row.id === "DUP").length, 3);
  assert.equal(plan.roundTrip.passed, true);
});

test("rejects payloads the current legacy cloud API cannot accept", () => {
  assert.throws(() => createModuleBackfillPlan(null), /payload must be an object/);
  assert.throws(() => createModuleBackfillPlan({ simple: {} }), /exactly simple and ledger/);
  assert.throws(() => createModuleBackfillPlan({ simple: {}, ledger: {}, extra: 1 }), /exactly simple and ledger/);
  assert.throws(() => createModuleBackfillPlan({ simple: [], ledger: {} }), /simple ledger must be an object or null/);
  assert.throws(() => createModuleBackfillPlan({ simple: {}, ledger: [] }), /double-entry ledger must be an object or null/);
});

test("rejects malformed document and return containers instead of guessing", () => {
  assert.throws(() => createModuleBackfillPlan({
    simple: null,
    ledger: { documents: { id: "not-an-array" } }
  }), /documents must be an array/);
  assert.throws(() => createModuleBackfillPlan({
    simple: null,
    ledger: { returns: "not-an-array" }
  }), /returns must be an array/);
});

test("rejects non-JSON values and cyclic structures before planning", () => {
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => createModuleBackfillPlan({ simple: cyclic, ledger: null }), /circular reference/);
  assert.throws(() => createModuleBackfillPlan({ simple: { amount: NaN }, ledger: null }), /non-finite number/);
  assert.throws(() => createModuleBackfillPlan({ simple: { missing: undefined }, ledger: null }), /JSON cannot preserve/);
  assert.throws(() => createModuleBackfillPlan({ simple: { date: new Date() }, ledger: null }), /non-plain object/);
});

test("destination inspection is incomplete until all nine current revisions are supplied", () => {
  const plan = createModuleBackfillPlan({ simple: null, ledger: {} }, {
    destinationRevisions: { accounting: 0, inventory: 0 }
  });
  assert.equal(plan.destination.inspected, true);
  assert.equal(plan.destination.complete, false);
  assert.equal(plan.destination.ready, false);
  assert.deepEqual(plan.destination.missingModules, BACKFILL_MODULES.filter(
    module => !["accounting", "inventory"].includes(module)
  ));
});

test("an uninitialized destination snapshot reports ready but never enables writes", () => {
  const plan = createModuleBackfillPlan({ simple: null, ledger: {} }, {
    destinationRevisions: zeroRevisions()
  });
  assert.equal(plan.destination.inspected, true);
  assert.equal(plan.destination.complete, true);
  assert.equal(plan.destination.ready, true);
  assert.equal(plan.writesPerformed, false);
  assert.equal(plan.applySupported, false);
});

test("existing destination revisions are flagged as conflicts, never overwritten", () => {
  const revisions = zeroRevisions();
  revisions.inventory = 4;
  revisions.sales = 2;
  const plan = createModuleBackfillPlan({ simple: null, ledger: {} }, {
    destinationRevisions: revisions
  });
  assert.equal(plan.destination.ready, false);
  assert.deepEqual(plan.destination.conflicts, [
    { module: "sales", revision: 2 },
    { module: "inventory", revision: 4 }
  ]);
});

test("invalid or unknown destination revisions are rejected", () => {
  assert.throws(() => createModuleBackfillPlan({ simple: null, ledger: {} }, {
    destinationRevisions: { accounting: -1 }
  }), /Invalid destination revision/);
  assert.throws(() => createModuleBackfillPlan({ simple: null, ledger: {} }, {
    destinationRevisions: { payroll: 0 }
  }), /Unknown destination module/);
  assert.throws(() => createModuleBackfillPlan({ simple: null, ledger: {} }, {
    destinationRevisions: { accounting: 1.5 }
  }), /Invalid destination revision/);
});
