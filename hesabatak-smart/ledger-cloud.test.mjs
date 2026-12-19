import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitLegacyLedger } from './module-data.mjs';
import { syncLedgerMutation } from './ledger-cloud.mjs';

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
  assert.ok(html.includes('await window.HesabatakLedgerCloud.syncMutation(JSON.parse(before),committed)'));
  assert.ok(html.includes('<script type="module" src="ledger-cloud.mjs"></script>'));
  assert.ok(html.includes("save();render();document.getElementById('extraItems').innerHTML=''"));
});
