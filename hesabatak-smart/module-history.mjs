import { splitLegacyLedger, mergeLegacyLedger } from './module-data.mjs';

const MODULES = Object.freeze([
  ['accounting', 'المحاسبة'], ['parties', 'العملاء والموردون'],
  ['sales', 'المبيعات'], ['purchases', 'المشتريات'],
  ['inventory', 'المخازن'], ['treasury', 'الخزينة'],
  ['production', 'التصنيع'], ['pos', 'نقاط البيع']
]);
const LEDGER_KEY = 'hesabatak_double_entry_v1';
const SIMPLE_KEY = 'hesabatak_smart_v1';
const WRITABLE = MODULES.map(([key]) => key);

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
function element(doc, tag, text, className) {
  const node = doc.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const doc = globalThis.document;
if (doc?.body && !doc.getElementById('hsmModuleHistoryPanel')) {
  const panel = element(doc, 'section', undefined, 'panel');
  panel.id = 'hsmModuleHistoryPanel';
  panel.style.cssText = 'margin:14px auto;max-width:1100px;padding:15px;border:1px solid #dce5ed;border-radius:12px;background:#fff';
  const heading = element(doc, 'h3', 'النسخ السابقة للوحدات السحابية');
  const intro = element(doc, 'p', 'يعرض آخر 20 إصدارًا محفوظًا لكل وحدة. الاستعادة لمالك الشركة فقط، وتحدّث الدفتر المحلي بعد التحقق من تطابق الوحدات الأخرى.');
  intro.className = 'muted';
  const controls = element(doc, 'div', undefined, 'row');
  controls.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap';
  const select = element(doc, 'select');
  select.id = 'hsmModuleHistorySelect';
  select.setAttribute('aria-label', 'الوحدة السحابية');
  for (const [key, label] of MODULES) {
    const option = element(doc, 'option', label);
    option.value = key;
    select.appendChild(option);
  }
  const loadButton = element(doc, 'button', 'عرض الإصدارات');
  loadButton.type = 'button';
  loadButton.className = 'primary';
  const status = element(doc, 'span', 'اختر الوحدة ثم اعرض إصداراتها.');
  status.id = 'hsmModuleHistoryStatus';
  status.setAttribute('role', 'status');
  controls.append(select, loadButton, status);
  const wrap = element(doc, 'div');
  wrap.style.cssText = 'overflow:auto;margin-top:10px';
  const table = element(doc, 'table');
  table.style.cssText = 'width:100%;border-collapse:collapse';
  const head = element(doc, 'thead');
  const header = element(doc, 'tr');
  for (const label of ['الإصدار', 'آخر تعديل على البيانات', 'تاريخ الأرشفة', 'إجراء']) {
    const cell = element(doc, 'th', label);
    cell.style.cssText = 'padding:9px;text-align:right;border-bottom:1px solid #e6edf3';
    header.appendChild(cell);
  }
  head.appendChild(header);
  const rows = element(doc, 'tbody');
  rows.id = 'hsmModuleHistoryRows';
  table.append(head, rows);
  wrap.appendChild(table);
  panel.append(heading, intro, controls, wrap);
  doc.body.insertBefore(panel, doc.body.firstChild);

  const setStatus = message => { status.textContent = message; };
  const dateLabel = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value || '—') : date.toLocaleString('ar-EG');
  };

  async function loadVersions() {
    const cloud = globalThis.HesabatakModuleCloud;
    if (!cloud || typeof cloud.listVersions !== 'function') {
      setStatus('مكوّن سجل الإصدارات غير متاح. حدّث الصفحة.');
      return;
    }
    loadButton.disabled = true;
    rows.replaceChildren();
    setStatus('جارٍ تحميل سجل الإصدارات...');
    try {
      const result = await cloud.listVersions(select.value);
      if (!result.versions.length) {
        setStatus('لا توجد نسخ سابقة لهذه الوحدة. ستظهر النسخة السابقة بعد أول تعديل سحابي ناجح.');
        return;
      }
      for (const version of result.versions) {
        const row = element(doc, 'tr');
        const revision = element(doc, 'td', String(version.revision));
        const updated = element(doc, 'td', dateLabel(version.updatedAt));
        const archived = element(doc, 'td', dateLabel(version.archivedAt));
        const action = element(doc, 'td');
        for (const cell of [revision, updated, archived, action]) {
          cell.style.cssText = 'padding:9px;border-bottom:1px solid #edf1f5';
          row.appendChild(cell);
        }
        const restoreButton = element(doc, 'button', 'استعادة هذا الإصدار');
        restoreButton.type = 'button';
        restoreButton.addEventListener('click', () => restoreVersion(version.revision, restoreButton));
        action.appendChild(restoreButton);
        rows.appendChild(row);
      }
      setStatus('تم تحميل ' + result.versions.length + ' إصدارًا محفوظًا.');
    } catch (error) {
      setStatus(error?.status === 403 ? 'عرض سجل هذه الوحدة غير مسموح لحسابك.' : (error?.message || 'تعذر تحميل سجل الإصدارات.'));
    } finally {
      loadButton.disabled = false;
    }
  }

  async function restoreVersion(targetRevision, button) {
    const cloud = globalThis.HesabatakModuleCloud;
    const guard = globalThis.HesabatakCloudReloadGuard;
    if (!cloud || typeof cloud.read !== 'function' || typeof cloud.restore !== 'function') {
      setStatus('مكوّن الاستعادة غير متاح. حدّث الصفحة.');
      return;
    }
    if (!guard || typeof guard.hasInteracted !== 'function' || guard.hasInteracted()) {
      setStatus('استخدم صفحة جديدة قبل الاستعادة؛ توجد تفاعلات أو مدخلات عمل في الصفحة الحالية.');
      return;
    }
    const module = select.value;
    const label = MODULES.find(([key]) => key === module)?.[1] || module;
    const confirmed = typeof globalThis.confirm === 'function' &&
      globalThis.confirm('سيتم استعادة «' + label + '» من الإصدار ' + targetRevision +
        '. سيُحفظ ملف أمان محلي أولًا. تأكد من عدم وجود إدخالات غير محفوظة. متابعة؟');
    if (!confirmed) return;

    button.disabled = true;
    loadButton.disabled = true;
    try {
      setStatus('جارٍ التحقق من تطابق الوحدات المحلية مع السحابة...');
      const rawLedger = globalThis.localStorage.getItem(LEDGER_KEY);
      const ledger = rawLedger === null ? {} : JSON.parse(rawLedger);
      const localModules = splitLegacyLedger(ledger) || {};
      const snapshots = await Promise.all(WRITABLE.map(name => cloud.read(name)));
      const mismatches = [];
      for (const snapshot of snapshots) {
        if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1 ||
            !samePayload(snapshot.payload, localModules[snapshot.module] || {})) {
          mismatches.push(snapshot.module);
        }
      }
      if (mismatches.length) {
        throw new Error('النسخة المحلية لا تطابق السحابة في: ' + mismatches.join('، ') +
          '. لم تتم الاستعادة. حدّث البيانات وراجع التعارض أولًا.');
      }
      if (guard.hasInteracted()) {
        throw new Error('تم رصد تفاعل مع بيانات العمل أثناء الفحص. ألغينا الاستعادة لحماية المدخلات؛ حدّث الصفحة وحاول مجددًا.');
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupKey = 'hesabatak_module_restore_backup_' + stamp;
      const backup = {
        version: 1,
        createdAt: new Date().toISOString(),
        module,
        targetRevision,
        ledger: rawLedger,
        simple: globalThis.localStorage.getItem(SIMPLE_KEY)
      };
      globalThis.localStorage.setItem(backupKey, JSON.stringify(backup));

      const current = snapshots.find(snapshot => snapshot.module === module);
      const result = await cloud.restore(module, current.revision, targetRevision);
      if (!Number.isSafeInteger(result.revision) || result.revision !== current.revision + 1 ||
          result.restoredFrom !== targetRevision || !result.payload || typeof result.payload !== 'object' || Array.isArray(result.payload)) {
        throw new Error('استُعيد الإصدار على السحابة، لكن تعذر التحقق من لقطة البيانات المرتجعة. احتفظ بالنسخة المحلية: ' + backupKey);
      }
      const nextLedger = mergeLegacyLedger({ ...localModules, [module]: result.payload });
      try {
        globalThis.localStorage.setItem(LEDGER_KEY, JSON.stringify(nextLedger));
      } catch {
        throw new Error('تمت الاستعادة على السحابة، لكن مساحة التخزين المحلي لم تكفِ لتحديث الدفتر. لا تحفظ عمليات جديدة؛ احتفظ بالنسخة المحلية: ' + backupKey + ' وحرر مساحة ثم حدّث الصفحة.');
      }
      setStatus('تمت استعادة الإصدار ' + targetRevision + ' من الوحدة ' + label +
        '. حُفظت نسخة أمان محلية وسيتم تحديث الشاشة الآن.');
      globalThis.window?.dispatchEvent?.(new Event('hesabatak:cloud-snapshot-updated'));
      globalThis.location?.reload?.();
    } catch (error) {
      setStatus(error?.status === 403
        ? 'استعادة الإصدارات متاحة لمالك الشركة فقط.'
        : (error?.message || 'تعذرت الاستعادة.'));
    } finally {
      button.disabled = false;
      loadButton.disabled = false;
    }
  }

  loadButton.addEventListener('click', loadVersions);
}
