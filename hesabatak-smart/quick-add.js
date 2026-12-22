(function () {
  'use strict';

  const LEDGER_KEY = 'hesabatak_double_entry_v1';
  const STYLE_ID = 'afs-context-quick-add-style';
  const MODAL_ID = 'afs-context-quick-add-modal';

  const SELECTS = Object.freeze({
    party: 'party',
    voucherParty: 'party',
    quoteParty: 'party',
    purchaseQuoteSupplier: 'supplier',
    purchaseOrderSupplier: 'supplier',
    serviceTicketCustomer: 'customer',
    statementParty: 'party',
    crmTaskRelated: 'customer',
    crmInteractionRelated: 'customer',
    customer: 'customer',

    product: 'product',
    transferSku: 'product',
    countSku: 'product',
    finished: 'product',
    productionProduct: 'product',

    invoiceWarehouse: 'warehouse',
    quoteWarehouse: 'warehouse',
    purchaseReqWarehouse: 'warehouse',
    purchaseOrderWarehouse: 'warehouse',
    transferFrom: 'warehouse',
    transferTo: 'warehouse',
    countWarehouse: 'warehouse',
    warehouse: 'warehouse',
    productionWarehouse: 'warehouse',

    voucherOffsetAccount: 'account',
    statementAccount: 'account',
    assetPaymentAccount: 'account',
    assetDisposeAccount: 'account',
    payrollPaymentAccount: 'account',

    hrAttendanceEmployee: 'employee',

    voucherCash: 'treasury',
    treasuryTransferFrom: 'treasury',
    treasuryTransferTo: 'treasury'
  });

  const TITLES = {
    party: 'إضافة عميل أو مورد',
    customer: 'إضافة عميل جديد',
    supplier: 'إضافة مورد جديد',
    product: 'إضافة صنف جديد',
    warehouse: 'إضافة مخزن جديد',
    account: 'إضافة حساب جديد',
    employee: 'إضافة موظف جديد',
    treasury: 'إضافة خزينة أو حساب بنكي'
  };

  function localDate() {
    const date = new Date();
    return date.getFullYear() + '-' +
      String(date.getMonth() + 1).padStart(2, '0') + '-' +
      String(date.getDate()).padStart(2, '0');
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function addStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = el('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.afs-quick-add-wrap{display:flex!important;flex-flow:row nowrap!important;align-items:center!important;gap:6px!important;width:100%!important;min-width:0!important;direction:rtl!important;}',
      '.afs-quick-add-wrap>select{flex:1 1 auto!important;min-width:0!important;width:100%!important}',
      '.afs-quick-add-trigger{display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:4px!important;flex:0 0 40px!important;width:40px!important;min-width:40px!important;height:40px!important;min-height:40px!important;align-self:center!important;padding:6px!important;border:1px solid #9cc8e8!important;border-radius:9px!important;background:#eaf5ff!important;color:#1268a8!important;font-size:17px!important;font-weight:800!important;line-height:1!important;cursor:pointer!important;white-space:nowrap!important}',
      '.afs-quick-add-trigger:hover{background:#d9edff!important;border-color:#70addc!important}',
      '.afs-quick-add-trigger:focus-visible{outline:3px solid #8dc6f2!important;outline-offset:2px!important}',
      '.afs-quick-add-backdrop{position:fixed!important;inset:0!important;z-index:1000000!important;display:flex!important;align-items:center!important;justify-content:center!important;padding:14px!important;background:rgba(12,28,48,.55)!important;backdrop-filter:blur(3px)!important}',
      '.afs-quick-add-dialog{width:min(470px,100%)!important;max-height:90vh!important;overflow:auto!important;padding:18px!important;border:1px solid #d7e3ee!important;border-radius:16px!important;background:#fff!important;color:#1d3044!important;box-shadow:0 22px 70px rgba(0,0,0,.28)!important;direction:rtl!important}',
      '.afs-quick-add-head{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:10px!important;margin-bottom:14px!important}',
      '.afs-quick-add-title{margin:0!important;font-size:19px!important;font-weight:800!important;color:#16395d!important}',
      '.afs-quick-add-close{width:34px!important;height:34px!important;min-height:34px!important;padding:0!important;border:1px solid #dce6ef!important;border-radius:50%!important;background:#f5f8fb!important;color:#4a5d70!important;font-size:22px!important;line-height:1!important}',
      '.afs-quick-add-fields{display:grid!important;grid-template-columns:1fr 1fr!important;gap:10px!important}',
      '.afs-quick-add-field{display:flex!important;flex-direction:column!important;gap:5px!important;min-width:0!important}',
      '.afs-quick-add-field.wide{grid-column:1/-1!important}',
      '.afs-quick-add-field label{font-size:12px!important;font-weight:700!important;color:#52677c!important}',
      '.afs-quick-add-field input,.afs-quick-add-field select{width:100%!important;min-height:40px!important;padding:8px 10px!important;border:1px solid #cad8e5!important;border-radius:8px!important;background:#fff!important;color:#172b40!important;font:inherit!important}',
      '.afs-quick-add-actions{display:flex!important;justify-content:flex-start!important;gap:8px!important;margin-top:16px!important}',
      '.afs-quick-add-save{min-height:40px!important;padding:8px 18px!important;border:0!important;border-radius:9px!important;background:#1769aa!important;color:#fff!important;font-weight:800!important}',
      '.afs-quick-add-cancel{min-height:40px!important;padding:8px 16px!important;border:1px solid #d7e1eb!important;border-radius:9px!important;background:#f5f8fb!important;color:#435a70!important}',
      '.afs-quick-add-status{margin-top:10px!important;font-size:12px!important;color:#a33!important;min-height:18px!important}',
      '@media(max-width:500px){.afs-quick-add-fields{grid-template-columns:1fr!important}.afs-quick-add-field.wide{grid-column:auto!important}.afs-quick-add-dialog{padding:14px!important}.afs-quick-add-trigger{min-width:35px!important;padding-inline:8px!important}}'
    ].join('');
    document.head.appendChild(style);
  }

  function inferredKind(select, requestedKind) {
    if (requestedKind === 'customer' || requestedKind === 'supplier') return requestedKind;
    if (select.id === 'purchaseQuoteSupplier' || select.id === 'purchaseOrderSupplier') return 'supplier';
    if (select.id === 'serviceTicketCustomer' || select.id === 'crmTaskRelated' ||
        select.id === 'crmInteractionRelated' || select.id === 'customer' || select.id === 'quoteParty') return 'customer';
    if (select.id === 'party') return document.getElementById('kind')?.value === 'purchase' ? 'supplier' : 'customer';
    if (select.id === 'voucherParty') return document.getElementById('voucherKind')?.value === 'payment' ? 'supplier' : 'customer';
    if (select.id === 'statementParty') return document.getElementById('statementKind')?.value === 'supplier' ? 'supplier' : 'customer';
    return 'customer';
  }

  function accountTypeFor(select) {
    if (select.id === 'voucherOffsetAccount') {
      return document.getElementById('voucherKind')?.value === 'expense' ? 'expense' : 'revenue';
    }
    if (select.id === 'assetDisposeAccount') return 'revenue';
    return 'asset';
  }

  function getSelectConfig(select) {
    const kind = SELECTS[select.id] || (select.classList.contains('acc') ? 'account' : (select.classList.contains('component') ? 'product' : ''));
    if (!kind || select.disabled || select.dataset.afsQuickAdd === 'skip') return null;
    if (kind === 'party') return { kind, partyKind: inferredKind(select) };
    if (kind === 'customer' || kind === 'supplier') return { kind: 'party', partyKind: kind };
    if (kind === 'account') return { kind, accountType: accountTypeFor(select) };
    return { kind };
  }

  function addTrigger(select) {
    if (!select || select.dataset.afsQuickAddReady === 'true') return;
    const config = getSelectConfig(select);
    if (!config) return;
    const parent = select.parentElement;
    if (!parent) return;

    const wrap = el('div', 'afs-quick-add-wrap');
    parent.insertBefore(wrap, select);
    wrap.appendChild(select);

    const trigger = el('button', 'afs-quick-add-trigger', '+');
    trigger.type = 'button';
    trigger.title = TITLES[config.kind] || 'إضافة سجل جديد';
    trigger.setAttribute('aria-label', trigger.title);
    trigger.addEventListener('click', () => {
      // Re-read the operation type at click time. The invoice, voucher, and
      // statement selectors can switch between customer and supplier later.
      const currentConfig = getSelectConfig(select);
      if (!currentConfig) return;
      const currentTitle = currentConfig.kind === 'party'
        ? (currentConfig.partyKind === 'supplier' ? TITLES.supplier : TITLES.customer)
        : (TITLES[currentConfig.kind] || 'إضافة سجل جديد');
      trigger.title = currentTitle;
      trigger.setAttribute('aria-label', currentTitle);
      openDialog(select, currentConfig);
    });
    wrap.appendChild(trigger);
    select.dataset.afsQuickAddReady = 'true';
  }

  function scan(root) {
    if (!root) return;
    if (root.nodeType === 1 && root.matches('select')) addTrigger(root);
    if (typeof root.querySelectorAll === 'function') root.querySelectorAll('select').forEach(addTrigger);
  }

  function field(form, label, name, type, value, options) {
    const box = el('div', 'afs-quick-add-field' + (options?.wide ? ' wide' : ''));
    const caption = el('label', '', label);
    const input = type === 'select' ? document.createElement('select') : document.createElement('input');
    input.name = name;
    if (type !== 'select') input.type = type || 'text';
    if (options?.required) input.required = true;
    if (options?.min !== undefined) input.min = String(options.min);
    if (options?.step !== undefined) input.step = String(options.step);
    if (options?.maxLength) input.maxLength = options.maxLength;
    if (options?.placeholder) input.placeholder = options.placeholder;
    if (options?.items) {
      options.items.forEach(item => {
        const option = document.createElement('option');
        option.value = item.value;
        option.textContent = item.label;
        input.appendChild(option);
      });
    }
    if (value !== undefined && value !== null) input.value = String(value);
    box.appendChild(caption);
    box.appendChild(input);
    form.appendChild(box);
    return input;
  }

  function fieldsFor(config, select, form) {
    const result = {};
    if (config.kind === 'party') {
      const partyKind = config.partyKind || inferredKind(select);
      result.name = field(form, 'اسم العميل أو المورد', 'name', 'text', '', { required: true, maxLength: 160, wide: true });
      result.kind = field(form, 'نوع الطرف', 'kind', 'select', partyKind, {
        items: [
          { value: 'customer', label: 'عميل' },
          { value: 'supplier', label: 'مورد' },
          { value: 'both', label: 'عميل ومورد' }
        ]
      });
      result.phone = field(form, 'رقم الهاتف', 'phone', 'tel', '', { maxLength: 40 });
    } else if (config.kind === 'product') {
      result.sku = field(form, 'كود الصنف أو الباركود', 'sku', 'text', '', { required: true, maxLength: 80 });
      result.name = field(form, 'اسم الصنف', 'name', 'text', '', { required: true, maxLength: 180 });
      result.unit = field(form, 'وحدة القياس', 'unit', 'text', 'قطعة', { required: true, maxLength: 30 });
      result.defaultPrice = field(form, 'سعر البيع الافتراضي', 'defaultPrice', 'number', '0', { min: 0, step: '0.01' });
      result.openingCost = field(form, 'تكلفة الوحدة الافتتاحية', 'openingCost', 'number', '0', { min: 0, step: '0.01' });
      result.openingQty = field(form, 'رصيد افتتاحي (اختياري)', 'openingQty', 'number', '0', { min: 0, step: '0.001' });
    } else if (config.kind === 'warehouse') {
      result.name = field(form, 'اسم المخزن', 'name', 'text', '', { required: true, maxLength: 120, wide: true });
      result.location = field(form, 'الموقع أو الملاحظات', 'location', 'text', '', { maxLength: 180, wide: true });
    } else if (config.kind === 'account') {
      result.code = field(form, 'كود الحساب', 'code', 'text', '', { required: true, maxLength: 30 });
      result.name = field(form, 'اسم الحساب', 'name', 'text', '', { required: true, maxLength: 150 });
      const defaultType = config.accountType || 'asset';
      result.type = field(form, 'طبيعة الحساب', 'type', 'select', defaultType, {
        items: [
          { value: 'asset', label: 'أصول' },
          { value: 'liability', label: 'خصوم' },
          { value: 'equity', label: 'حقوق ملكية' },
          { value: 'revenue', label: 'إيرادات' },
          { value: 'expense', label: 'مصروفات' }
        ]
      });
    } else if (config.kind === 'employee') {
      result.name = field(form, 'اسم الموظف', 'name', 'text', '', { required: true, maxLength: 140, wide: true });
      result.jobTitle = field(form, 'المسمى الوظيفي', 'jobTitle', 'text', '', { maxLength: 120 });
      result.department = field(form, 'القسم', 'department', 'text', '', { maxLength: 120 });
      result.startDate = field(form, 'تاريخ التعيين', 'startDate', 'date', localDate(), { required: true });
      result.salary = field(form, 'الراتب الشهري', 'salary', 'number', '1', { required: true, min: 0.01, step: '0.01' });
    } else if (config.kind === 'treasury') {
      result.name = field(form, 'اسم الخزينة أو البنك', 'name', 'text', '', { required: true, maxLength: 150 });
      result.code = field(form, 'كود الحساب المحاسبي', 'code', 'text', '', { required: true, maxLength: 30 });
      result.treasuryKind = field(form, 'نوع الحساب', 'treasuryKind', 'select', 'cash', {
        items: [
          { value: 'cash', label: 'خزينة نقدية' },
          { value: 'bank', label: 'حساب بنكي' }
        ]
      });
    }
    return result;
  }

  function openDialog(select, config) {
    if (document.getElementById(MODAL_ID)) return;
    const overlay = el('div', 'afs-quick-add-backdrop');
    overlay.id = MODAL_ID;
    const dialog = el('section', 'afs-quick-add-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', TITLES[config.kind] || 'إضافة سجل جديد');

    const head = el('div', 'afs-quick-add-head');
    head.appendChild(el('h3', 'afs-quick-add-title', TITLES[config.kind] || 'إضافة سجل جديد'));
    const close = el('button', 'afs-quick-add-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'إغلاق');
    head.appendChild(close);

    const form = document.createElement('form');
    form.noValidate = false;
    form.className = 'afs-quick-add-fields';
    const inputs = fieldsFor(config, select, form);
    const actions = el('div', 'afs-quick-add-actions wide');
    const save = el('button', 'afs-quick-add-save', 'حفظ والاختيار');
    save.type = 'submit';
    const cancel = el('button', 'afs-quick-add-cancel', 'إلغاء');
    cancel.type = 'button';
    actions.appendChild(save);
    actions.appendChild(cancel);
    form.appendChild(actions);
    const status = el('div', 'afs-quick-add-status');
    status.setAttribute('role', 'status');
    dialog.appendChild(head);
    dialog.appendChild(form);
    dialog.appendChild(status);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    function dismiss() { overlay.remove(); }
    close.addEventListener('click', dismiss);
    cancel.addEventListener('click', dismiss);
    overlay.addEventListener('click', event => { if (event.target === overlay) dismiss(); });
    const firstInput = form.querySelector('input,select');
    if (firstInput) firstInput.focus();

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      status.textContent = 'جارٍ الحفظ...';
      try {
        const data = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value.trim()]));
        await createRecord(config, data, select);
        status.textContent = 'تمت الإضافة والاختيار بنجاح.';
        dismiss();
      } catch (error) {
        status.textContent = error?.message || 'تعذر إضافة السجل.';
        save.disabled = false;
      }
    });
  }

  function ensureArrays(db) {
    for (const key of ['accounts', 'entries', 'products', 'parties', 'warehouses', 'treasuryAccounts', 'hrEmployees']) {
      if (!Array.isArray(db[key])) db[key] = [];
    }
    return db;
  }

  function normalize(value) {
    return String(value || '').normalize('NFKC').trim().toLocaleLowerCase();
  }

  function activeBranchCode() {
    const code = window.HesabatakBranchContext?.getActiveCode?.() || 'MAIN';
    if (code === 'ALL') throw new Error('اختر فرعًا محددًا أولًا؛ الإضافة غير متاحة في عرض كل الفروع.');
    return code;
  }

  async function persist(mutator) {
    const beforeRaw = localStorage.getItem(LEDGER_KEY);
    if (!beforeRaw) throw new Error('لم يتم العثور على دفتر بيانات البرنامج على هذا الجهاز.');
    let before;
    try { before = ensureArrays(JSON.parse(beforeRaw)); }
    catch { throw new Error('ملف بيانات البرنامج غير صالح؛ لم يتم إضافة أي سجل.'); }

    const guardApi = window.HesabatakLocalLedgerGuard;
    if (!guardApi?.create) throw new Error('خدمة الحفظ الآمن غير متاحة. حدّث الصفحة ثم حاول مرة أخرى.');
    const guard = guardApi.create(localStorage, LEDGER_KEY);
    const context = window.HesabatakBranchContext;
    const next = JSON.parse(JSON.stringify(before));
    ensureArrays(next);
    if (context?.bindDatabase) context.bindDatabase(before);

    const result = mutator(next, context);
    if (result && typeof result.then === 'function') await result;
    if (context?.prepareSave) context.prepareSave(next);

    const saved = guard.save(next);
    if (!saved.saved) throw new Error('تم اكتشاف تعديل آخر على البيانات. لم نضف السجل لتجنب استبدال أي بيانات؛ حدّث الشاشة وحاول مرة أخرى.');
    if (context?.recordSaved) context.recordSaved(next);

    let cloudMessage = '';
    const token = sessionStorage.getItem('hesabatak_cloud_token_v1');
    const bridge = window.HesabatakLedgerCloud;
    if (token && bridge && typeof bridge.enqueueMutation === 'function') {
      try {
        const sync = await bridge.enqueueMutation(before, next);
        if (sync?.reason === 'conflict') cloudMessage = ' تم الحفظ على الجهاز؛ توجد نسخة أحدث في السحابة ولم نستبدلها.';
        else if (sync?.reason === 'not-initialized') cloudMessage = ' تم الحفظ على الجهاز؛ وحدة السحابة لم تُهيأ بعد.';
        else if (sync?.reason === 'tenant-mismatch') cloudMessage = ' تم الحفظ على الجهاز فقط؛ لم نرفع بيانات شركة مختلفة.';
        else if (sync?.synced) cloudMessage = ' وتمت المزامنة السحابية.';
      } catch (_) {
        cloudMessage = ' تم الحفظ على الجهاز، وتعذرت المزامنة السحابية الآن.';
      }
    }
    return { next, cloudMessage };
  }

  function setSelected(select, value) {
    if (!select || !select.isConnected) return;
    let option = [...select.options].find(item => item.value === String(value));
    if (!option) {
      option = document.createElement('option');
      option.value = String(value);
      option.textContent = String(value);
      select.appendChild(option);
    }
    select.value = String(value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function notifyStorage(next) {
    const serialized = JSON.stringify(next);
    try {
      const event = new StorageEvent('storage', {
        key: LEDGER_KEY,
        newValue: serialized,
        oldValue: localStorage.getItem(LEDGER_KEY),
        storageArea: localStorage,
        url: location.href
      });
      window.dispatchEvent(event);
    } catch (_) {
      window.dispatchEvent(new Event('afs-quick-add-data-updated'));
    }
  }

  function modalNativeAvailable(kind) {
    if (kind === 'party') return Boolean(document.getElementById('addParty'));
    if (kind === 'product') return Boolean(document.getElementById('addProduct'));
    if (kind === 'warehouse') return Boolean(document.getElementById('addWarehouse'));
    if (kind === 'account') return Boolean(document.getElementById('addaccount'));
    if (kind === 'employee') return Boolean(document.getElementById('saveHrEmployee'));
    return false;
  }

  async function createWithNativeForm(config, data, select) {
    const kind = config.kind;
    if (kind === 'party') {
      const name = data.name.trim();
      if (!name) throw new Error('اكتب اسم العميل أو المورد.');
      document.getElementById('partyName').value = name;
      document.getElementById('partyKind').value = data.kind || config.partyKind || 'customer';
      document.getElementById('phone').value = data.phone || '';
      document.getElementById('addParty').click();
      return waitAndSelect(select, select.id === 'crmTaskRelated' || select.id === 'crmInteractionRelated' ? 'party:' + name : name);
    }
    if (kind === 'product') {
      const sku = data.sku.trim(), name = data.name.trim();
      if (!sku || !name) throw new Error('أدخل كود الصنف واسمه.');
      document.getElementById('sku').value = sku;
      document.getElementById('pname').value = name;
      document.getElementById('unit').value = data.unit || 'قطعة';
      document.getElementById('defaultPrice').value = data.defaultPrice || '0';
      document.getElementById('openingCost').value = data.openingCost || '0';
      document.getElementById('opening').value = data.openingQty || '0';
      document.getElementById('addProduct').click();
      return waitAndSelect(select, sku);
    }
    if (kind === 'warehouse') {
      if (!data.name.trim()) throw new Error('اكتب اسم المخزن.');
      document.getElementById('warehouseName').value = data.name.trim();
      document.getElementById('warehouseLocation').value = data.location || '';
      document.getElementById('addWarehouse').click();
      return waitAndSelect(select, () => {
        const option = [...select.options].find(item => item.textContent.includes(data.name.trim()));
        return option?.value || '';
      });
    }
    if (kind === 'account') {
      if (!data.code.trim() || !data.name.trim()) throw new Error('أدخل كود الحساب واسمه.');
      document.getElementById('acode').value = data.code.trim();
      document.getElementById('aname').value = data.name.trim();
      document.getElementById('atype').value = data.type || config.accountType || 'asset';
      document.getElementById('addaccount').click();
      return waitAndSelect(select, data.code.trim());
    }
    if (kind === 'employee') {
      if (!data.name.trim()) throw new Error('اكتب اسم الموظف.');
      document.getElementById('hrEmployeeName').value = data.name.trim();
      document.getElementById('hrEmployeeJob').value = data.jobTitle || '';
      document.getElementById('hrEmployeeDepartment').value = data.department || '';
      document.getElementById('hrEmployeeStartDate').value = data.startDate || localDate();
      document.getElementById('hrEmployeeSalary').value = data.salary || '1';
      document.getElementById('saveHrEmployee').click();
      return waitAndSelect(select, () => {
        const option = [...select.options].find(item => item.textContent.trim() === data.name.trim());
        return option?.value || '';
      });
    }
    return false;
  }

  function waitAndSelect(select, valueOrGetter) {
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const check = () => {
        const value = typeof valueOrGetter === 'function' ? valueOrGetter() : valueOrGetter;
        if (value && [...select.options].some(option => option.value === String(value))) {
          setSelected(select, value);
          resolve(true);
          return;
        }
        attempts += 1;
        if (attempts >= 40) {
          if (typeof valueOrGetter === 'string' && valueOrGetter) {
            setSelected(select, valueOrGetter);
            resolve(true);
            return;
          }
          reject(new Error('تم تنفيذ الإضافة لكن لم تظهر في قائمة الاختيار. راجع القائمة وحاول مرة أخرى.'));
          return;
        }
        setTimeout(check, 50);
      };
      check();
    });
  }

  function validateBeforeCreate(config, data) {
    const raw = localStorage.getItem(LEDGER_KEY);
    let db;
    try { db = ensureArrays(JSON.parse(raw || '{}')); }
    catch { throw new Error('تعذر قراءة بيانات البرنامج الحالية.'); }
    const name = normalize(data.name);
    if (config.kind === 'party') {
      if (!name) throw new Error('اكتب اسم العميل أو المورد.');
      if (db.parties.some(item => normalize(item.name) === name)) throw new Error('هذا العميل أو المورد مسجل بالفعل.');
    } else if (config.kind === 'product') {
      if (!String(data.sku || '').trim() || !name) throw new Error('أدخل كود الصنف واسمه.');
      if (db.products.some(item => normalize(item.sku) === normalize(data.sku))) throw new Error('كود الصنف مستخدم بالفعل.');
      if (db.products.some(item => normalize(item.name) === name)) throw new Error('اسم الصنف مسجل بالفعل؛ راجع الأصناف الحالية.');
    } else if (config.kind === 'warehouse') {
      if (!name) throw new Error('اكتب اسم المخزن.');
      if (db.warehouses.some(item => normalize(item.name) === name)) throw new Error('اسم المخزن مستخدم بالفعل.');
      activeBranchCode();
    } else if (config.kind === 'account') {
      if (!String(data.code || '').trim() || !name) throw new Error('أدخل كود الحساب واسمه.');
      if (db.accounts.some(item => item.code === String(data.code).trim())) throw new Error('كود الحساب مستخدم بالفعل.');
    } else if (config.kind === 'employee') {
      if (!name) throw new Error('اكتب اسم الموظف.');
      activeBranchCode();
      const branch = window.HesabatakBranchContext?.getActiveCode?.() || 'MAIN';
      if ((db.hrEmployees || []).some(item => normalize(item.name) === name && (item.branchCode || 'MAIN') === branch)) {
        throw new Error('يوجد موظف بهذا الاسم في الفرع الحالي.');
      }
    } else if (config.kind === 'treasury') {
      if (!name || !String(data.code || '').trim()) throw new Error('أدخل اسم الخزينة أو البنك وكود الحساب.');
      if (db.accounts.some(item => item.code === String(data.code).trim())) throw new Error('كود الحساب مستخدم بالفعل.');
    }
  }

  async function createRecord(config, data, select) {
    validateBeforeCreate(config, data);
    if (modalNativeAvailable(config.kind)) {
      await createWithNativeForm(config, data, select);
      return;
    }

    let selectedValue = '';
    const persisted = await persist((db, context) => {
      const branch = context && ['product', 'warehouse', 'employee'].includes(config.kind) ? activeBranchCode() : (context?.getActiveCode?.() || 'MAIN');
      if (config.kind === 'party') {
        const name = data.name.trim();
        const key = normalize(name);
        if (!name) throw new Error('اكتب اسم العميل أو المورد.');
        if (db.parties.some(item => normalize(item.name) === key)) throw new Error('يوجد عميل أو مورد بهذا الاسم بالفعل.');
        const kind = data.kind || config.partyKind || 'customer';
        if (!['customer', 'supplier', 'both'].includes(kind)) throw new Error('نوع الطرف غير صحيح.');
        db.parties.push({ name, kind, phone: data.phone || '' });
        selectedValue = select.id === 'crmTaskRelated' || select.id === 'crmInteractionRelated' ? 'party:' + name : name;
      } else if (config.kind === 'product') {
        const sku = data.sku.trim(), name = data.name.trim();
        if (!sku || !name) throw new Error('أدخل كود الصنف واسمه.');
        if (db.products.some(item => normalize(item.sku) === normalize(sku))) throw new Error('كود الصنف مستخدم بالفعل.');
        const price = Number(data.defaultPrice || 0), cost = Number(data.openingCost || 0), qty = Number(data.openingQty || 0);
        const priceMinor = Math.round(price * 100), costMinor = Math.round(cost * 100);
        if (!Number.isFinite(price) || price < 0 || !Number.isSafeInteger(priceMinor) ||
            !Number.isFinite(cost) || cost < 0 || !Number.isSafeInteger(costMinor) ||
            !Number.isFinite(qty) || qty < 0) throw new Error('راجع السعر والتكلفة والرصيد الافتتاحي.');
        let warehouseId = '';
        if (qty > 0) {
          const available = context?.visibleWarehouseList?.(db) || db.warehouses.filter(item => item.active !== false);
          warehouseId = document.getElementById('warehouse')?.value ||
            document.getElementById('productionWarehouse')?.value ||
            available[0]?.id || '';
          if (!warehouseId || !available.some(item => item.id === warehouseId)) {
            throw new Error('أضف مخزنًا للفرع أولًا أو اترك الرصيد الافتتاحي صفرًا.');
          }
        }
        const warehouseQty = qty > 0 ? { [warehouseId]: qty } : {};
        db.products.push({
          sku, name, unit: data.unit || 'قطعة', qty, costMinor, defaultPrice: price,
          branchCostMinor: { [branch]: costMinor }, warehouseQty
        });
        selectedValue = sku;
      } else if (config.kind === 'warehouse') {
        const name = data.name.trim();
        if (!name) throw new Error('اكتب اسم المخزن.');
        if (db.warehouses.some(item => normalize(item.name) === normalize(name) && item.branchCode === branch)) {
          throw new Error('يوجد مخزن بهذا الاسم في الفرع الحالي.');
        }
        const id = context?.nextScopedRecordId?.('WH', db.warehouses, 6) ||
          'WH-' + branch + '-' + String(db.warehouses.length + 1).padStart(6, '0');
        db.warehouses.push({ id, name, location: data.location || '', active: true, branchCode: branch });
        selectedValue = id;
      } else if (config.kind === 'account') {
        const code = data.code.trim(), name = data.name.trim(), type = data.type || config.accountType || 'asset';
        if (!code || !name) throw new Error('أدخل كود الحساب واسمه.');
        if (db.accounts.some(item => item.code === code)) throw new Error('كود الحساب مستخدم بالفعل.');
        if (!['asset','liability','equity','revenue','expense'].includes(type)) throw new Error('طبيعة الحساب غير صحيحة.');
        db.accounts.push({ code, name, type, active: true });
        selectedValue = code;
      } else if (config.kind === 'employee') {
        const name = data.name.trim(), salary = Number(data.salary || 1), salaryMinor = Math.round(salary * 100);
        if (!name) throw new Error('اكتب اسم الموظف.');
        if (!Number.isFinite(salary) || salary <= 0 || !Number.isSafeInteger(salaryMinor)) throw new Error('أدخل راتبًا شهريًا صحيحًا أكبر من صفر.');
        db.hrEmployees = db.hrEmployees || [];
        if (db.hrEmployees.some(item => normalize(item.name) === normalize(name) && (item.branchCode || branch) === branch)) throw new Error('يوجد موظف بهذا الاسم في الفرع الحالي.');
        const id = context?.nextScopedRecordId?.('HR', db.hrEmployees, 6) ||
          'HR-' + branch + '-' + String(db.hrEmployees.length + 1).padStart(6, '0');
        db.nextHrEmployee = Number.isSafeInteger(db.nextHrEmployee) ? db.nextHrEmployee + 1 : 2;
        db.hrEmployees.push({
          id, name, jobTitle: data.jobTitle || '', department: data.department || '',
          startDate: data.startDate || localDate(), monthlySalaryMinor: salaryMinor,
          active: true, createdAt: localDate(), branchCode: branch
        });
        selectedValue = id;
      } else if (config.kind === 'treasury') {
        const name = data.name.trim(), code = data.code.trim(), kind = data.treasuryKind || 'cash';
        if (!name || !code) throw new Error('أدخل اسم الحساب وكوده.');
        if (db.accounts.some(item => item.code === code)) throw new Error('كود الحساب مستخدم بالفعل في دليل الحسابات.');
        if (!['cash','bank'].includes(kind)) throw new Error('نوع الخزينة غير صحيح.');
        db.accounts.push({ code, name, type: 'asset', active: true });
        db.treasuryAccounts = db.treasuryAccounts || [];
        db.treasuryAccounts.push({ accountCode: code, kind, active: true });
        selectedValue = code;
      } else {
        throw new Error('نوع الإضافة غير مدعوم في هذه القائمة.');
      }
    });

    notifyStorage(persisted.next);
    const value = selectedValue;
    const optionText = config.kind === 'party' ? data.name :
      config.kind === 'product' ? data.name + ' (' + data.sku + ')' :
      config.kind === 'warehouse' ? data.name :
      config.kind === 'employee' ? data.name :
      config.kind === 'treasury' ? data.name : data.code + ' - ' + data.name;
    if (!value) throw new Error('تم الحفظ لكن لم يتم تحديد السجل الجديد.');
    const existing = [...select.options].find(option => option.value === value);
    if (!existing) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = optionText;
      select.appendChild(option);
    }
    setSelected(select, value);
    // A page renderer may rebuild dropdowns after the storage event.
    setTimeout(() => setSelected(select, value), 80);
    if (persisted.cloudMessage) window.alert(persisted.cloudMessage);
  }

  function init() {
    addStyles();
    scan(document);
    if (typeof MutationObserver === 'function' && document.body) {
      const observer = new MutationObserver(records => {
        for (const record of records) record.addedNodes.forEach(node => {
          if (node.nodeType === 1) scan(node);
        });
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();