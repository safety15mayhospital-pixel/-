(() => {
  'use strict';
  const LEDGER_KEY = 'hesabatak_double_entry_v1';
  const SIMPLE_KEY = 'hesabatak_smart_v1';
  const MIGRATION_KEY = 'afs_legacy_parties_to_double_entry_v1';
  const BASE_ACCOUNTS = [
    ['1110','الصندوق','asset'],['1120','البنك','asset'],['1130','العملاء','asset'],
    ['1140','المخزون','asset'],['1510','الأصول الثابتة','asset'],['1590','مجمع إهلاك الأصول الثابتة','asset'],
    ['2110','الموردون','liability'],['2130','رواتب مستحقة','liability'],['2150','بضاعة مستلمة غير مفوترة','liability'],
    ['3110','رأس المال','equity'],['4110','إيرادات المبيعات','revenue'],['4120','إيرادات الخدمات','revenue'],
    ['4130','مردودات المبيعات','revenue'],['4140','خصم مسموح به','expense'],['4150','مكاسب بيع واستبعاد الأصول','revenue'],
    ['5110','تكلفة المبيعات','expense'],['5210','مصروفات تشغيلية','expense'],['5220','الرواتب','expense'],
    ['5230','مصروف إهلاك الأصول الثابتة','expense'],['5240','خسائر بيع واستبعاد الأصول','expense'],
    ['5290','فروق تكلفة مرتجعات المشتريات','expense']
  ];
  const ARRAY_FIELDS = [
    'accounts','entries','products','parties','documents','warehouses','transfers','stockCounts',
    'vouchers','returns','treasuryAccounts','treasuryTransfers','quotations','salesOrders',
    'purchaseRequisitions','supplierQuotes','purchaseOrders','purchaseReceipts','crmLeads','crmTasks','serviceTickets','crmInteractions',
    'recipes','productionOrders','factoryCosts','posSessions','fixedAssets',
    'fixedAssetDepreciations','fixedAssetDisposals','hrEmployees','hrAttendance','payrollRuns'
  ];
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const store = () => globalThis.localStorage;
  const normalizeName = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();

  function parse(raw) {
    if (raw === null) return null;
    try { return JSON.parse(raw); }
    catch (_) { throw new Error('بيانات دفتر الفتح سمارت غير سليمة. لم يتم مسحها أو استبدالها تلقائيًا؛ احتفظ بنسخة احتياطية وافحص الملف.'); }
  }

  function freshLedger() {
    return {
      accounts: BASE_ACCOUNTS.map(([code,name,type]) => ({code,name,type,active:true})),
      entries: [], next: 1, products: [], parties: [], documents: [],
      warehouses: [{id:'WH-MAIN',name:'المخزن الرئيسي',location:'',active:true,branchCode:'MAIN'}],
      transfers: [], stockCounts: [], vouchers: [], returns: [], crmLeads: [], crmTasks: [], serviceTickets: [], crmInteractions: [],
      nextCrmLead:1,nextCrmTask:1,nextServiceTicket:1,nextCrmInteraction:1,
      treasuryAccounts: [{accountCode:'1110',kind:'cash',active:true},{accountCode:'1120',kind:'bank',active:true}],
      treasuryTransfers: [], quotations: [], salesOrders: [], purchaseRequisitions: [], supplierQuotes: [],
      purchaseOrders: [], purchaseReceipts: [], recipes: [], productionOrders: [], factoryCosts: [],
      posSessions: [], fixedAssets: [], fixedAssetDepreciations: [], fixedAssetDisposals: [],
      hrEmployees: [], hrAttendance: [], payrollRuns: []
    };
  }

  function normalizeLedger(value) {
    if (value === null || value === undefined) return freshLedger();
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('بنية دفتر الفتح سمارت غير صالحة؛ لم يتم استبدال البيانات.');
    }
    const db = value;
    for (const key of ARRAY_FIELDS) if (!Array.isArray(db[key])) db[key] = [];
    if (!Number.isSafeInteger(db.next) || db.next < 1) db.next = 1;
    for (const [code,name,type] of BASE_ACCOUNTS) {
      if (!db.accounts.some(item => String(item?.code) === code)) db.accounts.push({code,name,type,active:true});
    }
    if (!db.warehouses.length) {
      db.warehouses.push({id:'WH-MAIN',name:'المخزن الرئيسي',location:'',active:true,branchCode:'MAIN'});
    }
    for (const product of db.products) {
      if (!product || typeof product !== 'object') continue;
      if (!Number.isSafeInteger(product.costMinor)) product.costMinor = 0;
      const warehouseQty = product.warehouseQty && typeof product.warehouseQty === 'object'
        ? product.warehouseQty
        : {};
      const currentTotal = Object.values(warehouseQty).reduce((sum, value) => {
        const quantity = Number(value || 0);
        return sum + (Number.isFinite(quantity) ? quantity : 0);
      }, 0);
      const legacyQty = Number(product.qty || 0);
      if (Number.isFinite(legacyQty) && Math.abs(currentTotal - legacyQty) > 1e-8) {
        const mainWarehouseId = db.warehouses[0].id;
        warehouseQty[mainWarehouseId] = Number(warehouseQty[mainWarehouseId] || 0) + (legacyQty - currentTotal);
      }
      product.warehouseQty = warehouseQty;
    }
    for (const party of db.parties) {
      if (!party || typeof party !== 'object') continue;
      if (typeof party.active !== 'boolean') party.active = true;
      if (!party.branchCode) party.branchCode = 'MAIN';
    }
    return db;
  }

  function normalizeKind(value) {
    const kind = String(value ?? '').normalize('NFKC').trim().toLowerCase();
    if (['supplier','vendor','مورد'].includes(kind)) return 'supplier';
    if (['both','customer_supplier','عميل ومورد','عميل ومورد معًا'].includes(kind)) return 'both';
    return 'customer';
  }

  function importLegacyParties(db) {
    const local = store();
    if (local.getItem(MIGRATION_KEY) === '1') return false;
    let legacy;
    try { legacy = parse(local.getItem(SIMPLE_KEY)); }
    catch (_) { return false; }
    if (!legacy || !Array.isArray(legacy.parties)) return false;
    for (const old of legacy.parties) {
      const name = String(old?.name ?? '').trim();
      if (!name) continue;
      const key = normalizeName(name);
      const kind = normalizeKind(old.type);
      const existing = db.parties.find(row => normalizeName(row?.name) === key);
      if (existing) {
        if (existing.kind !== kind) existing.kind = 'both';
        if (!existing.phone && old.phone) existing.phone = String(old.phone);
        if (!existing.note && old.note) existing.note = String(old.note);
        if (existing.active === undefined) existing.active = true;
      } else {
        db.parties.push({
          name,kind,phone:String(old.phone || ''),note:String(old.note || ''),
          active:true,branchCode:'MAIN',legacyImported:true
        });
      }
    }
    return true;
  }

  function bootstrap() {
    const local = store();
    const raw = local.getItem(LEDGER_KEY);
    const db = normalizeLedger(parse(raw));
    const imported = importLegacyParties(db);
    const serialized = JSON.stringify(db);
    if (raw === null || serialized !== raw || imported) local.setItem(LEDGER_KEY, serialized);
    if (imported) { try { local.setItem(MIGRATION_KEY, '1'); } catch (_) {} }
    return db;
  }

  function currentLedger() {
    const value = parse(store().getItem(LEDGER_KEY));
    if (!value) throw new Error('دفتر الفتح سمارت غير مهيأ. أعد تحميل الصفحة.');
    return normalizeLedger(value);
  }

  function visibleParties(rows, includeInactive) {
    // Customers and suppliers are company-wide master records, not branch-scoped movements.
    return rows.filter(row => includeInactive || row.active !== false).map(clone);
  }

  function listParties(options) {
    const opts = options || {};
    return visibleParties(currentLedger().parties, opts.includeInactive === true);
  }

  function persistMutation(beforeRaw, db) {
    const local = store();
    if (local.getItem(LEDGER_KEY) !== beforeRaw) {
      throw new Error('تم تعديل دفتر البيانات من تبويب آخر. أعد تحميل الصفحة وراجع العملية قبل الحفظ.');
    }
    const ctx = globalThis.HesabatakBranchContext;
    if (ctx && typeof ctx.prepareSave === 'function') ctx.prepareSave(db);
    const guardApi = globalThis.HesabatakLocalLedgerGuard;
    if (!guardApi || typeof guardApi.create !== 'function') throw new Error('مكوّن حماية الحفظ المحلي غير متاح.');
    const guard = guardApi.create(local, LEDGER_KEY);
    const result = guard.save(db);
    if (!result.saved) throw new Error('تم إيقاف الحفظ بسبب تعارض مع تبويب آخر. احتُفظ بالنسخة الأحدث.');
    if (ctx && typeof ctx.recordSaved === 'function') ctx.recordSaved(db);
    return clone(db);
  }

  function upsertParty(input, originalName) {
    const payload = input || {};
    const name = String(payload.name ?? '').trim();
    if (!name) throw new Error('اسم العميل أو المورد مطلوب.');
    const ctx = globalThis.HesabatakBranchContext;
    const branchCode = ctx && typeof ctx.getActiveCode === 'function' ? (ctx.getActiveCode() || 'MAIN') : 'MAIN';
    if (branchCode === 'ALL') throw new Error('اختر فرعًا محددًا قبل إضافة أو تعديل طرف.');
    const local = store();
    const beforeRaw = local.getItem(LEDGER_KEY);
    const db = normalizeLedger(parse(beforeRaw));
    const editKey = normalizeName(originalName || '');
    const party = editKey ? db.parties.find(row => normalizeName(row.name) === editKey) : null;
    const newKey = normalizeName(name);
    const duplicate = db.parties.find(row => row !== party && normalizeName(row.name) === newKey);
    if (duplicate) throw new Error('اسم الطرف مستخدم بالفعل. استخدم اسمًا مختلفًا.');
    const kind = normalizeKind(payload.kind ?? payload.type);
    if (party) {
      party.name = name;
      party.kind = kind;
      party.phone = String(payload.phone || '').trim();
      party.note = String(payload.note || '').trim();
      party.active = true;
      party.updatedAt = new Date().toISOString();
    } else {
      db.parties.push({
        name,kind,phone:String(payload.phone || '').trim(),note:String(payload.note || '').trim(),
        active:true,branchCode,createdAt:new Date().toISOString()
      });
    }
    persistMutation(beforeRaw, db);
    return clone(party || db.parties[db.parties.length - 1]);
  }

  function setPartyActive(name, active) {
    const local = store();
    const beforeRaw = local.getItem(LEDGER_KEY);
    const db = normalizeLedger(parse(beforeRaw));
    const key = normalizeName(name);
    const party = db.parties.find(row => normalizeName(row.name) === key);
    if (!party) throw new Error('الطرف المطلوب غير موجود.');
    if (globalThis.HesabatakBranchContext?.getActiveCode?.() === 'ALL') {
      throw new Error('اختر فرعًا محددًا قبل تعديل الأطراف.');
    }
    party.active = active === true;
    party.updatedAt = new Date().toISOString();
    persistMutation(beforeRaw, db);
    return clone(party);
  }

  function deleteParty(name) {
    const local = store();
    const beforeRaw = local.getItem(LEDGER_KEY);
    const db = normalizeLedger(parse(beforeRaw));
    const key = normalizeName(name);
    const party = db.parties.find(row => normalizeName(row.name) === key);
    if (!party) throw new Error('الطرف المطلوب غير موجود.');
    if (globalThis.HesabatakBranchContext?.getActiveCode?.() === 'ALL') {
      throw new Error('اختر فرعًا محددًا قبل حذف الأطراف.');
    }
    const referenceFields = ['party','partyName','customer','customerName','supplier','supplierName','relatedName'];
    const referenceCollections = [
      'documents','vouchers','returns','quotations','salesOrders','purchaseOrders',
      'purchaseReceipts','purchaseRequisitions','supplierQuotes','crmLeads','crmTasks',
      'serviceTickets','crmInteractions'
    ];
    const used = referenceCollections.some(collection => (db[collection] || []).some(record =>
      referenceFields.some(field => normalizeName(record?.[field]) === key)
    ));
    if (used) {
      throw new Error('لا يمكن حذف هذا الطرف نهائيًا لأنه مرتبط بمستندات أو حركات تاريخية. استخدم «إيقاف» لإخفائه من القوائم الجديدة مع الاحتفاظ بسجلاته.');
    }
    db.parties = db.parties.filter(row => normalizeName(row.name) !== key);
    persistMutation(beforeRaw, db);
    return true;
  }

  globalThis.HesabatakLedgerStore = Object.freeze({
    key:LEDGER_KEY,bootstrap,listParties,upsertParty,setPartyActive,deleteParty,normalizeKind
  });
})();