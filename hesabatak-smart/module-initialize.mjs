import { splitLegacyLedger } from './module-data.mjs';

const MODULES = Object.freeze([
  'accounting', 'parties', 'sales', 'purchases',
  'inventory', 'treasury', 'production', 'pos'
]);
const LEDGER_KEY = 'hesabatak_double_entry_v1';
const SIMPLE_KEY = 'hesabatak_smart_v1';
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

const button = globalThis.document?.getElementById?.('hscInitModules') || null;
const status = globalThis.document?.getElementById?.('hscMsg') || null;
const isOperationsPage = Boolean(globalThis.document?.getElementById?.('saveDoc'));

if (button && status && isOperationsPage) {
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      if (!globalThis.sessionStorage?.getItem?.(TOKEN_KEY)) {
        throw new Error('سجّل الدخول إلى حساب الشركة أولًا.');
      }
      const cloud = globalThis.HesabatakModuleCloud;
      if (!cloud || typeof cloud.read !== 'function' || typeof cloud.initialize !== 'function') {
        throw new Error('مكوّن تهيئة الوحدات غير متاح. حدّث الصفحة وحاول مجددًا.');
      }
      const tenantStatus=typeof cloud.tenantStatus==='function'?cloud.tenantStatus():null;

      const rawLedger = globalThis.localStorage?.getItem?.(LEDGER_KEY) ?? null;
      const parsedLedger = rawLedger === null ? {} : JSON.parse(rawLedger);
      const ledger = parsedLedger === null ? {} : parsedLedger;
      const split = splitLegacyLedger(ledger) || {};
      const localPayloads = Object.fromEntries(MODULES.map(module => [module, split[module] || {}]));
      status.textContent = 'جارٍ فحص إصدارات الوحدات الثماني ومقارنتها بالبيانات المحلية دون رفع أو تغيير أي بيانات...';

      const snapshots = await Promise.all(MODULES.map(module => cloud.read(module)));
      const byModule = new Map(snapshots.map(snapshot => [snapshot.module, snapshot]));
      if (snapshots.length !== MODULES.length || MODULES.some(module => !byModule.has(module))) {
        throw new Error('استجابة فحص الوحدات غير مكتملة. لم يتم رفع أي بيانات.');
      }

      const mismatches = [];
      const updates = MODULES.map(module => {
        const snapshot = byModule.get(module);
        if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0) {
          throw new Error('إصدار الوحدة ' + module + ' غير صالح. لم يتم رفع أي بيانات.');
        }
        if (snapshot.revision > 0 && !samePayload(snapshot.payload, localPayloads[module])) {
          mismatches.push(module);
        }
        return {
          module,
          expectedRevision: snapshot.revision,
          payload: localPayloads[module]
        };
      });

      if (mismatches.length) {
        throw new Error('الوحدات التالية تحتوي على بيانات سحابية مختلفة عن هذا الجهاز: ' + mismatches.join('، ') + '. لم يتم استبدال أي بيانات. راجع التعارض قبل التهيئة.');
      }

      const missing = updates.filter(update => update.expectedRevision === 0);
      const hasLocalBusinessData=MODULES.some(module=>Object.values(localPayloads[module]||{}).some(value=>Array.isArray(value)?value.length>0:(value&&typeof value==='object'?Object.keys(value).length>0:value!==null&&value!==undefined)));
      const requiresTenantImport=Boolean(tenantStatus&&(tenantStatus.mismatch||(tenantStatus.unbound&&hasLocalBusinessData)));
      if(requiresTenantImport){
        const tenantConfirmed=confirm('تنبيه فصل الشركات: بيانات هذا الجهاز '+(tenantStatus.mismatch?'مرتبطة بمعرّف شركة مختلف.':'لم يتم ربطها بشركة محددة.')+' سيتم استيرادها إلى الشركة الحالية فقط إذا كانت وحداتها غير مهيأة. أي وحدة سحابية موجودة ومختلفة ستظل محمية ولن يتم استبدالها. هل راجعت نسخة البيانات وتتأكد أنها تخص هذه الشركة؟');
        if(!tenantConfirmed){status.textContent='تم إلغاء الاستيراد. لم يتم رفع أو تغيير أي بيانات.';return}
      }
      if (!missing.length) {
        if(requiresTenantImport&&typeof cloud.markLocalTenant==='function')cloud.markLocalTenant();
        status.textContent = 'الوحدات الثماني مهيأة بالفعل، وبياناتها السحابية تطابق بيانات هذا الجهاز. لم يتم إجراء أي كتابة.';
        return;
      }

      const confirmed = confirm(
        'سيتم حفظ نسخة أمان محلية ثم تهيئة ' + missing.length +
        ' وحدة غير مهيأة. الوحدات الموجودة والمتطابقة لن يتم استبدالها. ' +
        'سيتحقق الخادم من إصدارات الوحدات الثماني في معاملة واحدة، وإذا ظهر أي تعارض فلن تُكتب أي وحدة. ' +
        'هذه العملية متاحة لمالك الشركة فقط. هل تريد المتابعة؟'
      );
      if (!confirmed) {
        status.textContent = 'تم إلغاء التهيئة. لم يتم رفع أو تغيير أي بيانات.';
        return;
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupKey = 'hesabatak_module_init_backup_' + stamp;
      const backup = {
        version: 1,
        createdAt: new Date().toISOString(),
        simple: globalThis.localStorage?.getItem?.(SIMPLE_KEY) ?? null,
        ledger: rawLedger
      };
      globalThis.localStorage.setItem(backupKey, JSON.stringify(backup));

      const result = await cloud.initialize(updates,{allowCrossTenantImport:requiresTenantImport});
      const revisions = result?.revisions || {};
      status.textContent = 'تمت تهيئة الوحدات السحابية بنجاح. الوحدات الجديدة: ' +
        missing.map(item => item.module).join('، ') +
        '. الإصدارات الحالية: ' +
        MODULES.map(module => module + ' ' + revisions[module]).join(' | ') +
        '. تم الاحتفاظ بنسخة الأمان المحلية قبل الرفع.';
    } catch (error) {
      if (error?.status === 403) {
        status.textContent = 'التهيئة متاحة لمالك الشركة فقط. لم يتم رفع أو تغيير أي بيانات.';
      } else if (error?.status === 409 || error?.conflict) {
        status.textContent = 'تغير إصدار إحدى الوحدات أثناء التهيئة. ألغى الخادم العملية كاملة ولم يكتب أي وحدة. افحص البيانات الحالية ثم أعد المحاولة.';
      } else if (error?.status === 404) {
        status.textContent = 'خدمة السحابة المنشورة لا تدعم مسار تهيئة الوحدات بعد. لم يتم تغيير أي بيانات؛ يلزم نشر Worker المحدّث بعد المراجعة.';
      } else {
        status.textContent = 'تعذرت تهيئة الوحدات دون تغيير البيانات السحابية: ' + (error?.message || 'خطأ غير معروف');
      }
    } finally {
      button.disabled = false;
    }
  });
} else if (button) {
  button.hidden = true;
}
