(function (root) {
  'use strict';
  function create(storage, key) {
    let baseline = storage.getItem(key);
    let pendingConflict = false;
    const parse = value => {
      if (value === null) return null;
      try { return JSON.parse(value); } catch { return undefined; }
    };
    const serialize = value => {
      const result = typeof value === 'string' ? value : JSON.stringify(value);
      if (typeof result !== 'string') throw new TypeError('تعذر تحويل دفتر الحسابات إلى نص صالح.');
      return result;
    };
    function save(value) {
      const current = storage.getItem(key);
      if (current !== baseline) {
        baseline = current;
        pendingConflict = true;
        return { saved: false, conflict: true, latest: parse(current), serialized: current };
      }
      const next = serialize(value);
      storage.setItem(key, next);
      baseline = next;
      pendingConflict = false;
      return { saved: true, conflict: false, latest: parse(next), serialized: next };
    }
    function external(eventValue, validate) {
      const current = storage.getItem(key);
      const serialized = current === null ? eventValue : current;
      const latest = parse(serialized);
      if (typeof validate === 'function' && !validate(latest)) {
        return { accepted: false, value: null, serialized };
      }
      baseline = serialized;
      pendingConflict = false;
      return { accepted: true, value: latest, serialized };
    }
    function rollback(previousValue) {
      const current = storage.getItem(key);
      if (pendingConflict || current !== baseline) {
        baseline = current;
        pendingConflict = false;
        return { restored: false, conflict: true, latest: parse(current), serialized: current };
      }
      const previous = serialize(previousValue);
      storage.setItem(key, previous);
      baseline = previous;
      pendingConflict = false;
      return { restored: true, conflict: false, latest: parse(previous), serialized: previous };
    }
    function forceRestore(value) {
      const next = serialize(value);
      storage.setItem(key, next);
      baseline = next;
      pendingConflict = false;
      return { restored: true, latest: parse(next), serialized: next };
    }
    return Object.freeze({ save, external, rollback, forceRestore, getBaseline: () => baseline });
  }
  root.HesabatakLocalLedgerGuard = Object.freeze({ create });
})(globalThis);
