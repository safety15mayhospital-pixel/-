(function () {
  'use strict';

  const SIMPLE_KEY = 'hesabatak_smart_v1';
  const LEDGER_KEY = 'hesabatak_double_entry_v1';
  const RANGE_START_FIELDS = new Set([
    'from',
    'statementFrom',
    'tbfrom',
    'glfrom',
    'stfrom',
    'incfrom',
    'branchCompareFrom'
  ]);

  // These controls create a new transaction/record, even when their visible
  // caption starts with "حفظ" or another verb.
  const CREATE_BUTTON_IDS = new Set([
    'saveDoc', 'addProduct', 'addWarehouse', 'saveTransfer', 'saveCount',
    'addParty', 'saveCrmLead', 'saveCrmTask', 'saveServiceTicket',
    'saveCrmInteraction', 'saveVoucher', 'addTreasury', 'saveTreasuryTransfer',
    'saveQuote', 'savePurchaseReq', 'saveSupplierQuote', 'savePurchaseOrder',
    'savePurchaseReceipt', 'saveReturn',
    'post', 'addaccount', 'saveFixedAsset', 'saveAssetDisposal',
    'saveHrEmployee', 'saveHrAttendance', 'generatePayroll', 'postPayrollRun',
    'openShift', 'addItem', 'checkout',
    'saveRecipe', 'saveProduction', 'saveFactoryCost', 'allocateFactoryCost',
    'setupBtn', 'cloudStaffCreate', 'cloudBranchCreate', 'addEmployee'
  ]);

  function localISODate(now) {
    const date = now instanceof Date ? now : new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return year + '-' + month + '-' + day;
  }

  function safeRead(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function validDate(value) {
    if (typeof value !== 'string') return '';
    const match = value.match(/^(\d{4}-\d{2}-\d{2})(?:$|T)/);
    if (!match) return '';
    const date = new Date(match[1] + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === match[1]
      ? match[1]
      : '';
  }

  function earliestDate(rows, fields) {
    const dates = [];
    if (!Array.isArray(rows)) return '';
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      for (const field of fields) {
        const date = validDate(row[field]);
        if (date) dates.push(date);
      }
    }
    dates.sort();
    return dates[0] || '';
  }

  const simple = safeRead(SIMPLE_KEY) || {};
  const ledger = safeRead(LEDGER_KEY) || {};
  const quickStart = earliestDate(simple.entries, ['date']);
  const ledgerStart = earliestDate(ledger.entries, ['date']);
  const businessRows = [
    ...(Array.isArray(ledger.entries) ? ledger.entries : []),
    ...(Array.isArray(ledger.documents) ? ledger.documents : []),
    ...(Array.isArray(ledger.vouchers) ? ledger.vouchers : []),
    ...(Array.isArray(ledger.returns) ? ledger.returns : []),
    ...(Array.isArray(ledger.purchaseReceipts) ? ledger.purchaseReceipts : []),
    ...(Array.isArray(ledger.purchaseOrders) ? ledger.purchaseOrders : []),
    ...(Array.isArray(ledger.salesOrders) ? ledger.salesOrders : []),
    ...(Array.isArray(ledger.quotations) ? ledger.quotations : []),
    ...(Array.isArray(ledger.purchaseRequisitions) ? ledger.purchaseRequisitions : []),
    ...(Array.isArray(ledger.supplierQuotes) ? ledger.supplierQuotes : []),
    ...(Array.isArray(ledger.crmLeads) ? ledger.crmLeads : []),
    ...(Array.isArray(ledger.crmTasks) ? ledger.crmTasks : []),
    ...(Array.isArray(ledger.serviceTickets) ? ledger.serviceTickets : []),
    ...(Array.isArray(ledger.crmInteractions) ? ledger.crmInteractions : []),
    ...(Array.isArray(ledger.transfers) ? ledger.transfers : []),
    ...(Array.isArray(ledger.stockCounts) ? ledger.stockCounts : [])
  ];
  const businessStart = earliestDate(businessRows, [
    'date', 'openedAt', 'createdAt', 'acquisitionDate', 'paymentDate'
  ]);
  const today = localISODate(new Date());
  const currentMonth = today.slice(0, 7);

  function defaultForDateInput(input) {
    if (input.value) return;
    if (RANGE_START_FIELDS.has(input.id)) {
      const first = input.id === 'from'
        ? quickStart
        : input.id === 'statementFrom'
          ? businessStart
          : ledgerStart || businessStart;
      input.value = first || today;
      input.dataset.afsDateDefault = 'first-event';
      return;
    }
    input.value = today;
    input.dataset.afsDateDefault = 'today';
  }

  function defaultForMonthInput(input) {
    if (!input.value) {
      input.value = currentMonth;
      input.dataset.afsDateDefault = 'current-month';
    }
  }

  function addPlusMark(element) {
    if (!element || element.dataset.afsPlusMarked === 'true') return;
    const caption = String(element.textContent || '').replace(/\s+/g, ' ').trim();
    if (!caption) return;

    // Buttons that already begin with + keep their original symbol.
    if (/^[+＋﹢]/u.test(caption)) {
      element.dataset.afsPlusMarked = 'true';
      return;
    }

    const mark = document.createElement('span');
    mark.className = 'afs-plus-mark';
    mark.textContent = '+';
    mark.setAttribute('aria-hidden', 'true');
    element.insertBefore(mark, element.firstChild);
    element.dataset.afsPlusMarked = 'true';
    if (element.tagName === 'H2' || element.tagName === 'H3' || element.tagName === 'H4') {
      element.classList.add('afs-addable-heading');
    } else {
      element.classList.add('afs-addable-action');
    }
  }

  function shouldMark(element) {
    const caption = String(element.textContent || '').replace(/\s+/g, ' ').trim();
    if (!caption) return false;
    const addVerb = /^(?:إضافة|اضافة|أضف|اضف|إنشاء|انشاء)(?:\s|$)/u;
    const createHeading = /^(?:إضافة|اضافة|إنشاء|انشاء|تسجيل)(?:\s|$)/u;

    if (element.tagName === 'BUTTON') {
      if (CREATE_BUTTON_IDS.has(element.id) || addVerb.test(caption)) return true;
      const formId = element.form && element.form.id;
      return element.type === 'submit' && (formId === 'entryForm' || formId === 'partyForm');
    }

    if (/^H[2-4]$/.test(element.tagName)) return createHeading.test(caption);

    if (element.tagName === 'A') {
      const href = element.getAttribute('href') || '';
      return /(?:صنف|عميل|مورد|فاتورة)\s+جديد/u.test(caption) ||
        (/جديد(?:ة)?$/u.test(caption) && /(?:products|parties|doc)/i.test(href));
    }
    return false;
  }

  function scan(root) {
    if (!root) return;
    const selector = 'input[type="date"],input[type="month"],button,a,h2,h3,h4';
    if (root.nodeType === 1 && root.matches(selector)) processElement(root);
    if (typeof root.querySelectorAll === 'function') {
      root.querySelectorAll(selector).forEach(processElement);
    }
  }

  function processElement(element) {
    if (element.matches('input[type="date"]')) defaultForDateInput(element);
    if (element.matches('input[type="month"]')) defaultForMonthInput(element);
    if (shouldMark(element)) addPlusMark(element);
  }

  function installStyles() {
    if (document.getElementById('afs-form-defaults-styles')) return;
    const style = document.createElement('style');
    style.id = 'afs-form-defaults-styles';
    style.textContent = [
      '.afs-plus-mark{display:inline-flex;align-items:center;justify-content:center;flex:0 0 20px;width:20px;height:20px;margin-inline-end:7px;border:1px solid #9ac9ee;border-radius:50%;background:#eaf5ff;color:#1268a8;font:800 16px/1 Arial,sans-serif;vertical-align:middle}',
      '.afs-addable-action{align-items:center;gap:5px}',
      '.afs-addable-heading{display:flex;align-items:center;gap:5px}',
      '.afs-addable-heading .afs-plus-mark{flex-basis:22px;width:22px;height:22px;font-size:17px}'
    ].join('');
    document.head.appendChild(style);
  }

  function init() {
    installStyles();
    scan(document);
    if (typeof MutationObserver === 'function' && document.body) {
      const observer = new MutationObserver(records => {
        for (const record of records) {
          record.addedNodes.forEach(node => {
            if (node.nodeType === 1) scan(node);
          });
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  window.HesabatakFormDefaults = Object.freeze({
    localISODate,
    earliestDate,
    firstQuickEventDate: quickStart,
    firstLedgerEventDate: ledgerStart,
    firstBusinessEventDate: businessStart
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();