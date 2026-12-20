import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitLegacyLedger } from './module-data.mjs';
import { syncLedgerMutation, enqueueLedgerMutation } from './ledger-cloud.mjs';

function baselineLedger() {
  return {
    accounts: [],
    entries: [],
    next: 1,
    parties: [],
    products: [],
    warehouses: [],
    documents: [],
    returns: []
  };
}

function installCloud(token, payloads, revision = 5) {
  const calls = { reads: [], updates: null };
  globalThis.sessionStorage = {
    getItem(key) {
      assert.equal(key, 'hesabatak_cloud_token_v1');
      return token;
    }
  };
  globalThis.HesabatakModuleCloud = {
    async read(module) {
      calls.reads.push(module);
      return { module, revision, payload: payloads[module] || {} };
    },
    async transaction(updates) {
      calls.updates = updates;
      return {
        ok: true,
        revisions: Object.fromEntries(updates.map((item) => [item.module, item.expectedRevision + 1]))
      };
    }
  };
  return calls;
}

test('invoice mutation writes accounting, inventory and sales together after exact baseline checks', async () => {
  const before = baselineLedger();
  const after = structuredClone(before);
  after.entries.push({ id: 'JE-000001', date: '2026-12-19', lines: [] });
  after.next = 2;
  after.documents.push({ type: 'بيع', entryId: 'JE-000001', totalMinor: 12000 });
  after.products.push({ sku: 'A-1', name: 'صنف', qty: 2, costMinor: 3000 });

  const payloads = splitLegacyLedger(before);
  const calls = installCloud('session-token', payloads);
  const result = await syncLedgerMutation(before, after);

  assert.equal(result.synced, true);
  assert.deepEqual(result.modules, ['accounting', 'sales', 'inventory']);
  assert.deepEqual(calls.reads, result.modules);
  assert.deepEqual(calls.updates.map((item) => item.module), result.modules);
  assert.ok(calls.updates.every((item) => item.expectedRevision === 5));
  assert.equal(calls.updates.find((item) => item.module === 'sales').payload.documents.length, 1);
  assert.equal(calls.updates.find((item) => item.module === 'inventory').payload.products.length, 1);
});

test('a remote mismatch blocks the entire mutation before the transaction request', async () => {
  const before = baselineLedger();
  const after = structuredClone(before);
  after.products.push({ sku: 'A-1', qty: 2 });
  const payloads = splitLegacyLedger(before);
  payloads.inventory = { products: [{ sku: 'REMOTE', qty: 7 }] };
  const calls = installCloud('session-token', payloads);

  const result = await syncLedgerMutation(before, after);

  assert.deepEqual(result, { synced: false, reason: 'conflict', module: 'inventory' });
  assert.equal(calls.updates, null);
});

test('a competing device commit after module reads propagates the atomic 409 conflict', async () => {
  const before = baselineLedger();
  const after = structuredClone(before);
  after.entries.push({ id: 'JE-000001' });
  after.next = 2;
  const calls = installCloud('session-token', splitLegacyLedger(before), 12);
  const conflict = new Error('تعارض في إصدار إحدى الوحدات؛ تم إلغاء العملية كاملة ولم تُحفظ أي وحدة.');
  conflict.status = 409;
  conflict.conflict = true;
  globalThis.HesabatakModuleCloud.transaction = async (updates) => {
    calls.updates = updates;
    throw conflict;
  };

  await assert.rejects(
    syncLedgerMutation(before, after),
    (error) => error === conflict && error.status === 409 && error.conflict === true
  );
  assert.deepEqual(calls.reads, ['accounting']);
  assert.deepEqual(calls.updates.map((item) => item.module), ['accounting']);
});

test('an uninitialized module is never silently seeded by an invoice save', async () => {
  const before = baselineLedger();
  const after = structuredClone(before);
  after.entries.push({ id: 'JE-000001' });
  const calls = installCloud('session-token', splitLegacyLedger(before), 0);

  const result = await syncLedgerMutation(before, after);

  assert.deepEqual(result, { synced: false, reason: 'not-initialized', module: 'accounting' });
  assert.equal(calls.updates, null);
});

test('offline local saves skip cloud reads when there is no cloud session', async () => {
  const before = baselineLedger();
  const after = structuredClone(before);
  after.entries.push({ id: 'JE-000001' });
  const calls = installCloud(null, splitLegacyLedger(before));

  const result = await syncLedgerMutation(before, after);

  assert.deepEqual(result, { synced: false, reason: 'not-connected' });
  assert.deepEqual(calls.reads, []);
  assert.equal(calls.updates, null);
});

test('unchanged ledgers do not create empty cloud transactions', async () => {
  const before = baselineLedger();
  const calls = installCloud('session-token', splitLegacyLedger(before));

  const result = await syncLedgerMutation(before, structuredClone(before));

  assert.deepEqual(result, { synced: false, reason: 'no-change' });
  assert.deepEqual(calls.reads, []);
  assert.equal(calls.updates, null);
});

test('operations invoice UI saves locally first and loads the guarded transaction adapter', () => {
  const html = readFileSync(new URL('./operations.html', import.meta.url), 'utf8');
  assert.ok(html.includes("document.getElementById('saveDoc').onclick=async()=>{"));
  assert.ok(html.includes('await syncCloudMutation(before,committed)'));
  assert.ok(html.includes('<script type="module" src="ledger-cloud.mjs"></script>'));
  assert.ok(html.includes("save();render();document.getElementById('extraItems').innerHTML=''"));
});

test('queued cloud mutations execute in order and the later mutation sees the earlier committed snapshot', async () => {
  const before = baselineLedger();
  const middle = structuredClone(before);
  middle.entries.push({ id: 'JE-000001' });
  middle.next = 2;
  const after = structuredClone(middle);
  after.products.push({ sku: 'A-1', qty: 1 });

  let remote = splitLegacyLedger(before);
  let revision = 7;
  let transactions = 0;
  let activeTransactions = 0;
  let maxActiveTransactions = 0;
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });

  globalThis.sessionStorage = { getItem: () => 'session-token' };
  globalThis.HesabatakModuleCloud = {
    async read(module) {
      return { module, revision, payload: structuredClone(remote[module] || {}) };
    },
    async transaction(updates) {
      transactions += 1;
      activeTransactions += 1;
      maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
      if (transactions === 1) await firstGate;
      for (const update of updates) remote[update.module] = structuredClone(update.payload);
      revision += 1;
      activeTransactions -= 1;
      return { ok: true, revisions: Object.fromEntries(updates.map((x) => [x.module, x.expectedRevision + 1])) };
    }
  };

  const first = enqueueLedgerMutation(before, middle);
  const second = enqueueLedgerMutation(middle, after);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(transactions, 1, 'the second mutation must wait while the first transaction is pending');
  releaseFirst();
  const results = await Promise.all([first, second]);

  assert.equal(results[0].synced, true);
  assert.equal(results[1].synced, true);
  assert.equal(maxActiveTransactions, 1, 'transactions must never overlap in one page');
  assert.deepEqual(remote.inventory.products, [{ sku: 'A-1', qty: 1 }]);
  assert.deepEqual(remote.accounting.entries, [{ id: 'JE-000001' }]);
});

test('operations routes invoice, return, voucher, treasury and warehouse updates through the shared guarded sync', () => {
  const html = readFileSync(new URL('./operations.html', import.meta.url), 'utf8');
  for (const fragment of [
    'async function syncCloudMutation(beforeSnapshot,afterSnapshot)',
    'async function saveReturn()',
    "document.getElementById('saveVoucher').onclick=async()=>{",
    "document.getElementById('saveTreasuryTransfer').onclick=async()=>{",
    "document.getElementById('addTreasury').onclick=async()=>{",
    "document.getElementById('addWarehouse').onclick=async()=>{",
    "document.getElementById('saveTransfer').onclick=async()=>{",
    "document.getElementById('saveCount').onclick=async()=>{",
    "await syncCloudMutation(before,db)",
    "await syncCloudMutation(beforeState,db)"
  ]) assert.ok(html.includes(fragment), 'missing cloud mutation integration: ' + fragment);
  assert.ok(html.includes("document.getElementById('addParty').onclick=()=>{"), 'party creation stays on its append-only manual sync path');
});

test('manufacturing orders sync inventory and production modules together', async () => {
  const before = baselineLedger();
  before.products = [
    { sku: 'FG-1', qty: 0, costMinor: 0, warehouseQty: { 'WH-1': 0 } },
    { sku: 'RM-1', qty: 10, costMinor: 100, warehouseQty: { 'WH-1': 10 } }
  ];
  before.warehouses = [{ id: 'WH-1', name: 'الرئيسي' }];
  before.recipes = [{ finishedSku: 'FG-1', components: [{ sku: 'RM-1', qty: 2 }] }];
  before.productionOrders = [];
  before.factoryCosts = [];
  const after = structuredClone(before);
  after.products[0].qty = 2;
  after.products[0].warehouseQty['WH-1'] = 2;
  after.products[1].qty = 6;
  after.products[1].warehouseQty['WH-1'] = 6;
  after.productionOrders.push({ id: 'PRD-00001', finishedSku: 'FG-1', qty: 2, warehouseId: 'WH-1' });

  const calls = installCloud('session-token', splitLegacyLedger(before));
  const result = await syncLedgerMutation(before, after);

  assert.deepEqual(result.modules, ['inventory', 'production']);
  assert.deepEqual(calls.updates.map((item) => item.module), ['inventory', 'production']);
});

test('factory costs and their journal postings sync accounting and production atomically', async () => {
  const before = baselineLedger();
  before.factoryCosts = [];
  const after = structuredClone(before);
  after.entries.push({ id: 'JE-000001', description: 'تكلفة صناعية', lines: [] });
  after.next = 2;
  after.factoryCosts.push({ id: 'FC-00001', amountMinor: 25000, allocated: false, entryId: 'JE-000001' });

  const calls = installCloud('session-token', splitLegacyLedger(before));
  const result = await syncLedgerMutation(before, after);

  assert.deepEqual(result.modules, ['accounting', 'production']);
  assert.deepEqual(calls.updates.map((item) => item.module), ['accounting', 'production']);
});

test('POS checkout syncs accounting, sales, inventory and shift totals in one transaction', async () => {
  const before = baselineLedger();
  before.products = [{ sku: 'A-1', qty: 5, costMinor: 3000, warehouseQty: { 'WH-1': 5 } }];
  before.warehouses = [{ id: 'WH-1', name: 'الرئيسي' }];
  before.posSessions = [{ id: 'SHIFT-1', salesCount: 0, cashSalesMinor: 0, cardSalesMinor: 0 }];
  const after = structuredClone(before);
  after.entries.push({ id: 'JE-000001', description: 'مبيعات نقاط بيع', lines: [] });
  after.entries.push({ id: 'JE-000002', description: 'تكلفة مبيعات نقاط بيع', lines: [] });
  after.next = 3;
  after.products[0].qty = 4;
  after.products[0].warehouseQty['WH-1'] = 4;
  after.documents.push({
    pos: true, type: 'بيع', ref: 'POS-000001', entryId: 'JE-000001',
    items: [{ sku: 'A-1', qty: 1 }]
  });
  after.posSessions[0].salesCount = 1;
  after.posSessions[0].cashSalesMinor = 5000;

  const calls = installCloud('session-token', splitLegacyLedger(before));
  const result = await syncLedgerMutation(before, after);

  assert.deepEqual(result.modules, ['accounting', 'sales', 'inventory', 'pos']);
  assert.deepEqual(calls.updates.map((item) => item.module), result.modules);
  assert.equal(calls.updates.find((item) => item.module === 'pos').payload.posSessions[0].salesCount, 1);
  assert.equal(calls.updates.find((item) => item.module === 'sales').payload.documents[0].ref, 'POS-000001');
});

test('production and POS pages load the shared sync adapter and sync every operational write', () => {
  const production = readFileSync(new URL('./production.html', import.meta.url), 'utf8');
  const pos = readFileSync(new URL('./pos.html', import.meta.url), 'utf8');
  const common = [
    'async function syncCloudMutation(beforeSnapshot,afterSnapshot)',
    '<script type="module" src="ledger-cloud.mjs"></script>'
  ];
  for (const fragment of common) {
    assert.ok(production.includes(fragment), 'production page missing shared adapter integration: ' + fragment);
    assert.ok(pos.includes(fragment), 'POS page missing shared adapter integration: ' + fragment);
  }
  for (const fragment of [
    "document.getElementById('saveRecipe').onclick=async()=>{",
    "document.getElementById('saveProduction').onclick=async()=>{",
    "document.getElementById('saveFactoryCost').onclick=async()=>{",
    "document.getElementById('allocateFactoryCost').onclick=async()=>{",
    'await syncCloudMutation(beforeState,db)'
  ]) assert.ok(production.includes(fragment), 'production page missing: ' + fragment);
  for (const fragment of [
    'async function checkout(){',
    'async function openShift(){',
    'async function closeShift(){',
    'await syncCloudMutation(beforeState,db)'
  ]) assert.ok(pos.includes(fragment), 'POS page missing: ' + fragment);
});

test('manual journal postings sync only the accounting module', async () => {
  const before = baselineLedger();
  const after = structuredClone(before);
  after.entries.push({
    id: 'JE-000001',
    date: '2026-12-20',
    description: 'قيد يدوي',
    lines: [
      { accountCode: '1110', debitMinor: 12500, creditMinor: 0 },
      { accountCode: '4110', debitMinor: 0, creditMinor: 12500 }
    ],
    status: 'posted'
  });
  after.next = 2;

  const calls = installCloud('session-token', splitLegacyLedger(before));
  const result = await syncLedgerMutation(before, after);

  assert.deepEqual(result.modules, ['accounting']);
  assert.deepEqual(calls.updates.map((item) => item.module), ['accounting']);
  assert.equal(calls.updates[0].payload.entries[0].id, 'JE-000001');
  assert.equal(calls.updates[0].payload.next, 2);
});

test('chart account creation syncs only the accounting module', async () => {
  const before = baselineLedger();
  const after = structuredClone(before);
  after.accounts.push({ code: '1150', name: 'عهد الموظفين', type: 'asset', active: true });

  const calls = installCloud('session-token', splitLegacyLedger(before));
  const result = await syncLedgerMutation(before, after);

  assert.deepEqual(result.modules, ['accounting']);
  assert.equal(calls.updates.length, 1);
  assert.equal(calls.updates[0].payload.accounts.at(-1).code, '1150');
});

test('accounting page loads the guarded adapter and routes journal and account writes through it', () => {
  const html = readFileSync(new URL('./accounting.html', import.meta.url), 'utf8');
  assert.ok(html.includes('async function syncCloudMutation(beforeSnapshot,afterSnapshot)'));
  assert.ok(html.includes("document.getElementById('post').onclick=async()=>{"));
  assert.ok(html.includes("document.getElementById('addaccount').onclick=async()=>{"));
  assert.ok(html.includes('await syncCloudMutation(beforeState,db)'));
  assert.ok(html.includes('<script type="module" src="ledger-cloud.mjs"></script>'));
  assert.ok(html.includes("const KEY='hesabatak_double_entry_v1'"));
});
