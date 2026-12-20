import test from 'node:test';
import assert from 'node:assert/strict';
import './local-ledger-guard.js';

class MemoryStorage {
  constructor(initial = {}) { this.values = new Map(Object.entries(initial)); }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

const { create } = globalThis.HesabatakLocalLedgerGuard;
const KEY = 'hesabatak_double_entry_v1';
const encode = value => JSON.stringify(value);

test('writes only while the persisted snapshot still matches the loaded baseline', () => {
  const initial = { revision: 1, entries: ['A'] };
  const storage = new MemoryStorage({ [KEY]: encode(initial) });
  const guard = create(storage, KEY);
  const next = { revision: 2, entries: ['A', 'B'] };
  assert.equal(guard.save(next).saved, true);
  assert.deepEqual(JSON.parse(storage.getItem(KEY)), next);
});

test('rejects a stale tab write and returns the latest stored ledger', () => {
  const initial = { revision: 1, entries: ['A'] };
  const latest = { revision: 2, entries: ['A', 'B'] };
  const storage = new MemoryStorage({ [KEY]: encode(initial) });
  const guard = create(storage, KEY);
  storage.setItem(KEY, encode(latest));
  const result = guard.save({ revision: 3, entries: ['A', 'C'] });
  assert.equal(result.saved, false);
  assert.equal(result.conflict, true);
  assert.deepEqual(result.latest, latest);
  assert.equal(storage.getItem(KEY), encode(latest));
});

test('rollback after a detected conflict never restores the stale snapshot', () => {
  const initial = { revision: 1, entries: ['A'] };
  const latest = { revision: 2, entries: ['A', 'B'] };
  const storage = new MemoryStorage({ [KEY]: encode(initial) });
  const guard = create(storage, KEY);
  storage.setItem(KEY, encode(latest));
  guard.save({ revision: 3, entries: ['A', 'C'] });
  const result = guard.rollback(initial);
  assert.equal(result.restored, false);
  assert.equal(result.conflict, true);
  assert.deepEqual(result.latest, latest);
  assert.equal(storage.getItem(KEY), encode(latest));
});

test('ordinary validation rollback restores the original persisted snapshot', () => {
  const initial = { revision: 1, entries: ['A'] };
  const storage = new MemoryStorage({ [KEY]: encode(initial) });
  const guard = create(storage, KEY);
  const result = guard.rollback(initial);
  assert.equal(result.restored, true);
  assert.deepEqual(result.latest, initial);
  assert.deepEqual(JSON.parse(storage.getItem(KEY)), initial);
});

test('storage events adopt the current value, not an out-of-order event payload', () => {
  const initial = { revision: 1, entries: ['A'] };
  const eventValue = { revision: 2, entries: ['A', 'B'] };
  const actuallyCurrent = { revision: 3, entries: ['A', 'B', 'C'] };
  const storage = new MemoryStorage({ [KEY]: encode(initial) });
  const guard = create(storage, KEY);
  storage.setItem(KEY, encode(actuallyCurrent));
  const result = guard.external(encode(eventValue), value => Array.isArray(value.entries));
  assert.equal(result.accepted, true);
  assert.deepEqual(result.value, actuallyCurrent);
  assert.equal(guard.getBaseline(), encode(actuallyCurrent));
});

test('invalid external data does not advance the trusted write baseline', () => {
  const initial = { revision: 1, entries: ['A'] };
  const invalid = { revision: 2, entries: 'not-an-array' };
  const storage = new MemoryStorage({ [KEY]: encode(initial) });
  const guard = create(storage, KEY);
  storage.setItem(KEY, encode(invalid));
  const result = guard.external(encode(invalid), value => Array.isArray(value.entries));
  assert.equal(result.accepted, false);
  assert.equal(guard.getBaseline(), encode(initial));
  assert.equal(guard.save({ revision: 3, entries: ['A', 'B'] }).saved, false);
});

test('malformed external JSON is treated as a conflict rather than trusted data', () => {
  const initial = { revision: 1, entries: ['A'] };
  const storage = new MemoryStorage({ [KEY]: encode(initial) });
  const guard = create(storage, KEY);
  storage.setItem(KEY, '{broken');
  const result = guard.external('{broken', value => Array.isArray(value?.entries));
  assert.equal(result.accepted, false);
  assert.equal(guard.save({ revision: 2, entries: ['A', 'B'] }).saved, false);
});

test('an explicitly confirmed backup restore resets the baseline for later saves', () => {
  const initial = { revision: 1, entries: ['A'] };
  const backup = { revision: 5, entries: ['Recovered'] };
  const storage = new MemoryStorage({ [KEY]: encode(initial) });
  const guard = create(storage, KEY);
  guard.forceRestore(backup);
  const result = guard.save({ revision: 6, entries: ['Recovered', 'New'] });
  assert.equal(result.saved, true);
  assert.deepEqual(JSON.parse(storage.getItem(KEY)), { revision: 6, entries: ['Recovered', 'New'] });
});

test('all shared-ledger pages route writes, rollbacks, and storage events through the guard', async () => {
  const { readFile } = await import('node:fs/promises');
  const pages = ['operations.html', 'pos.html', 'accounting.html', 'production.html'];
  for (const page of pages) {
    const source = await readFile(new URL('./' + page, import.meta.url), 'utf8');
    assert.match(source, /HesabatakLocalLedgerGuard\.create\(localStorage,KEY\)/, page);
    assert.match(source, /ledgerGuard\.save\(db\)/, page);
    assert.match(source, /ledgerGuard\.rollback\(snapshot\)/, page);
    assert.match(source, /ledgerGuard\.external\(event\.newValue,/, page);
    assert.match(source, /src="local-ledger-guard\.js"/, page);
    assert.doesNotMatch(source, /localStorage\.setItem\(KEY,before(?:State)?\)/, page);
  }
});
