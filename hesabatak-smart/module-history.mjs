import { splitLegacyLedger, mergeLegacyLedger } from './module-data.mjs';

const MODULES = Object.freeze([
  ['accounting', 'المحاسبة'], ['parties', 'العملاء والموردون'],
  ['sales', 'المبيعات'], ['purchases', 'المشتريات'],
  ['inventory', 'المخازن'], ['treasury', 'الخزينة'],
  ['production', 'التصنيع'], ['pos', 'نقاط البيع']
]);
const LEDGER_KEY = 'hesabatak_double_entry_v1';
const SIMPLE_KEY = 'hesabatak_smart_v1';
const LOCAL_TENANT_KEY = 'hesabatak_local_data_tenant_v1';
const SOURCE_KEY = 'hesabatak_local_data_source_v1';
const TENANT_KEY = 'hesabatak_cloud_tenant_v1';
const BASELINE_KEY = 'hesabatak_cloud_baseline_v1';
const REVISION_KEY = 'hesabatak_cloud_revision_v1';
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
  heading.style.cssText = 'font-size:16px;line-height:1.5;margin:0 0 10px;font-weight:700';
  const intro = element(doc, 'p', 'يعرض آخر 20 إصدارًا محفوظًا لكل وحدة. الاستعادة لمالك الشركة فقط. تنزيل البيانات يحفظ نسخة أمان ثم يستبدل اللقطة المحلية بما يسمح به الخادم من وحدات وفروع لهذا الحساب.');
  intro.className = 'muted';
  const controls = element(doc, 'div', undefined, 'row');
  controls.style.cssText = 'display:flex;gap:7px;align-items:center;flex-wrap:wrap;min-width:0;';
  const select = element(doc, 'select');
  select.id = 'hsmModuleHistorySelect';
  select.setAttribute('aria-label', 'الوحدة السحابية');
  select.style.cssText = 'flex:1 1 175px;min-width:145px;max-width:250px;';
  for (const [key, label] of MODULES) {
    const option = element(doc, 'option', label);
    option.value = key;
    select.appendChild(option);
  }
  const loadButton = element(doc, 'button', 'عرض الإصدارات');
  loadButton.type = 'button';
  loadButton.className = 'primary';
  loadButton.style.cssText = 'flex:0 0 auto;min-height:38px;white-space:nowrap;';
  const status = element(doc, 'span', 'اختر الوحدة ثم اعرض إصداراتها.');
  status.id = 'hsmModuleHistoryStatus';
  status.setAttribute('role', 'status');
  status.style.cssText = 'flex:1 1 100%;min-width:0;display:block;white-space:normal;overflow-wrap:anywhere;line-height:1.6;padding:2px 0;';
  const downloadButton = element(doc, 'button', 'تنزيل بيانات الشركة إلى هذا الجهاز');
  downloadButton.type = 'button';
  downloadButton.className = 'primary';
  const downloadStatus = element(doc, 'span', 'تنزيل البيانات المصرح بها لهذا الحساب والفروع المعيّنة إلى هذا الجهاز بعد حفظ نسخة أمان.');
  downloadStatus.id = 'hsmCompanyDownloadStatus';
  downloadStatus.setAttribute('role', 'status');
  downloadStatus.style.cssText = 'flex:1 1 100%;min-width:0;display:block;white-space:normal;overflow-wrap:anywhere;line-height:1.6;padding:2px 0;';
  controls.append(downloadButton, select, loadButton, status, downloadStatus);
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
  const contentHost = doc.querySelector('.erp-main') || doc.body;
  contentHost.insertBefore(panel, contentHost.firstChild);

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

  async function downloadCompanyToDevice() {
    const cloud = globalThis.HesabatakModuleCloud;
    const guard = globalThis.HesabatakCloudReloadGuard;
    if (!cloud || typeof cloud.read !== 'function' || typeof cloud.readLegacyCompany !== 'function' ||
        typeof cloud.markLocalTenant !== 'function' || typeof cloud.tenantStatus !== 'function') {
      downloadStatus.textContent = 'مكوّن تنزيل بيانات الشركة غير متاح. حدّث الصفحة.';
      return;
    }
    if (!guard || typeof guard.hasInteracted !== 'function' || guard.hasInteracted()) {
      downloadStatus.textContent = 'افتح صفحة جديدة قبل التنزيل؛ توجد إدخالات أو تفاعلات على بيانات العمل الحالية.';
      return;
    }
    const binding = cloud.tenantStatus();
    if (!binding.sessionTenant) {
      downloadStatus.textContent = 'سجّل الدخول إلى الشركة أولًا.';
      return;
    }
    const localHasData = Boolean(globalThis.localStorage.getItem(LEDGER_KEY) ||
      globalThis.localStorage.getItem(SIMPLE_KEY));
    const confirmed = typeof globalThis.confirm === 'function' &&
      globalThis.confirm(
        'سيتم تنزيل بيانات الشركة الحالية إلى هذا المتصفح واستبدال دفتره المحلي بعد حفظ نسخة أمان. ' +
        (binding.mismatch ? 'البيانات المحلية الحالية مرتبطة بشركة أخرى. ' : '') +
        (localHasData ? 'توجد بيانات محفوظة على هذا الجهاز. ' : '') +
        'لن يتم تعديل بيانات الشركة على الخادم. هل تريد المتابعة؟'
      );
    if (!confirmed) return;

    downloadButton.disabled = true;
    try {
      downloadStatus.textContent = 'جارٍ قراءة بيانات الشركة والوحدات الثماني...';
      let legacy = null;
      try {
        legacy = await cloud.readLegacyCompany();
      } catch (error) {
        if (error?.status !== 404 && error?.status !== 403) throw error;
      }
      const snapshots = await Promise.all(WRITABLE.map(module => cloud.read(module)));
      const byModule = new Map(snapshots.map(snapshot => [snapshot.module, snapshot]));
      if (snapshots.length !== WRITABLE.length || WRITABLE.some(module => !byModule.has(module))) {
        throw new Error('استجابة الوحدات غير مكتملة؛ لم يتم تغيير بيانات هذا الجهاز.');
      }
      const revisions = snapshots.map(snapshot => snapshot.revision);
      if (revisions.some(revision => !Number.isSafeInteger(revision) || revision < 0)) {
        throw new Error('أحد إصدارات الوحدات غير صالح؛ لم يتم تغيير بيانات هذا الجهاز.');
      }
      const initializedCount = revisions.filter(revision => revision > 0).length;
      if (initializedCount !== 0 && initializedCount !== WRITABLE.length) {
        throw new Error('الوحدات السحابية مهيأة جزئيًا فقط. أوقفنا التنزيل حتى لا تحصل على دفتر ناقص؛ يلزم إكمال التهيئة أو ترحيل البيانات أولًا.');
      }

      let downloadedLedger = null;
      if (initializedCount === WRITABLE.length) {
        const remoteModules = Object.fromEntries(snapshots.map(snapshot => [snapshot.module, snapshot.payload]));
        downloadedLedger = mergeLegacyLedger(remoteModules);
      } else if (legacy?.payload?.ledger !== undefined) {
        downloadedLedger = legacy.payload.ledger;
      }
      const downloadedSimple = legacy?.payload?.simple ?? null;
      const nextSnapshot = { simple: downloadedSimple, ledger: downloadedLedger };

      if (guard.hasInteracted()) {
        throw new Error('تم رصد إدخال عمل أثناء تنزيل البيانات. لم نغيّر التخزين المحلي؛ افتح صفحة جديدة وحاول مجددًا.');
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + Date.now();
      const backupKey = 'hesabatak_company_download_backup_' + stamp;
      const previous = {
        simple: globalThis.localStorage.getItem(SIMPLE_KEY),
        ledger: globalThis.localStorage.getItem(LEDGER_KEY),
        localTenant: globalThis.localStorage.getItem(LOCAL_TENANT_KEY),
        source: globalThis.localStorage.getItem(SOURCE_KEY),
        tenant: globalThis.localStorage.getItem(TENANT_KEY),
        baseline: globalThis.localStorage.getItem(BASELINE_KEY),
        revision: globalThis.sessionStorage.getItem(REVISION_KEY)
      };
      const backup = {
        version: 1,
        createdAt: new Date().toISOString(),
        destinationTenant: binding.sessionTenant,
        source: initializedCount === WRITABLE.length ? 'module-data' : 'legacy-app-data',
        moduleRevisions: Object.fromEntries(snapshots.map(snapshot => [snapshot.module, snapshot.revision])),
        ...previous
      };
      globalThis.localStorage.setItem(backupKey, JSON.stringify(backup));

      try {
        if (nextSnapshot.simple === null) globalThis.localStorage.removeItem(SIMPLE_KEY);
        else globalThis.localStorage.setItem(SIMPLE_KEY, JSON.stringify(nextSnapshot.simple));
        if (nextSnapshot.ledger === null) globalThis.localStorage.removeItem(LEDGER_KEY);
        else globalThis.localStorage.setItem(LEDGER_KEY, JSON.stringify(nextSnapshot.ledger));
        cloud.markLocalTenant();
        if (initializedCount === WRITABLE.length) globalThis.localStorage.setItem(SOURCE_KEY, 'modules');
        else globalThis.localStorage.removeItem(SOURCE_KEY);
        globalThis.localStorage.setItem(TENANT_KEY, binding.sessionTenant);
        globalThis.localStorage.setItem(BASELINE_KEY, JSON.stringify(nextSnapshot));
        globalThis.sessionStorage.setItem(REVISION_KEY, String(legacy?.revision ?? 0));
      } catch (error) {
        try {
          if (previous.simple === null) globalThis.localStorage.removeItem(SIMPLE_KEY);
          else globalThis.localStorage.setItem(SIMPLE_KEY, previous.simple);
          if (previous.ledger === null) globalThis.localStorage.removeItem(LEDGER_KEY);
          else globalThis.localStorage.setItem(LEDGER_KEY, previous.ledger);
          if (previous.localTenant === null) globalThis.localStorage.removeItem(LOCAL_TENANT_KEY);
          else globalThis.localStorage.setItem(LOCAL_TENANT_KEY, previous.localTenant);
          if (previous.source === null) globalThis.localStorage.removeItem(SOURCE_KEY);
          else globalThis.localStorage.setItem(SOURCE_KEY, previous.source);
          if (previous.tenant === null) globalThis.localStorage.removeItem(TENANT_KEY);
          else globalThis.localStorage.setItem(TENANT_KEY, previous.tenant);
          if (previous.baseline === null) globalThis.localStorage.removeItem(BASELINE_KEY);
          else globalThis.localStorage.setItem(BASELINE_KEY, previous.baseline);
          if (previous.revision === null) globalThis.sessionStorage.removeItem(REVISION_KEY);
          else globalThis.sessionStorage.setItem(REVISION_KEY, previous.revision);
        } catch {
          throw new Error('تعذر تحديث التخزين المحلي واسترجاع إحدى القيم السابقة. احتفظ بنسخة الأمان: ' + backupKey + ' ولا تحفظ عمليات جديدة.');
        }
        throw new Error('تعذر تنزيل البيانات محليًا؛ أعدنا التخزين السابق. احتفظ بنسخة الأمان: ' + backupKey + '. السبب: ' + (error?.message || 'مساحة التخزين غير كافية.'));
      }

      downloadStatus.textContent = 'تم تنزيل الوحدات والفروع المصرح بها لهذا الحساب وربط الجهاز بها. حُفظت نسخة أمان محلية باسم ' + backupKey + '. سيتم تحديث الصفحة.';
      globalThis.location?.reload?.();
    } catch (error) {
      downloadStatus.textContent = error?.status === 403
        ? 'تعذر تنزيل كل الوحدات؛ تأكد أن مالك الشركة منح هذا الحساب صلاحية القراءة لكل وحدة مطلوبة. لم يتم تغيير البيانات المحلية.'
        : (error?.message || 'تعذر تنزيل البيانات المصرح بها. لم يتم تغيير البيانات المحلية.');
    } finally {
      downloadButton.disabled = false;
    }
  }

  downloadButton.addEventListener('click', downloadCompanyToDevice);

  loadButton.addEventListener('click', loadVersions);
}
