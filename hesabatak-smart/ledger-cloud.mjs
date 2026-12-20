import { splitLegacyLedger } from './module-data.mjs';

const MODULE_ORDER = Object.freeze([
  'accounting', 'parties', 'sales', 'purchases', 'inventory',
  'treasury', 'production', 'pos', 'reports'
]);
const TOKEN_KEY = 'hesabatak_cloud_token_v1';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const result = {};
    for (const key of Object.keys(value).sort()) result[key] = canonical(value[key]);
    return result;
  }
  return value;
}

function samePayload(left, right) {
  return JSON.stringify(canonical(left ?? {})) === JSON.stringify(canonical(right ?? {}));
}

/**
 * Mirror one already-saved local ledger mutation to Cloudflare.
 * A module is written only when its remote payload exactly matches the
 * pre-mutation local snapshot and has an initialized revision. All changed
 * modules are committed through one server-side D1 batch.
 */
export async function syncLedgerMutation(beforeLedger, afterLedger) {
  let token;
  try { token = globalThis.sessionStorage?.getItem?.(TOKEN_KEY); }
  catch { return { synced: false, reason: 'session-unavailable' }; }
  if (!token) return { synced: false, reason: 'not-connected' };

  const cloud = globalThis.HesabatakModuleCloud;
  if (!cloud || typeof cloud.read !== 'function' || typeof cloud.transaction !== 'function') {
    throw new Error('عميل الوحدات السحابي غير متاح في هذه الصفحة.');
  }

  const binding=typeof cloud.tenantStatus==='function'?cloud.tenantStatus():null;
  if(binding?.mismatch)return {synced:false,reason:'tenant-mismatch'};
  const before = splitLegacyLedger(beforeLedger) || {};
  const after = splitLegacyLedger(afterLedger) || {};
  const changedModules = MODULE_ORDER.filter((module) =>
    !samePayload(before[module], after[module])
  );
  if (!changedModules.length) return { synced: false, reason: 'no-change' };

  const snapshots = await Promise.all(changedModules.map((module) => cloud.read(module)));
  for (let index = 0; index < changedModules.length; index += 1) {
    const module = changedModules[index];
    const snapshot = snapshots[index];
    if (!Number.isSafeInteger(snapshot?.revision) || snapshot.revision < 1) {
      return { synced: false, reason: 'not-initialized', module };
    }
    if (!samePayload(snapshot.payload, before[module])) {
      return { synced: false, reason: 'conflict', module };
    }
  }

  if(binding?.unbound&&typeof cloud.markLocalTenant==='function')cloud.markLocalTenant();
  const updates = changedModules.map((module, index) => ({
    module,
    expectedRevision: snapshots[index].revision,
    payload: after[module] || {}
  }));
  const result = await cloud.transaction(updates);
  return {
    synced: true,
    modules: changedModules,
    revisions: result?.revisions || {}
  };
}

let mutationQueue = Promise.resolve();

/**
 * Serialize module writes from one browser page. The second mutation reads
 * the remote state only after the first mutation has either committed or failed.
 */
export function enqueueLedgerMutation(beforeLedger, afterLedger) {
  const before = JSON.parse(JSON.stringify(beforeLedger));
  const after = JSON.parse(JSON.stringify(afterLedger));
  const task = mutationQueue.then(
    () => syncLedgerMutation(before, after),
    () => syncLedgerMutation(before, after)
  );
  mutationQueue = task.then(() => undefined, () => undefined);
  return task;
}

globalThis.HesabatakLedgerCloud = Object.freeze({
  syncMutation: syncLedgerMutation,
  enqueueMutation: enqueueLedgerMutation
});
