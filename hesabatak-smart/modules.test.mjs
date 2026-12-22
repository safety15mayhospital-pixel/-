import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import worker, { validPayload, verifyLoginPassword, consumeAuthRateLimit, filterBranchScopedPayload, mergeBranchScopedPayload } from './cloud/src/worker.js';
import { splitLegacyLedger, mergeLegacyLedger, splitLegacyCompanyPayload, mergeLegacyCompanyPayload } from './module-data.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(resolve(root, name), 'utf8');

test('cloud module permissions UI uses the same session token key as team admin', () => {
  const team = read('team.html');
  const permissions = read('cloud-permissions.js');
  assert.ok(team.includes("TOKEN_KEY='hesabatak_cloud_token_v1'"));
  assert.ok(permissions.includes("sessionStorage.getItem('hesabatak_cloud_token_v1')"));
  assert.ok(!permissions.includes("hesabat_cloud_token_v1"), 'permission UI must not use a different session key');
});


test('all application pages share identical top navigation and expose available major modules', () => {
  const pages = ['index.html', 'accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html', 'guide.html'];
  const signatures = pages.map((page) => {
    const html = read(page);
    const menu = html.match(/<div class="mizan-menu"[^>]*>([\s\S]*?)<div class="mizan-toolbar"/);
    assert.ok(menu, 'missing top menu in ' + page);
    for (const href of ['accounting.html#assets', 'operations.html#crm', 'accounting.html#hr', 'team.html#cloudBranches']) {
      assert.ok(menu[1].includes('href="' + href + '"'), 'missing ' + href + ' in ' + page);
    }
    return [...menu[1].matchAll(/<summary>([\s\S]*?)<\/summary>/g)].map((m) => m[1]);
  });
  for (const signature of signatures.slice(1)) assert.deepEqual(signature, signatures[0], 'top menu labels must be identical on every page');
});

test('module directory shortcuts open the intended section rather than the first tab', () => {
  const html = read('modules.html');
  assert.match(html, /href="accounting\.html#balance"><b>ميزان المراجعة<\/b>/);
  assert.match(html, /href="operations\.html#products"><b>الأصناف والمخزون<\/b>/);
  assert.match(html, /href="accounting\.html#accounts"><b>دليل الحسابات والقيود<\/b>/);
  assert.match(html, /href="operations\.html#doc"><b>المبيعات والمشتريات<\/b>/);
});

test('home dashboard clearly labels the simple ledger as separate from the accounting ledger', () => {
  const html = read('index.html');
  assert.match(html, /الحركات السريعة في الرئيسية محفوظة محليًا/);
  assert.match(html, /ملخص الحركات السريعة/);
  assert.match(html, /هذه الحركات منفصلة عن دفتر القيود المحاسبية/);
});

test('legacy Jekyll workflow is disabled to prevent an unintended Pages deployment', () => {
  const workflow = readFileSync(resolve(root, '../.github/workflows/jekyll-gh-pages.yml'), 'utf8');
  assert.doesNotMatch(workflow, /push:/);
  assert.doesNotMatch(workflow, /deploy-pages@/);
});


test('home dashboard reads the posted accounting ledger and respects the active branch', () => {
  const html = read('index.html');
  assert.ok(html.includes("ACCOUNTING_KEY='hesabatak_double_entry_v1'"));
  assert.ok(html.includes('function renderAccountingDashboard()'));
  assert.ok(html.includes('HesabatakBranchContext?.isCurrent'));
  assert.ok(html.includes("event.key===ACCOUNTING_KEY"));
  assert.ok(html.includes("window.addEventListener('afs-branch-change',renderAccountingDashboard)"));
  for (const id of ['accountingRecent', 'accountingSummary', 'incomeTotal', 'expenseTotal', 'netTotal', 'entryCount']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing accounting dashboard element: ' + id);
  }
  assert.ok(html.includes('src="branch-context.js?v=20261222-inventory-value-2"'), 'home page must load the branch context');
});

test('branch-scoped treasury balances exclude entries from other branches', () => {
  const operations = read('operations.html');
  const source = operations.split('\n').find((line) => line.startsWith('function treasuryBalance('));
  assert.ok(source, 'treasury balance helper must exist');
  const db = { entries: [
    { id: 'A', status: 'posted', branchCode: 'NORTH', lines: [{ accountCode: '1110', debitMinor: 5000, creditMinor: 0 }] },
    { id: 'B', status: 'posted', branchCode: 'SOUTH', lines: [{ accountCode: '1110', debitMinor: 9000, creditMinor: 0 }] },
  ] };
  const window = { HesabatakBranchContext: { filter: (rows) => rows.filter((row) => row.branchCode === 'NORTH') } };
  const treasuryBalance = runInNewContext('(' + source + ')', { db, window });
  assert.equal(treasuryBalance('1110'), 5000);
});

test('pending purchase receipts are limited to the active branch', () => {
  const operations = read('operations.html');
  const source = operations.split('\n').find((line) => line.startsWith('function pendingPurchaseReceiptLines('));
  assert.ok(source, 'pending receipt helper must exist');
  const db = { purchaseReceipts: [
    { id: 'R-N', branchCode: 'NORTH', orderId: 'PO-1', items: [{ qty: 5, invoicedQty: 1, sku: 'N' }] },
    { id: 'R-S', branchCode: 'SOUTH', orderId: 'PO-1', items: [{ qty: 8, invoicedQty: 0, sku: 'S' }] },
  ] };
  const window = { HesabatakBranchContext: { filter: (rows) => rows.filter((row) => row.branchCode === 'NORTH') } };
  const pending = runInNewContext('(' + source + ')', { db, window, purchaseReceiptItemBilledQty: (item) => item.invoiceEntryId ? Number(item.qty || 0) : Number(item.invoicedQty || 0) });
  assert.deepEqual(JSON.parse(JSON.stringify(pending('PO-1'))).map((row) => row.sku), ['N']);
});

test('payroll and fixed-asset screens only read records belonging to the active branch', () => {
  const accounting = read('accounting.html');
  const source = accounting.split('\n').find((line) => line.startsWith('function hrUnpaidDays('));
  assert.ok(source, 'unpaid days helper must exist');
  const db = { hrAttendance: [
    { employeeId: 'HR-1', branchCode: 'NORTH', date: '2026-12-03', status: 'غائب' },
    { employeeId: 'HR-1', branchCode: 'SOUTH', date: '2026-12-04', status: 'غائب' },
  ] };
  const window = { HesabatakBranchContext: { filter: (rows) => rows.filter((row) => row.branchCode === 'NORTH') } };
  const unpaidDays = runInNewContext('(' + source + ')', { db, window });
  assert.equal(unpaidDays('HR-1', '2026-12'), 1);
  assert.ok(accounting.includes('HesabatakBranchContext.filter(db.hrEmployees).filter(x=>x.active&&x.startDate<=endDate)'));
  assert.ok(accounting.includes('HesabatakBranchContext.filter(db.payrollRuns).some(x=>x.month===month)'));
  assert.ok(accounting.includes("id='PAY-'+month.replace('-','')+'-'+window.HesabatakBranchContext.getActiveCode()"));
  assert.ok(accounting.includes("HesabatakBranchContext.filter(db.entries).filter(entry=>entry.status==='posted'"));
  assert.ok(accounting.includes('HesabatakBranchContext.filter(db.fixedAssetDepreciations).filter(row=>row.assetId===assetId)'));
});

test('purchase receipt, treasury transfer, and supplier quote lists use active-branch rows', () => {
  const operations = read('operations.html');
  assert.ok(operations.includes('const branchReceipts=window.HesabatakBranchContext.filter(db.purchaseReceipts)'));
  assert.ok(operations.includes('const branchTransfers=window.HesabatakBranchContext.filter(db.treasuryTransfers)'));
  assert.ok(operations.includes('const branchRequisitions=window.HesabatakBranchContext.filter(db.purchaseRequisitions),branchSupplierQuotes=window.HesabatakBranchContext.filter(db.supplierQuotes)'));
});

test('module directory links resolve to existing pages and section IDs', () => {
  const html = read('modules.html');
  const links = [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  const localLinks = links.filter((href) => !/^(?:https?:|mailto:|tel:|#)/i.test(href));
  assert.ok(localLinks.length >= 10, 'expected the module directory to expose its app sections');
  for (const href of localLinks) {
    const [file, fragment] = href.split('#');
    const target = resolve(root, file || 'index.html');
    assert.ok(existsSync(target), `missing linked page: ${file}`);
    if (fragment) {
      const targetHtml = readFileSync(target, 'utf8');
      assert.match(targetHtml, new RegExp(`\\bid=["']${fragment.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}["']`), `missing section #${fragment} in ${file}`);
    }
  }
});

test('quotations and sales orders are isolated in the sales cloud module and survive legacy round-trip', () => {
  const ledger = {
    accounts: [{ code: '1110', name: 'الصندوق', type: 'asset' }],
    entries: [],
    quotations: [{ id: 'Q-000001', ref: 'QT-1', party: 'عميل تجريبي', status: 'مقبول', items: [{ sku: 'A', qty: 2, unitPrice: 25 }] }],
    salesOrders: [{ id: 'SO-000001', quoteId: 'Q-000001', party: 'عميل تجريبي', status: 'مفتوح' }]
  };
  const split = splitLegacyLedger(ledger);
  assert.deepEqual(split.sales.quotations, ledger.quotations);
  assert.deepEqual(split.sales.salesOrders, ledger.salesOrders);
  assert.deepEqual(mergeLegacyLedger(split), ledger);
});

test('operations page exposes a guarded quotation-to-sales-order-to-invoice workflow', () => {
  const html = read('operations.html');
  for (const id of ['quotations','quoteParty','quoteDate','quoteExpiry','quoteItems','quoteDiscountPercent','saveQuote','quoteList','salesOrdersList']) {
    assert.ok(html.includes(`id="${id}"`), `missing quotation workflow element: ${id}`);
  }
  for (const token of ['function saveQuotation()', 'function createSalesOrderFromQuote(', 'function fillInvoiceFromSalesOrder(', "activeSalesOrderId", "sourceOrder.status='تم الفوترة'"]) {
    assert.ok(html.includes(token), `missing quotation workflow behavior: ${token}`);
  }
  assert.ok(html.includes('operations.html#quotations'), 'main operations menu must link to quotations');
  assert.ok(html.includes("document.getElementById('saveQuote').onclick=saveQuotation"), 'quotation form must be wired to its save action');
  assert.ok(html.includes('async function syncCloudMutation(beforeSnapshot,afterSnapshot)'), 'quotation writes must use the guarded cloud sync helper');
});

test('guide documents the quotation to sales invoice process', () => {
  const guide = read('guide.html');
  assert.ok(guide.includes('operations.html#quotations'));
  assert.ok(guide.includes('لا يخصم المخزون ولا ينشئ قيدًا محاسبيًا'));
  assert.ok(guide.includes('تجهيز فاتورة البيع'));
});

test('purchase orders and receipts are isolated in the purchases cloud module and survive legacy round-trip', () => {
  const ledger = {
    accounts: [{ code: '2150', name: 'بضاعة مستلمة غير مفوترة', type: 'liability' }],
    entries: [],
    purchaseOrders: [{ id: 'PO-000001', ref: 'PO-1', supplier: 'مورد تجريبي', items: [{ sku: 'A', qty: 5, receivedQty: 2 }] }],
    purchaseReceipts: [{ id: 'PRC-000001', orderId: 'PO-000001', items: [{ lineId: 'PRC-000001-L1', sku: 'A', qty: 4, invoicedQty: 1, invoiceEntryId: null, invoiceAllocations: [{ entryId: 'JE-000001', qty: 1, totalMinor: 2500 }] }] }]
  };
  const split = splitLegacyLedger(ledger);
  assert.deepEqual(split.purchases.purchaseOrders, ledger.purchaseOrders);
  assert.deepEqual(split.purchases.purchaseReceipts, ledger.purchaseReceipts);
  assert.deepEqual(mergeLegacyLedger(split), ledger);
});

test('internal purchase requisitions and supplier quotations stay in the purchases cloud module', () => {
  const ledger = {
    accounts: [],
    entries: [],
    purchaseRequisitions: [{ id: 'REQ-000001', ref: 'REQ-1', requester: 'مدير المخزن', status: 'معتمد', items: [{ sku: 'A', qty: 4 }] }],
    supplierQuotes: [{ id: 'SQ-000001', requisitionId: 'REQ-000001', supplier: 'مورد أ', totalMinor: 12000, status: 'مستلم' }],
    purchaseOrders: [{ id: 'PO-000001', supplierQuoteId: 'SQ-000001', sourceRequisitionId: 'REQ-000001' }]
  };
  const split = splitLegacyLedger(ledger);
  assert.deepEqual(split.purchases.purchaseRequisitions, ledger.purchaseRequisitions);
  assert.deepEqual(split.purchases.supplierQuotes, ledger.supplierQuotes);
  assert.deepEqual(split.purchases.purchaseOrders, ledger.purchaseOrders);
  assert.deepEqual(mergeLegacyLedger(split), ledger);
});

test('operations page provides internal purchase requests, supplier quotes, comparison and quote-to-order conversion', () => {
  const html = read('operations.html');
  for (const id of ['purchaseReqRequester','purchaseReqDepartment','purchaseReqDate','purchaseReqNeededBy','purchaseReqPriority','purchaseReqWarehouse','purchaseReqItems','savePurchaseReq','purchaseRequisitionsList','purchaseQuoteRequisition','purchaseQuoteSupplier','purchaseQuoteRef','purchaseQuoteDate','purchaseQuoteExpiry','purchaseQuoteLeadDays','purchaseQuotePaymentTerms','purchaseQuoteItems','saveSupplierQuote','supplierQuotesList','purchaseQuoteComparison']) {
    assert.ok(html.includes(`id="${id}"`), `missing sourcing workflow element: ${id}`);
  }
  for (const token of ['async function savePurchaseRequisition()', 'async function approvePurchaseRequisition(', 'async function savePurchaseSupplierQuotation()', 'async function createPurchaseOrderFromSupplierQuote(', 'req.status!==\'معتمد\'', 'quote.validUntil<localISODate()', 'quote.status=\'مختار\'', 'req.purchaseOrderId=orderId', 'syncCloudMutation(before,db)']) {
    assert.ok(html.includes(token), `missing sourcing workflow behavior: ${token}`);
  }
  assert.ok(html.includes('المقارنة على أساس إجمالي الأصناف المطلوبة بنفس الكميات'), 'supplier comparison basis must be explicit');
});

test('guide explains the internal requisition and supplier quotation comparison limits', () => {
  const guide = read('guide.html');
  assert.ok(guide.includes('طلب شراء داخلي'));
  assert.ok(guide.includes('مقارنة عروض الموردين'));
  assert.ok(guide.includes('سجّل كل عرض تستلمه'));
  assert.ok(guide.includes('لا يرسل طلبات الأسعار إلكترونيًا'));
});

test('operations page provides guarded purchase orders, partial receipts and matched supplier invoices', () => {
  const html = read('operations.html');
  for (const id of ['purchases','purchaseOrderSupplier','purchaseOrderDate','purchaseOrderExpected','purchaseOrderWarehouse','purchaseOrderRef','purchaseOrderItems','savePurchaseOrder','purchaseOrdersList','purchaseReceiptEditor','purchaseReceiptsList']) {
    assert.ok(html.includes(`id="${id}"`), `missing purchase workflow element: ${id}`);
  }
  for (const token of ['async function savePurchaseOrder()', 'async function approvePurchaseOrder(', 'async function savePurchaseReceipt()', 'function fillInvoiceFromPurchaseOrder(', "accountCode:'2150'", "sourcePurchaseOrder?'2150':'1140'", 'purchaseOrderId:activePurchaseOrderId', 'pendingPurchaseReceiptLines(sourcePurchaseOrder.id)', 'stock was posted once when the goods receipt was recorded', "invoiceWarehouse').value!==sourcePurchaseOrder.warehouseId", "date<order.date"]) {
    assert.ok(html.includes(token), `missing purchase workflow behavior: ${token}`);
  }
  assert.ok(html.includes('operations.html#purchases'), 'main operations menu must link to purchase orders');
  for (const token of ['function purchaseReceiptItemBilledQty(', 'function purchaseReceiptInvoiceStatus(', 'remainingQty', 'invoiceAllocations.push(', 'item.qty<=available+1e-9', 'purchaseReceiptInvoiceStatus(receipt)']) {
    assert.ok(html.includes(token), `missing partial supplier invoicing behavior: ${token}`);
  }
});

test('guide documents the purchase order, receipt and supplier invoice controls', () => {
  const guide = read('guide.html');
  assert.ok(guide.includes('operations.html#purchases'));
  assert.ok(guide.includes('عند وصول البضاعة'));
  assert.ok(guide.includes('بضاعة مستلمة غير مفوترة'));
  assert.ok(guide.includes('ولا تُضاف الكمية للمخزون مرة ثانية'));
});

test('CRM leads, tasks, service tickets and interaction history are isolated in the parties module', () => {
  const ledger = {
    accounts: [],
    entries: [],
    parties: [{ name: 'عميل تجريبي', kind: 'customer', phone: '01000000000' }],
    crmLeads: [{ id: 'LEAD-000001', name: 'فرصة تجريبية', stage: 'تفاوض', estimatedValueMinor: 125000 }],
    crmTasks: [{ id: 'TASK-000001', title: 'اتصال بالعميل', status: 'مفتوحة' }],
    serviceTickets: [{ id: 'SRV-000001', customerName: 'عميل تجريبي', status: 'جديد' }],
    crmInteractions: [{ id: 'ACT-000001', relatedName: 'فرصة تجريبية', summary: 'تم التواصل' }]
  };
  const split = splitLegacyLedger(ledger);
  for (const field of ['crmLeads','crmTasks','serviceTickets','crmInteractions']) {
    assert.deepEqual(split.parties[field], ledger[field]);
  }
  assert.deepEqual(mergeLegacyLedger(split), ledger);
});

test('operations page provides CRM pipeline, scheduled tasks, customer interactions and after-sales tickets', () => {
  const html = read('operations.html');
  for (const id of ['crm','crmLeadName','crmLeadPhone','crmLeadService','crmLeadStage','crmLeadNextFollowUp','saveCrmLead','crmLeadsList','crmTaskRelated','crmTaskTitle','crmTaskDate','saveCrmTask','crmTasksList','serviceTicketCustomer','serviceTicketIssue','saveServiceTicket','serviceTicketsList','crmInteractionRelated','crmInteractionSummary','saveCrmInteraction','crmInteractionsList']) {
    assert.ok(html.includes(`id="${id}"`), `missing CRM workflow element: ${id}`);
  }
  for (const token of ['function renderCRMWorkspace()', 'async function saveCrmLead()', 'async function saveCrmTask()', 'async function saveServiceTicket()', 'async function saveCrmInteraction()', 'async function convertCrmLead(', 'async function completeCrmTask(', 'async function syncCloudMutation(beforeSnapshot,afterSnapshot)']) {
    assert.ok(html.includes(token), `missing CRM workflow behavior: ${token}`);
  }
  const adapter = read('module-data.mjs');
  for (const field of ['crmLeads','crmTasks','serviceTickets','crmInteractions']) {
    assert.ok(adapter.includes(`${field}:"parties"`), `${field} must sync through the customer module`);
  }
  assert.ok(html.includes('operations.html#crm') || html.includes('data-v="crm"'), 'CRM navigation must be available');
});

test('guide documents CRM pipeline, customer follow-up and after-sales tickets', () => {
  const guide = read('guide.html');
  assert.ok(guide.includes('operations.html#crm'));
  assert.ok(guide.includes('فرص البيع'));
  assert.ok(guide.includes('بلاغ صيانة أو ضمان'));
  assert.ok(guide.includes('تحويل الفرصة إلى عميل'));
  const modules = read('modules.html');
  assert.ok(modules.includes('operations.html#crm'), 'module directory must link to CRM');
});

test('HR employees, attendance and payroll runs stay in the accounting cloud module and survive legacy round-trip', () => {
  const ledger = {
    accounts: [{ code: '2130', name: 'رواتب مستحقة', type: 'liability' }],
    entries: [],
    hrEmployees: [{ id: 'HR-000001', name: 'موظف تجريبي', monthlySalaryMinor: 1200000 }],
    hrAttendance: [{ id: 'ATT-HR-000001-2026-12-01', employeeId: 'HR-000001', date: '2026-12-01', status: 'حاضر' }],
    payrollRuns: [{ id: 'PAY-202612', month: '2026-12', status: 'مسودة', items: [{ employeeId: 'HR-000001', baseSalaryMinor: 1200000 }] }]
  };
  const split = splitLegacyLedger(ledger);
  for (const field of ['hrEmployees','hrAttendance','payrollRuns']) {
    assert.deepEqual(split.accounting[field], ledger[field]);
  }
  assert.deepEqual(mergeLegacyLedger(split), ledger);
});

test('payroll prorates mid-month hires on a 30-day basis and caps unpaid absence at eligible days', () => {
  const html = read('accounting.html');
  const start = html.indexOf('function hrSalaryEligibleDays(');
  const end = html.indexOf('\nfunction hrUnpaidDays(', start);
  assert.ok(start >= 0 && end > start, 'salary eligibility helper must exist');
  const helperSource = html.slice(start, end);
  const getDays = new Function('hrMonthEnd', helperSource + '; return hrSalaryEligibleDays;')((month) => {
    const [year, mon] = month.split('-').map(Number);
    return month + '-' + String(new Date(year, mon, 0).getDate()).padStart(2, '0');
  });
  assert.equal(getDays({ startDate: '2026-12-01' }, '2026-12'), 30);
  assert.equal(getDays({ startDate: '2026-12-15' }, '2026-12'), 16);
  assert.equal(getDays({ startDate: '2026-12-31' }, '2026-12'), 1);
  const generation = html.slice(html.indexOf('async function generatePayroll()'), html.indexOf('async function savePayrollItem('));
  assert.ok(generation.includes('salaryDays=hrSalaryEligibleDays(employee,month)'));
  assert.ok(generation.includes('baseSalaryMinor=Math.round(employee.monthlySalaryMinor*salaryDays/30)'));
  assert.ok(generation.includes('chargedUnpaidDays=Math.min(unpaidDays,salaryDays)'));
});
test('accounting page provides attendance, payroll posting and payment with duplicate-period and status guards', () => {
  const html = read('accounting.html');
  for (const id of ['hr','hrEmployeeName','hrEmployeeSalary','saveHrEmployee','hrAttendanceEmployee','hrAttendanceDate','hrAttendanceStatus','saveHrAttendance','payrollMonth','generatePayroll','payrollRunDetails','postPayrollRun','payPayrollRun']) {
    assert.ok(html.includes(`id="${id}"`), `missing HR/payroll element: ${id}`);
  }
  for (const token of ['function renderHRWorkspace()', 'async function saveHrEmployee()', 'async function saveHrAttendance()', 'async function generatePayroll()', 'async function postPayrollRun()', 'async function payPayrollRun()', "window.HesabatakBranchContext.filter(db.payrollRuns).some(x=>x.month===month)", "accountCode:'2130'", "accountCode:'5220'"]) {
    assert.ok(html.includes(token), `missing HR/payroll behavior: ${token}`);
  }
  const adapter = read('module-data.mjs');
  for (const field of ['hrEmployees','hrAttendance','payrollRuns']) {
    assert.ok(adapter.includes(`${field}:"accounting"`), `${field} must sync through accounting module`);
  }
});

test('payroll provides an employee-specific printable payslip with journal references', () => {
  const html = read('accounting.html');
  for (const id of ['payrollSlipPanel','payrollRunDetails']) {
    assert.ok(html.includes(`id="${id}"`), `missing payslip element: ${id}`);
  }
  for (const token of ['function renderPayrollSlip(', 'data-payroll-slip=', 'مفردات مرتب', 'الراتب الشهري التعاقدي', 'الأساسي المستحق عن الشهر', 'run.postedEntryId', 'run.paidEntryId', 'window.print()', '@media print', '#payrollSlipPanel']) {
    assert.ok(html.includes(token), `missing payslip behavior: ${token}`);
  }
});

test('guide documents HR attendance and the basic payroll approval and payment sequence', () => {
  const guide = read('guide.html');
  assert.ok(guide.includes('accounting.html#hr'));
  assert.ok(guide.includes('الحضور والانصراف'));
  assert.ok(guide.includes('مسير الرواتب'));
  assert.ok(guide.includes('التأمينات الاجتماعية'));
});

test('shared branch context loads the signed-in tenant branch list and scopes new records by active branch', async () => {
  const local = new Map([['afs_active_branch_v1:tenant-branch-context:user-tenant-branch-context', 'NORTH']]);
  const session = new Map([['hesabatak_cloud_token_v1', tenantTestToken('tenant-branch-context')]]);
  const events = [];
  const document = {
    readyState: 'loading',
    addEventListener() {},
    getElementById() { return null; },
    querySelector() { return null; },
  };
  const window = {
    dispatchEvent(event) { events.push(event); },
    addEventListener() {},
  };
  let captured;
  const context = {
    window,
    document,
    URL,
    atob,
    CustomEvent: class CustomEvent {
      constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
    },
    sessionStorage: {
      getItem(key) { return session.has(key) ? session.get(key) : null; },
      setItem(key, value) { session.set(key, String(value)); },
      removeItem(key) { session.delete(key); },
    },
    localStorage: {
      getItem(key) { return local.has(key) ? local.get(key) : null; },
      setItem(key, value) { local.set(key, String(value)); },
      removeItem(key) { local.delete(key); },
    },
    fetch: async (url, options) => {
      captured = { url, options };
      return {
        ok: true,
        json: async () => ({
          branches: [
            { id: 'branch-main', code: 'MAIN', name: 'الرئيسي', is_main: 1, is_active: 1 },
            { id: 'branch-north', code: 'NORTH', name: 'الشمال', is_main: 0, is_active: 1 },
            { id: 'branch-paused', code: 'PAUSED', name: 'موقوف', is_main: 0, is_active: 0 },
          ],
        }),
      };
    },
  };
  runInNewContext(read('branch-context.js'), context);
  const branches = window.HesabatakBranchContext;
  assert.ok(branches, 'branch context API must be exposed');
  const refreshed = await branches.refresh();
  assert.equal(refreshed.ok, true);
  assert.equal(captured.url, 'https://hesabatak-smart-db.safety15mayhospital.workers.dev/api/branches');
  assert.equal(captured.options.headers.Authorization, 'Bearer ' + session.get('hesabatak_cloud_token_v1'));
  assert.equal(branches.getActiveCode(), 'NORTH', 'saved branch choice must be restored after tenant branch refresh');
  assert.ok(events.some(event => event.type === 'afs-branch-change' && event.detail.code === 'NORTH'));
  assert.equal(branches.setActive('PAUSED'), false, 'inactive branches cannot be selected');

  const db = {
    entries: [{ id: 'JE-OLD' }],
    documents: [{ id: 'INV-OLD' }],
    warehouses: [
      { id: 'WH-MAIN', name: 'المخزن الرئيسي', active: true },
      { id: 'WH-NORTH', name: 'مخزن الشمال', branchCode: 'NORTH', active: true },
    ],
  };
  branches.bindDatabase(db);
  db.entries.push({ id: 'JE-NORTH' });
  db.documents.push({ id: 'INV-NORTH' });
  db.warehouses.push({ id: 'WH-NORTH-2', name: 'مخزن شمال إضافي', active: true });
  branches.prepareSave(db);

  assert.equal(db.entries[0].branchCode, 'MAIN', 'legacy entries must remain in the main branch');
  assert.equal(db.documents[0].branchCode, 'MAIN', 'legacy invoices must remain in the main branch');
  assert.equal(db.entries[1].branchCode, 'NORTH', 'new entries inherit the active branch');
  assert.equal(db.documents[1].branchCode, 'NORTH', 'new invoices inherit the active branch');
  assert.equal(db.warehouses[2].branchCode, 'NORTH', 'new warehouses inherit the active branch');
  assert.deepEqual(branches.filter(db.entries).map(entry => entry.id), ['JE-NORTH']);
  assert.deepEqual(branches.visibleWarehouseList(db).map(warehouse => warehouse.id), ['WH-NORTH', 'WH-NORTH-2']);
  assert.equal(branches.branchQty({ warehouseQty: { 'WH-MAIN': 50, 'WH-NORTH': 8, 'WH-NORTH-2': 4 } }, db), 12);

  const priced = {
    sku: 'COSTED', qty: 14, costMinor: 1429,
    warehouseQty: { 'WH-MAIN': 10, 'WH-NORTH': 4 },
    branchCostMinor: { MAIN: 1000, NORTH: 2500 },
  };
  db.products = [priced];
  branches.bindDatabase(db);
  assert.equal(branches.getWarehouseCostMinor(priced, db, 'WH-MAIN'), 1000);
  assert.equal(branches.getWarehouseCostMinor(priced, db, 'WH-NORTH'), 2500);
  assert.equal(branches.getActiveCostMinor(priced, db), 2500, 'active branch cost must not use the company average');

  const receivedCost = branches.receiveInventory(priced, db, 'WH-NORTH', 2, 8000);
  assert.equal(receivedCost, 3000, 'branch receipt recalculates a weighted average from that branch only');
  assert.equal(priced.qty, 16);
  assert.equal(priced.costMinor, 1750, 'legacy company cost remains the weighted average across all branch stock');

  const transfer = branches.transferInventory(priced, db, 'WH-NORTH', 'WH-MAIN', 1);
  assert.equal(transfer.unitCostMinor, 3000);
  assert.equal(transfer.sourceBranchCode, 'NORTH');
  assert.equal(transfer.targetBranchCode, 'MAIN');
  assert.equal(priced.warehouseQty['WH-MAIN'], 11);
  assert.equal(priced.warehouseQty['WH-NORTH'], 5);
  assert.equal(priced.branchCostMinor.MAIN, 1182, 'cross-branch transfer carries source cost into the destination branch average');
  assert.equal(priced.branchCostMinor.NORTH, 3000, 'source branch average remains stable after quantity leaves');
  assert.equal(priced.costMinor, 1750);

  assert.equal(branches.addBranchCostValue(priced, db, 'NORTH', 1000), 3200);
  assert.equal(branches.setBranchCostMinor(priced, db, 'NORTH', 3400), 3400);
  assert.equal(branches.getActiveCostMinor(priced, db), 3400);

  branches.recordSaved(db);
  assert.equal(branches.setActive('MAIN'), true);
  assert.deepEqual(branches.filter(db.entries).map(entry => entry.id), ['JE-OLD']);
  assert.equal(local.get('afs_active_branch_v1:tenant-branch-context:user-tenant-branch-context'), 'MAIN');
});

test('branch context reconnects after offline startup and keeps legacy data in MAIN', async () => {
  const local = new Map([['afs_active_branch_v1:tenant-offline-reconnect:user-tenant-offline-reconnect', 'NORTH']]);
  const session = new Map();
  const document = { readyState: 'loading', addEventListener() {}, getElementById() { return null; }, querySelector() { return null; } };
  const window = { dispatchEvent() {}, addEventListener() {} };
  let online = false;
  const context = {
    window, document, URL, atob, CustomEvent: class CustomEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } },
    sessionStorage: { getItem: key => session.get(key) || null, setItem: (key, value) => session.set(key, String(value)) },
    localStorage: { getItem: key => local.has(key) ? local.get(key) : null, setItem: (key, value) => local.set(key, String(value)) },
    fetch: async () => {
      if (!online) throw new Error('offline');
      return { ok: true, json: async () => ({ branches: [
        { id: 'branch-main', code: 'MAIN', name: 'الرئيسي', is_main: 1, is_active: 1 },
        { id: 'branch-north', code: 'NORTH', name: 'الشمال', is_main: 0, is_active: 1 },
      ] }) };
    },
  };
  runInNewContext(read('branch-context.js'), context);
  const branches = window.HesabatakBranchContext;
  const first = await branches.refresh();
  assert.equal(first.reason, 'offline');
  session.set('hesabatak_cloud_token_v1', tenantTestToken('tenant-offline-reconnect'));
  online = true;
  const reconnected = await branches.refresh();
  assert.equal(reconnected.ok, true, 'a later login must trigger a fresh branch fetch after offline startup');
  assert.equal(branches.getActiveCode(), 'NORTH');
  const db = { entries: [{ id: 'JE-LEGACY' }] };
  branches.bindDatabase(db);
  db.entries.push({ id: 'JE-NEW' });
  branches.prepareSave(db);
  assert.deepEqual(db.entries.map(entry => entry.branchCode), ['MAIN', 'NORTH']);
});

test('company owner can view every branch together in read-only aggregate mode', async () => {
  const local = new Map();
  const session = new Map([['hesabatak_cloud_token_v1', tenantTestToken('tenant-owner-all-branches')]]);
  const document = { readyState: 'loading', addEventListener() {}, getElementById() { return null; }, querySelector() { return null; } };
  const window = { dispatchEvent() {}, addEventListener() {} };
  const context = {
    window, document, URL, atob,
    CustomEvent: class CustomEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } },
    sessionStorage: { getItem: key => session.get(key) || null, setItem: (key, value) => session.set(key, String(value)) },
    localStorage: { getItem: key => local.has(key) ? local.get(key) : null, setItem: (key, value) => local.set(key, String(value)) },
    fetch: async () => ({ ok: true, json: async () => ({ isOwner: true, branches: [
      { id: 'branch-main', code: 'MAIN', name: 'الرئيسي', is_main: 1, is_active: 1 },
      { id: 'branch-north', code: 'NORTH', name: 'الشمال', is_main: 0, is_active: 1 },
    ] }) }),
  };
  runInNewContext(read('branch-context.js'), context);
  const branches = window.HesabatakBranchContext;
  assert.equal((await branches.refresh()).ok, true);
  assert.equal(branches.setActive('ALL'), true);
  assert.equal(branches.getActiveCode(), 'ALL');
  const db = {
    accounts: [
      { code: '1110', name: 'نقدية', type: 'asset' },
      { code: '4100', name: 'إيرادات', type: 'revenue' },
      { code: '5200', name: 'مصروفات', type: 'expense' },
    ],
    entries: [
      { id: 'JE-MAIN-PRIOR', branchCode: 'MAIN', status: 'posted', date: '2026-11-30', lines: [{ accountCode: '1110', debitMinor: 20000, creditMinor: 0 }, { accountCode: '4100', debitMinor: 0, creditMinor: 20000 }] },
      { id: 'JE-MAIN-REV', branchCode: 'MAIN', status: 'posted', date: '2026-12-10', lines: [{ accountCode: '1110', debitMinor: 10000, creditMinor: 0 }, { accountCode: '4100', debitMinor: 0, creditMinor: 10000 }] },
      { id: 'JE-MAIN-EXP', branchCode: 'MAIN', status: 'posted', date: '2026-12-11', lines: [{ accountCode: '5200', debitMinor: 4000, creditMinor: 0 }, { accountCode: '1110', debitMinor: 0, creditMinor: 4000 }] },
      { id: 'JE-NORTH-REV', branchCode: 'NORTH', status: 'posted', date: '2026-12-10', lines: [{ accountCode: '1110', debitMinor: 5000, creditMinor: 0 }, { accountCode: '4100', debitMinor: 0, creditMinor: 5000 }] },
      { id: 'JE-NORTH-EXP', branchCode: 'NORTH', status: 'posted', date: '2026-12-11', lines: [{ accountCode: '5200', debitMinor: 1000, creditMinor: 0 }, { accountCode: '1110', debitMinor: 0, creditMinor: 1000 }] },
      { id: 'JE-DRAFT', branchCode: 'MAIN', status: 'draft', date: '2026-12-11', lines: [{ accountCode: '1110', debitMinor: 900000, creditMinor: 0 }] },
    ],
    warehouses: [
      { id: 'WH-MAIN', branchCode: 'MAIN', active: true },
      { id: 'WH-NORTH', branchCode: 'NORTH', active: true },
    ],
    products: [{ sku: 'A', qty: 14, warehouseQty: { 'WH-MAIN': 10, 'WH-NORTH': 4 } }],
  };
  branches.bindDatabase(db);
  assert.deepEqual(branches.filter(db.entries).map(row => row.id), ['JE-MAIN-PRIOR', 'JE-MAIN-REV', 'JE-MAIN-EXP', 'JE-NORTH-REV', 'JE-NORTH-EXP', 'JE-DRAFT']);
  assert.deepEqual(branches.visibleWarehouseList(db).map(row => row.id), ['WH-MAIN', 'WH-NORTH']);
  assert.equal(branches.branchQty(db.products[0], db), 14);
  const comparison = branches.summarizeBranches(db, '2026-12-01', '2026-12-31');
  assert.deepEqual(comparison.branches.map(row => row.code), ['MAIN', 'NORTH']);
  assert.equal(comparison.branches[0].entries, 2);
  assert.equal(comparison.branches[0].revenueMinor, 10000);
  assert.equal(comparison.branches[0].expenseMinor, 4000);
  assert.equal(comparison.branches[0].profitMinor, 6000);
  assert.equal(comparison.branches[0].assetsMinor, 26000, 'balance sheet assets include opening history before the selected P&L period');
  assert.equal(comparison.branches[0].accumulatedProfitMinor, 26000);
  assert.equal(comparison.branches[0].balanceDifferenceMinor, 0);
  assert.equal(comparison.branches[1].profitMinor, 4000);
  assert.equal(comparison.totals.entries, 4, 'draft entries must not be included');
  assert.equal(comparison.totals.revenueMinor, 15000);
  assert.equal(comparison.totals.expenseMinor, 5000);
  assert.equal(comparison.totals.profitMinor, 10000);
  assert.equal(comparison.totals.assetsMinor, 30000);
  assert.equal(comparison.totals.accumulatedProfitMinor, 30000);
  assert.equal(comparison.totals.balanceDifferenceMinor, 0);
  branches.prepareSave(db);
  db.entries[0].description = 'forbidden edit';
  assert.throws(() => branches.prepareSave(db), /عرض كل الفروع مخصص للقراءة فقط/);
  assert.equal(branches.setActive('NORTH'), true);
  assert.equal(branches.getActiveCode(), 'NORTH');
});

test('employee branch context accepts a secondary branch without requiring MAIN and isolates user caches', async () => {
  const local = new Map([['afs_active_branch_v1:tenant-secondary:user-tenant-secondary', 'NORTH']]);
  const session = new Map([['hesabatak_cloud_token_v1', tenantTestToken('tenant-secondary')]]);
  const document = { readyState: 'loading', addEventListener() {}, getElementById() { return null; }, querySelector() { return null; } };
  const window = { dispatchEvent() {}, addEventListener() {} };
  const context = {
    window, document, URL, atob, CustomEvent: class CustomEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } },
    sessionStorage: { getItem: key => session.get(key) || null, setItem: (key, value) => session.set(key, String(value)) },
    localStorage: { getItem: key => local.has(key) ? local.get(key) : null, setItem: (key, value) => local.set(key, String(value)) },
    fetch: async () => ({ ok: true, json: async () => ({ branches: [
      { id: 'branch-north', code: 'NORTH', name: 'الشمال', is_active: 1 },
    ] }) }),
  };
  runInNewContext(read('branch-context.js'), context);
  const branchContext = window.HesabatakBranchContext;
  const refreshed = await branchContext.refresh();
  assert.equal(refreshed.ok, true);
  assert.equal(branchContext.getActiveCode(), 'NORTH');
  assert.equal(branchContext.setActive('MAIN'), false, 'an unassigned main branch cannot be selected');
  assert.equal(branchContext.setActive('ALL'), false, 'employees must not see the company aggregate branch option');

  const db = { entries: [{ id: 'JE-MAIN' }] };
  branchContext.bindDatabase(db);
  db.entries.push({ id: 'JE-NORTH' });
  branchContext.prepareSave(db);
  assert.deepEqual(db.entries.map(entry => entry.branchCode), ['MAIN', 'NORTH']);
  assert.deepEqual(branchContext.filter(db.entries).map(entry => entry.id), ['JE-NORTH']);

  const otherSession = new Map([['hesabatak_cloud_token_v1', tenantTestToken('tenant-secondary-other-user')]]);
  const otherLocal = new Map();
  const otherContext = {
    window: { dispatchEvent() {}, addEventListener() {} }, document, URL, atob,
    CustomEvent: class CustomEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } },
    sessionStorage: { getItem: key => otherSession.get(key) || null },
    localStorage: { getItem: key => otherLocal.has(key) ? otherLocal.get(key) : null, setItem: (key, value) => otherLocal.set(key, String(value)) },
    fetch: async () => ({ ok: true, json: async () => ({ branches: [{ id: 'branch-main', code: 'MAIN', name: 'الرئيسي', is_active: 1 }] }) }),
  };
  runInNewContext(read('branch-context.js'), otherContext);
  assert.equal((await otherContext.window.HesabatakBranchContext.refresh()).ok, true);
  assert.notEqual(local.get('afs_branch_cache_v1:tenant-secondary:user-tenant-secondary'), otherLocal.get('afs_branch_cache_v1:tenant-secondary:user-tenant-secondary'));
});

test('employee branch assignment API is owner-only and stores only active branches inside the company', async () => {
  const tenantId = 'tenant-branch-assignment-api';
  const employeeId = '22222222-2222-4222-8222-222222222222';
  const branchRows = [
    { id: '11111111-1111-4111-8111-111111111111', code: 'MAIN', name: 'الرئيسي', is_main: 1, is_active: 1 },
    { id: '33333333-3333-4333-8333-333333333333', code: 'NORTH', name: 'الشمال', is_main: 0, is_active: 1 },
    { id: '44444444-4444-4444-8444-444444444444', code: 'SOUTH', name: 'الجنوب', is_main: 0, is_active: 1 },
    { id: '55555555-5555-4555-8555-555555555555', code: 'PAUSED', name: 'متوقف', is_main: 0, is_active: 0 },
  ];
  const db = moduleCloudDb({ tenantId, role: 'owner', employeeId, employeeRole: 'accountant', branchRows, assignedBranchIds: [branchRows[0].id] });
  const ownerToken = await testCloudToken('owner-branch-assignment', tenantId);
  const headers = { Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json' };
  const getPath = 'https://cloud.example/api/users/' + employeeId + '/branches';

  const before = await worker.fetch(new Request(getPath, { headers }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(before.status, 200);
  assert.deepEqual((await before.json()).branchIds, [branchRows[0].id]);

  const update = await worker.fetch(new Request(getPath, {
    method: 'PUT', headers, body: JSON.stringify({ branchIds: [branchRows[1].id, branchRows[2].id] }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(update.status, 200);
  assert.deepEqual(db.assignments, new Set([branchRows[1].id, branchRows[2].id]));

  const after = await worker.fetch(new Request(getPath, { headers }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.deepEqual((await after.json()).branchIds, [branchRows[1].id, branchRows[2].id]);

  const invalid = await worker.fetch(new Request(getPath, {
    method: 'PUT', headers, body: JSON.stringify({ branchIds: [branchRows[3].id] }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(invalid.status, 400, 'inactive branches cannot be assigned');
  const empty = await worker.fetch(new Request(getPath, {
    method: 'PUT', headers, body: JSON.stringify({ branchIds: [] }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(empty.status, 400, 'employees must always retain at least one active branch');

  const staffDb = moduleCloudDb({ tenantId, role: 'accountant', employeeId, employeeRole: 'accountant', branchRows, assignedBranchIds: [branchRows[1].id] });
  const staffToken = await testCloudToken(employeeId, tenantId);
  const staffHeaders = { Authorization: 'Bearer ' + staffToken, 'Content-Type': 'application/json' };
  const ownBranchList = await worker.fetch(new Request('https://cloud.example/api/branches', { headers: staffHeaders }), { DB: staffDb, SESSION_SECRET: 'test-secret' });
  assert.deepEqual((await ownBranchList.json()).branches.map(row => row.code), ['NORTH']);
  const staffDenied = await worker.fetch(new Request(getPath, { headers: staffHeaders }), { DB: staffDb, SESSION_SECRET: 'test-secret' });
  assert.equal(staffDenied.status, 403, 'employees cannot read or alter another employee branch assignments');
});

test('atomic module transactions enforce employee branch scope before persisting any module', async () => {
  const tenantId = 'tenant-branch-transaction';
  const employeeId = '33333333-3333-4333-8333-333333333333';
  const existing = {
    accounts: [{ code: '1110' }],
    entries: [
      { id: 'JE-MAIN', branchCode: 'MAIN', description: 'الرئيسي' },
      { id: 'JE-NORTH', branchCode: 'NORTH', description: 'الشمال' },
    ],
  };
  const db = moduleCloudDb({
    tenantId, role: 'accountant', employeeId, employeeRole: 'accountant',
    branchRows: [
      { id: 'branch-main', code: 'MAIN', is_main: 1, is_active: 1 },
      { id: 'branch-north', code: 'NORTH', is_main: 0, is_active: 1 },
    ],
    assignedBranchIds: ['branch-north'],
    permissions: [{ tenant_id: tenantId, user_id: employeeId, module_key: 'accounting', can_read: 1, can_write: 1 }],
    moduleRows: { accounting: { revision: 7, payload: JSON.stringify(existing), updated_at: '2026-12-20T00:00:00.000Z' } },
  });
  const token = await testCloudToken(employeeId, tenantId);
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const path = 'https://cloud.example/api/modules/transaction';
  const save = await worker.fetch(new Request(path, {
    method: 'POST', headers, body: JSON.stringify({ updates: [{
      module: 'accounting', expectedRevision: 7, payload: { accounts: existing.accounts, entries: [
        { id: 'JE-NORTH', branchCode: 'NORTH', description: 'تم تعديل الشمال' },
        { id: 'JE-NORTH-NEW', branchCode: 'NORTH', description: 'قيد شمال جديد' },
      ] },
    }] }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(save.status, 200);
  const saved = JSON.parse(db.moduleRows.accounting.payload);
  assert.deepEqual(saved.entries.map(row => row.id), ['JE-MAIN', 'JE-NORTH', 'JE-NORTH-NEW']);
  assert.equal(saved.entries[0].description, 'الرئيسي');

  const deniedDb = moduleCloudDb({
    tenantId, role: 'accountant', employeeId, employeeRole: 'accountant',
    branchRows: [{ id: 'branch-north', code: 'NORTH', is_main: 0, is_active: 1 }],
    assignedBranchIds: ['branch-north'],
    permissions: [{ tenant_id: tenantId, user_id: employeeId, module_key: 'accounting', can_read: 1, can_write: 1 }],
    moduleRows: { accounting: { revision: 7, payload: JSON.stringify(existing), updated_at: '2026-12-20T00:00:00.000Z' } },
  });
  const denied = await worker.fetch(new Request(path, {
    method: 'POST', headers, body: JSON.stringify({ updates: [{
      module: 'accounting', expectedRevision: 7, payload: { accounts: existing.accounts, entries: [
        { id: 'JE-MAIN', branchCode: 'MAIN', description: 'اختراق فرع آخر' },
      ] },
    }] }),
  }), { DB: deniedDb, SESSION_SECRET: 'test-secret' });
  assert.equal(denied.status, 403);
  assert.equal(JSON.parse(deniedDb.moduleRows.accounting.payload).entries[0].description, 'الرئيسي');
});

test('branch selection is wired into accounting, operations, POS, production and team pages', () => {
  const pages = ['accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html'];
  for (const page of pages) {
    const html = read(page);
    assert.ok(html.includes('branch-context.js'), page + ' must load shared branch context');
  }
  const accounting = read('accounting.html');
  const operations = read('operations.html');
  const pos = read('pos.html');
  const production = read('production.html');
  assert.ok(accounting.includes('HesabatakBranchContext?.prepareSave(db)'));
  assert.ok(accounting.includes('HesabatakBranchContext.isCurrent(e)'));
  assert.ok(accounting.includes('branchPayrollRuns'));
  assert.ok(accounting.includes('id="branchCompareTab"'));
  assert.ok(accounting.includes('id="branchCompareResult"'));
  assert.ok(accounting.includes('summarizeBranches(db,from,to)'));
  assert.ok(accounting.includes('للقراءة فقط'));
  assert.ok(accounting.includes('refreshBranchCompare'));
  assert.ok(operations.includes('HesabatakBranchContext.visibleWarehouseList(db)'));
  assert.ok(operations.includes('const branchDocuments='));
  assert.ok(operations.includes('HesabatakBranchContext.filter(db.returns)'));
  assert.ok(operations.includes('const branchLeads='));
  assert.ok(pos.includes('HesabatakBranchContext.filter(db.posSessions)'));
  assert.ok(pos.includes('HesabatakBranchContext.isCurrent(d)'));
  assert.ok(production.includes('const branchOrders='));
  assert.ok(production.includes('HesabatakBranchContext.filter(db.factoryCosts)'));
});

test('branch registry migration seeds one main branch and creates one for new tenants', () => {
  const migration = read('cloud/migrations/0008_tenant_branches.sql');
  const pythonTests = read('cloud/tests/test_migrations.py');
  assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS tenant_branches'));
  assert.ok(migration.includes('REFERENCES tenants(id) ON DELETE CASCADE'));
  assert.ok(migration.includes('trg_tenants_create_main_branch'));
  assert.ok(migration.includes('idx_tenant_branches_one_active_main'));
  assert.ok(pythonTests.includes('"0008_tenant_branches.sql"'));
  assert.ok(pythonTests.includes('test_default_main_branch_is_seeded_for_existing_and_new_tenants'));
  assert.ok(pythonTests.includes('test_branch_reads_are_scoped_by_both_branch_id_and_tenant_id'));
  const assignments = read('cloud/migrations/0009_user_branch_assignments.sql');
  assert.ok(assignments.includes('CREATE TABLE IF NOT EXISTS tenant_user_branches'));
  assert.ok(pythonTests.includes('"0009_user_branch_assignments.sql"'));
  assert.ok(pythonTests.includes('test_existing_and_new_users_receive_a_main_branch_assignment'));
  const devices = read('cloud/migrations/0010_registered_devices.sql');
  assert.ok(devices.includes('CREATE TABLE IF NOT EXISTS tenant_devices'));
  assert.ok(devices.includes("CHECK (status IN ('pending', 'active', 'blocked'))"));
  assert.ok(devices.includes('trg_tenant_devices_same_tenant_insert'));
  assert.ok(pythonTests.includes('"0010_registered_devices.sql"'));
  assert.ok(pythonTests.includes('test_registered_devices_are_company_scoped_and_owner_approval_status_is_enforced'));
});
test('device access is bound to a registered active device and owner controls company devices', () => {
  const workerSource = read('cloud/src/worker.js');
  const page = read('team.html');
  const helper = read('cloud-device.js');
  assert.ok(workerSource.includes('claims.device'), 'sessions must carry the registered device identity');
  assert.ok(workerSource.includes('WHERE id=? AND tenant_id=? AND user_id=?'), 'device authorization must scope by device, company and user');
  assert.ok(workerSource.includes('device.status!=="active"'), 'inactive devices must lose API access');
  assert.ok(workerSource.includes('if(req.method==="GET"&&path==="/api/devices")'));
  assert.ok(workerSource.includes('if(req.method==="PATCH"&&deviceIdMatch)'));
  assert.ok(workerSource.includes('لا يمكن إيقاف الجهاز الذي تستخدمه حاليًا'));
  for (const id of ['cloudDevicesPanel','cloudDevicesStatus','cloudDeviceRows']) {
    assert.ok(page.includes('id="'+id+'"'), 'missing device management UI element '+id);
  }
  assert.ok(page.includes("'/api/devices'"));
  assert.ok(page.includes("'/api/devices/'+encodeURIComponent(device.id)"));
  assert.ok(page.includes('الموافقة والربط'));
  assert.ok(helper.includes('hesabatak_device_id_v1'));
  assert.ok(helper.includes('deviceId:currentId()'));
  for (const pageName of ['index.html','operations.html','accounting.html','pos.html','production.html']) {
    const html=read(pageName);
    assert.ok(html.includes('cloud-device.js?v=20261221-devices-1'), pageName+' must load device identity before cloud sign-in');
  }
});


test('team page provides owner cloud branch management and explains current limits', () => {
  const page = read('team.html');
  for (const id of ['cloudBranchesPanel','cloudBranchCode','cloudBranchName','cloudBranchAddress','cloudBranchPhone','cloudBranchCreate','cloudBranchStatus','cloudBranchRows']) {
    assert.ok(page.includes(`id="${id}"`), `missing branch management UI element: ${id}`);
  }
  for (const token of ["'/api/branches'", "'/api/branches/'+encodeURIComponent(branch.id)", 'refreshBranches()', 'لا يمكن إيقاف الفرع الرئيسي']) {
    assert.ok(page.includes(token), `missing branch UI behavior: ${token}`);
  }
  assert.ok(page.includes('الفروع المسموح بها'));
  assert.ok(page.includes("'/api/users/'+encodeURIComponent(user.id)+'/branches'"));
  assert.ok(page.includes("'/api/users/'+encodeURIComponent(user.id)+'/branches','PUT'"));
  assert.ok(page.includes('حفظ الفروع'));
  assert.ok(page.includes('Worker الإنتاج لم يُحدّث بعد.'));
  assert.ok(page.includes('ترحيلتي D1 0008 و0009'), 'the UI must explain why branch APIs may not yet exist on production');
});

test('module directory and guide label branch registry as partial rather than full branch accounting isolation', () => {
  const modules = read('modules.html');
  const guide = read('guide.html');
  assert.ok(modules.includes('team.html#cloudBranches'));
  assert.ok(modules.includes('تعيين الفروع للموظفين وتصفية حركاتها على الخادم'));
  assert.ok(guide.includes('team.html#cloudBranches'));
  assert.ok(guide.includes('قائمة «الفرع النشط»'));
  assert.ok(guide.includes('الخادم نفسه يفلتر القراءات ويحمي الكتابة'));
  assert.ok(guide.includes('ترحيلتا D1 0008 و0009'));
});

test('home page links to every existing major module without changing its data key', () => {
  const html = read('index.html');
  for (const page of ['accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html']) {
    assert.ok(html.includes(`href="${page}"`), `home page is missing ${page}`);
  }
  assert.ok(html.includes("const KEY='hesabatak_smart_v1'"), 'existing local data key must remain unchanged');
});

test('simple ledger rejects stale tab writes and refreshes after other-tab or cloud snapshots', () => {
  const home = read('index.html');
  const cloud = read('cloud-sync.js');
  assert.ok(home.includes('<script src="local-ledger-guard.js"></script>'), 'home page must load the shared local guard');
  assert.ok(home.includes("const KEY='hesabatak_smart_v1'"), 'simple ledger storage key must remain unchanged');
  assert.ok(home.includes('ledgerGuard.save(state)'), 'simple ledger writes must compare the persisted snapshot');
  assert.ok(home.includes("ledgerGuard.external(event.newValue,value=>value===null||validSimpleLedger(value))"), 'other-tab updates must be validated before refreshing');
  assert.ok(home.includes("window.addEventListener('hesabatak:cloud-snapshot-updated'"), 'cloud pulls must refresh the same-page baseline and view');
  assert.ok(home.includes('if(!save())return;'), 'forms must retain their entered values when a stale write is rejected');
  assert.ok(cloud.includes("window.dispatchEvent(new Event('hesabatak:cloud-snapshot-updated'))"), 'cloud snapshot replacement must notify the simple ledger page');
  assert.doesNotMatch(home, /localStorage\.setItem\(KEY,JSON\.stringify\(state\)\)/, 'simple ledger must not bypass the stale-tab guard');
});

test('each application page provides a route back to the module directory', () => {
  for (const page of ['accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html']) {
    assert.ok(read(page).includes('href="modules.html"'), `${page} is missing the module directory link`);
  }
});


test('fixed asset and depreciation records round-trip inside the accounting cloud module', () => {
  const ledger = {
    accounts: [{ code: '1510', name: 'الأصول الثابتة', type: 'asset' }],
    entries: [{ id: 'JE-000001', date: '2026-01-15', description: 'اقتناء أصل', status: 'posted', lines: [] }],
    fixedAssets: [{ id: 'FA-000001', code: 'FA-1', name: 'جهاز', costMinor: 100000, acquisitionEntryId: 'JE-000001' }],
    fixedAssetDepreciations: [{ id: 'FAD-000001', assetId: 'FA-000001', month: '2026-02', amountMinor: 10000, entryId: 'JE-000002' }],
    fixedAssetDisposals: [{ id: 'FADSP-000001', assetId: 'FA-000001', date: '2026-03-10', proceedsMinor: 50000, bookValueMinor: 60000, gainLossMinor: -10000, entryId: 'JE-000003' }]
  };
  const split = splitLegacyLedger(ledger);
  assert.deepEqual(split.accounting.fixedAssets, ledger.fixedAssets);
  assert.deepEqual(split.accounting.fixedAssetDepreciations, ledger.fixedAssetDepreciations);
  assert.deepEqual(split.accounting.fixedAssetDisposals, ledger.fixedAssetDisposals);
  assert.deepEqual(mergeLegacyLedger(split), ledger);
});

test('accounting page provides guarded fixed assets and monthly straight-line depreciation', () => {
  const html = read('accounting.html');
  for (const id of ['assets','assetCode','assetName','assetCategory','assetDate','assetCost','assetResidual','assetLifeMonths','assetAcquisitionMode','assetPaymentAccount','assetExistingEntryId','saveFixedAsset','assetSummary','fixedAssetsTable','fixedAssetDepreciationsList','assetDisposeId','assetDisposeDate','assetDisposeProceeds','assetDisposeAccount','saveAssetDisposal','assetDisposalsList']) {
    assert.ok(html.includes(`id="${id}"`), `missing fixed asset element: ${id}`);
  }
  for (const token of ['async function saveFixedAsset()', 'async function postAssetDepreciation(', 'function fixedAssetMonthAfter(', 'function fixedAssetMonthIsValid(', 'function fixedAssetMonthlyAmount(', 'fixedAssetDepreciations.some(row=>row.assetId===assetId&&row.month===month)', "accountCode:'1510'", "accountCode:'1590'", "accountCode:'5230'", "ledgerGuard.save(db)", 'syncCloudMutation(before,db)', 'async function saveAssetDisposal()', "accountCode:'4150'", "accountCode:'5240'", "asset.status='disposed'", 'lastMonth&&lastMonth>=disposalMonth']) {
    assert.ok(html.includes(token), `missing fixed asset accounting behavior: ${token}`);
  }
  assert.ok(html.includes('fixedAssets:"accounting"') || read('module-data.mjs').includes('fixedAssets:"accounting"'));
  assert.ok(html.includes('fixedAssetDepreciations:"accounting"') || read('module-data.mjs').includes('fixedAssetDepreciations:"accounting"'));
  assert.ok(read('module-data.mjs').includes('fixedAssetDisposals:"accounting"'));
});

test('fixed asset depreciation guide explains acquisition linkage and next-month straight-line posting', () => {
  const guide = read('guide.html');
  assert.ok(guide.includes('الأصول الثابتة والإهلاك'));
  assert.ok(guide.includes('ربط بقيد اقتناء مُرحّل بالفعل'));
  assert.ok(guide.includes('الشهر التالي لتاريخ الاقتناء'));
  assert.ok(guide.includes('مصروف الإهلاك 5230'));
});

test('accounting page preserves its existing data key and includes the new reports', () => {
  const html = read('accounting.html');
  assert.ok(html.includes("const KEY='hesabatak_double_entry_v1'"), 'existing accounting data key must remain unchanged');
  for (const id of ['ledger','statement','income','position','assets','generalLedger','statementResult','incomeResult','balanceSheetResult','assetSummary','fixedAssetsTable','fixedAssetDepreciationsList']) {
    assert.ok(html.includes(`id="${id}"`), `missing accounting report element: ${id}`);
  }
  assert.ok(html.includes('HesabatakLedgerStore.bootstrap()') || html.includes('localStorage.getItem(KEY)'), 'existing local data must still be loaded through the shared store');
  assert.ok(html.includes('ledgerGuard.save(db)'), 'existing local data must be saved through the stale-tab guard');
  assert.ok(html.includes("document.getElementById('post').onclick=async()=>{"), 'manual journal posting must use guarded asynchronous sync');
  assert.ok(html.includes("document.getElementById('addaccount').onclick=async()=>{"), 'chart account creation must use guarded asynchronous sync');
  assert.ok(html.includes('async function syncCloudMutation(beforeSnapshot,afterSnapshot)'), 'accounting page must define the shared guarded sync helper');
  assert.ok(html.includes('<script type="module" src="ledger-cloud.mjs"></script>'), 'accounting page must load the module transaction adapter');
});

test('all application inline scripts parse before deployment', () => {
  const pages = ['index.html', 'accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html', 'guide.html'];
  for (const page of pages) {
    const html = read(page);
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\bsrc\s*=/.test(match[1])) continue;
      assert.doesNotThrow(() => new Function(match[2]), `inline JavaScript syntax error in ${page}`);
    }
  }
});

test('Al-Fath Smart identity is applied consistently across all application pages', () => {
  const pages = ['index.html', 'accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html', 'guide.html'];
  for (const page of pages) {
    const html = read(page);
    assert.ok(html.includes('<title>الفتح سمارت'), `wrong browser title in ${page}`);
    assert.ok(html.includes('href="brand.css"'), `missing shared brand stylesheet in ${page}`);
    assert.ok(html.includes('href="manifest.webmanifest"'), `missing app manifest in ${page}`);
    assert.ok(html.includes('src="brand-mark.svg"'), `missing Al-Fath Smart logo in ${page}`);
    assert.ok(html.includes('brand-identity-v3.css'), `missing refined identity stylesheet in ${page}`);
    assert.ok(html.includes('family=Alexandria'), `missing Alexandria heading font in ${page}`);
    assert.ok(html.includes('شركة الفتح للأنظمة الذكية'), `missing company attribution in ${page}`);
  }
  const css = read('brand-identity-v3.css');
  assert.ok(css.includes('--afs-night:#14213e'));
  assert.ok(css.includes('--afs-cyan:#20b8d2'));
  const logo = read('brand-mark.svg');
  assert.ok(logo.includes('<svg') && logo.includes('viewBox="0 0 460 498"'));
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.name, 'الفتح سمارت - نظام الإدارة والحسابات الذكي');
  assert.equal(manifest.short_name, 'الفتح سمارت');
  assert.ok(manifest.icons[0].src.endsWith('brand-mark.svg'));
});

test('IBM Plex Sans Arabic is loaded and applied consistently across every page', () => {
  const pages = ['index.html', 'accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html', 'guide.html'];
  for (const page of pages) {
    const html = read(page);
    assert.ok(html.includes('family=IBM+Plex+Sans+Arabic'), `IBM Plex Sans Arabic font link missing in ${page}`);
    assert.ok(html.includes('href="brand.css"'), `brand stylesheet missing from ${page}`);
  }
  const css = read('brand.css');
  assert.match(css, /font-family:\s*"IBM Plex Sans Arabic",Tahoma,Arial,sans-serif!important/);
  assert.match(css, /button,input,select,textarea/);
});

test('in-app tabs open linked screens independently and can be selected or closed', () => {
  const pages = ['index.html', 'accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html', 'guide.html'];
  for (const page of pages) {
    const html = read(page);
    assert.ok(html.includes('src="app-tabs.js'), `missing internal tab manager in ${page}`);
  }
  const source = read('app-tabs.js');
  assert.doesNotThrow(() => new Function(source), 'tab manager script must parse');
  for (const token of [
    "setAttribute('role','tablist')", "setAttribute('role','tabpanel')", "document.createElement('iframe')",
    "type:'afs-open-tab'", "function closeTab(id)", "afs-embedded",
    "function applyFrameHash(tab,hash)", "tab.pendingHash=hash", "frame.addEventListener('load'"
  ]) assert.ok(source.includes(token), `tab manager missing behavior: ${token}`);
  assert.ok(!source.includes("existing.frame.contentWindow.location.hash=url.hash"),
    'section navigation must wait for an iframe to finish loading');
  assert.ok(source.indexOf("pane.appendChild(frame);") < source.indexOf("frame.src=target.href;"),
    'a page iframe must be attached before its navigation starts');
  const workspace = read('browser-workspace.js');
  assert.ok(workspace.includes('function restoreNext()'), 'saved tabs must be restored sequentially');
  assert.ok(workspace.includes("frame.addEventListener('load',done)"), 'tab restoration must wait for each page load');
  assert.ok(workspace.includes('timer=setTimeout(done,10000)'), 'one stalled page must not block restoring other tabs');
  const css = read('brand.css');
  assert.ok(css.includes('.afs-tabs-strip'));
  assert.ok(css.includes('.afs-tab.active'));
  assert.ok(css.includes('.afs-tab-frame'));
});

test('open navigation menus close on any click except a menu title, on every page', () => {
  const pages = ['index.html', 'accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html', 'guide.html'];
  for (const page of pages) {
    const html = read(page);
    assert.ok(html.includes('id="mizan-menu-dismiss"'), `missing outside-click menu handler in ${page}`);
    assert.ok(html.includes("event.target.closest('.mizan-menu summary')"), `menu title clicks must remain interactive in ${page}`);
    assert.ok(html.includes("menu.open=false"), `open menus must close after other clicks in ${page}`);
    assert.ok(html.includes("},true);"), `menu dismissal must run during click capture in ${page}`);
  }
});

test('sidebar shell assets are cache-busted when sidebar behavior changes', () => {
  const html = read('index.html');
  assert.ok(html.includes('browser-shell-v2.js?v=20261222-sidebar-svg-2'), 'new sidebar behavior must bypass a previously cached shell script');
  assert.ok(html.includes('layout-compact-v4.css?v=20261222-rtl-layout-2'), 'complete menu labels must load without a stale stylesheet');
  assert.ok(html.includes('app-tabs.js?v=20261221-ui-repair-2'), 'tab navigation should load the current version with the updated shell');
  assert.ok(html.includes('browser-workspace.js?v=20261221-svg-icons-1'), 'workspace navigation should load the current version');
});

test('sidebar lists all operating pages in workflow order with explicit availability colors', () => {
  const shell = read('browser-shell-v2.js');
  const css = read('layout-compact-v4.css');
  const rows = [...shell.matchAll(/\['([^']+)','([^']*)','([^']+)','(ok|dev|off)'\]/g)]
    .map((match) => ({ label: match[1], href: match[2], status: match[4] }));
  assert.ok(rows.length >= 55, 'sidebar must include the full set of available pages and sub-pages');
  const statuses = new Set(rows.map((row) => row.status));
  for (const status of ['ok', 'dev', 'off']) assert.ok(statuses.has(status), 'missing status: ' + status);
  assert.ok(shell.includes("label:'شغال'") && shell.includes("label:'تحت التطوير'") && shell.includes("label:'مش شغال'"));
  assert.ok(css.includes('.afs-nav-status.is-ok') && css.includes('.afs-nav-status.is-dev') && css.includes('.afs-nav-status.is-off'));
  assert.ok(shell.includes("button.disabled=true") && shell.includes("button.dataset.status=itemStatus"), 'unavailable items must be visibly disabled instead of opening an unrelated page');
  assert.ok(rows.some(row => row.label === 'مصفوفة الأدوار المقترحة' && row.href === 'team.html#matrix' && row.status === 'ok'), 'the visible role matrix should stay accessible and green');
  assert.ok(rows.some(row => row.label === 'تطبيق الصلاحيات كحاجز أمني' && !row.href && row.status === 'off'), 'unenforced page-level permissions must be clearly marked as unavailable');
  const positions = [
    rows.findIndex((row) => row.href === 'index.html'),
    rows.findIndex((row) => row.href === 'operations.html#doc'),
    rows.findIndex((row) => row.href === 'accounting.html#journal'),
    rows.findIndex((row) => row.href === 'pos.html'),
    rows.findIndex((row) => row.href === 'production.html#recipeName'),
    rows.findIndex((row) => row.href === 'team.html#employees'),
    rows.findIndex((row) => row.href === 'guide.html')
  ];
  assert.ok(positions.every((position) => position >= 0), 'all major application pages must appear in the sidebar');
  assert.deepEqual(positions, [...positions].sort((a,b) => a-b), 'sidebar groups must follow the normal work sequence');
  for (const row of rows) {
    if (!row.href) continue;
    const [page, fragment] = row.href.split('#');
    const target = resolve(root, page || 'index.html');
    assert.ok(existsSync(target), 'sidebar target page is missing: ' + row.href);
    if (fragment) {
      const pageHtml = read(page);
      assert.ok(pageHtml.includes('id="' + fragment + '"') || pageHtml.includes("id='" + fragment + "'"), 'sidebar target anchor is missing: ' + row.href);
    }
  }
});

test('sidebar availability labels and asset versions are refreshed on the home shell', () => {
  const html = read('index.html');
  assert.ok(html.includes('browser-shell-v2.js?v=20261222-sidebar-svg-2'));
  assert.ok(html.includes('layout-compact-v4.css?v=20261222-rtl-layout-2'));
  const css = read('layout-compact-v4.css');
  assert.ok(css.includes('white-space:normal!important') && css.includes('text-overflow:clip!important'), 'menu names must wrap instead of being shortened');
  assert.ok(!css.includes('text-overflow:ellipsis!important'), 'menu names must not be cut off with an ellipsis');
  assert.ok(!css.includes('.afs-sidebar-children .afs-sidebar-item-label{display:none!important}'), 'tablet layouts must not hide page names');
});

test('sidebar branches can be collapsed and opening another closes the previous branch', () => {
  const shell = read('browser-shell-v2.js');
  const tabs = read('app-tabs.js');
  assert.ok(!tabs.includes("type:'afs-close-sidebar-branches'"), 'embedded-page clicks must not signal the sidebar to collapse');
  assert.ok(shell.includes('function closeSidebarBranches()'), 'sidebar needs a shared close-all helper');
  assert.ok(shell.includes("if(section.classList.contains('is-open')){"), 'clicking an open group should enter its collapse branch');
  assert.ok(shell.includes("section.classList.remove('is-open')"), 'clicking the open group must collapse it');
  assert.ok(shell.includes("heading.setAttribute('aria-expanded','false')"), 'the collapsed group must update its accessible expanded state');
  assert.ok(shell.includes('closeSidebarBranches();'), 'opening another branch must close the previous branch');
  assert.ok(!shell.includes('if(!sidebar.contains(event.target))closeSidebarBranches()'), 'outside clicks must not collapse the open branch');
  const sidebarClick = shell.indexOf("sidebar.addEventListener('click'");
  const sidebarClickEnd = shell.indexOf('\nfunction markActive', sidebarClick);
  const sidebarSelection = shell.slice(sidebarClick, sidebarClickEnd);
  assert.ok(sidebarClick >= 0 && sidebarSelection.includes('api.open(new URL(item.dataset.href'), 'nested links must still navigate');
  assert.ok(!sidebarSelection.includes('closeSidebarBranches();'), 'selecting a nested link must keep its branch open');
  assert.ok(!sidebarSelection.includes("classList.remove('afs-mobile-menu-open')"), 'selecting a nested link must not hide the sidebar on mobile');
  assert.ok(!shell.includes("event.data.type!=='afs-close-sidebar-branches'"), 'embedded-page clicks must not collapse the open branch');
  assert.ok(shell.includes('markActive(tab,false)'), 'tab changes must not force-close or reopen branches');
});

test('operations in-page navigation buttons always open their matching views', () => {
  const html = read('operations.html');
  assert.ok(html.includes('id="afs-operations-view-navigation"'), 'independent operations view navigation fallback must be present');
  const navStart = html.indexOf('<nav class="tabs">');
  const navEnd = html.indexOf('</nav>', navStart);
  assert.ok(navStart >= 0 && navEnd > navStart, 'operations view navigation must exist');
  const navHtml = html.slice(navStart, navEnd);
  const buttons = [...navHtml.matchAll(/data-v="([^"]+)"/g)].map(match => match[1]);
  const views = new Set([...html.matchAll(/class="view(?: active)?" id="([^"]+)"/g)].map(match => match[1]));
  assert.ok(buttons.length > 0, 'operations view buttons must exist');
  for (const id of buttons) assert.ok(views.has(id), 'missing operations view for tab: ' + id);
  assert.ok(html.includes("nav.addEventListener('click'"), 'navigation fallback must delegate tab clicks');
  assert.ok(html.includes("view.classList.toggle('active',view===target)"), 'navigation fallback must activate exactly one view');
});

test('all local page links and their section anchors resolve', () => {
  const pages = ['index.html', 'accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html', 'guide.html'];
  const htmlByPage = Object.fromEntries(pages.map(page => [page, read(page)]));
  for (const [page, html] of Object.entries(htmlByPage)) {
    for (const [, href] of html.matchAll(/href=["']([^"']+)["']/g)) {
      if (/^(?:https?:|mailto:|tel:|javascript:)/i.test(href)) continue;
      const [pathWithVersion, fragment] = href.split('#');
      const file = (pathWithVersion || '').split('?')[0];
      if (/\.(?:svg|css|webmanifest)$/i.test(file)) continue;
      const targetPage = file || page;
      assert.ok(htmlByPage[targetPage], `missing local page ${targetPage} linked from ${page}`);
      if (fragment) {
        const hasDoubleQuotedId = htmlByPage[targetPage].includes(`id="${fragment}"`);
        const hasSingleQuotedId = htmlByPage[targetPage].includes(`id='${fragment}'`);
        assert.ok(hasDoubleQuotedId || hasSingleQuotedId, `missing #${fragment} in ${targetPage}`);
      }
    }
  }
});

test('operations supports direct income and expense vouchers without a customer or supplier', () => {
  const html = read('operations.html');
  for (const fragment of [
    'value="income"', 'value="expense"', 'id="voucherOffsetAccount"',
    "kind==='income'?'revenue':'expense'",
    "offsetAccount:direct?offsetCode:null"
  ]) assert.ok(html.includes(fragment), `missing direct voucher support: ${fragment}`);
});

test('accounting and operations share the existing ledger key and refresh across open tabs', () => {
  const accounting = read('accounting.html');
  const operations = read('operations.html');
  const key = "const KEY='hesabatak_double_entry_v1'";
  assert.ok(accounting.includes(key), 'accounting must retain the existing ledger key');
  assert.ok(operations.includes(key), 'operations must retain the same ledger key');
  assert.ok(accounting.includes("window.addEventListener('storage'"), 'accounting must refresh when another tab saves');
  assert.ok(operations.includes("window.addEventListener('storage'"), 'operations must refresh when another tab saves');
  assert.ok(accounting.includes('renderGeneralLedger();renderStatement();renderIncome();renderBalanceSheet()'), 'accounting reports must refresh from shared data');
});

test('POS and production refresh from the shared ledger without changing its key', () => {
  for (const page of ['pos.html', 'production.html']) {
    const html = read(page);
    assert.ok(html.includes("const KEY='hesabatak_double_entry_v1'"), `${page} must use the shared ledger`);
    assert.ok(html.includes("window.addEventListener('storage'"), `${page} must refresh when another tab saves`);
  }
});

test('cloud sync defaults to the deployed company service and its script parses', () => {
  const cloud = read('cloud-sync.js');
  assert.ok(cloud.includes("const DEFAULT_API='https://hesabatak-smart-db.safety15mayhospital.workers.dev'"), 'cloud sync should be preconfigured with the deployed Worker');
  assert.ok(cloud.includes('api=localStorage.getItem(API)||DEFAULT_API'), 'a saved custom endpoint must take priority over the default');
  assert.doesNotThrow(() => new Function(cloud), 'cloud sync script must be valid JavaScript');
});

test('sales and purchase returns validate quantities against the original invoice line', () => {
  const html = read('operations.html');
  assert.ok(
    html.includes("r.originalEntryId===doc.entryId&&(r.itemIndex===line||(r.itemIndex===undefined&&r.sku===item.sku))"),
    'return quantity validation must match the original invoice line and support legacy returns'
  );
});

test('purchase returns reverse the original invoice price and post weighted-cost differences separately', () => {
  const html = read('operations.html');
  assert.ok(html.includes('const sourceNetMinor=Number.isSafeInteger(item.netLineMinor)?item.netLineMinor:'), 'purchase return must start from the original net invoice line value');
  assert.ok(html.includes('const amountMinor=Math.round(sourceNetMinor*(returned+qty)/Number(item.qty))-returnedAmountMinor'), 'partial returns must cumulatively reverse the original net invoice value without penny drift');
  assert.ok(html.includes("const varianceMinor=stockCostMinor-amountMinor"), 'inventory is removed at current weighted-average cost');
  assert.ok(html.includes("accountCode:'5290'"), 'the difference must be posted to the purchase-return cost variance account');
  assert.ok(html.includes("['5290','فروق تكلفة مرتجعات المشتريات','expense']"), 'the variance account must be available in the ledger');
});

test('first cloud upload never overwrites an empty company space without explicit user choice', () => {
  const cloud = read('cloud-sync.js');
  assert.ok(cloud.includes("يلزم تأكيد أول رفع للبيانات"), 'first upload must expose an explicit choice');
  assert.ok(cloud.includes("لن نرفعها تلقائيًا"), 'local data must not be uploaded silently into a new company');
  assert.ok(cloud.includes("if(!localEmpty(local)){conflict=true"), 'existing local data must enter the conflict flow when cloud revision is zero');
});

test('cloud restore refreshes ledger pages in the current tab after replacing local snapshots', () => {
  const cloud = read('cloud-sync.js');
  assert.ok(cloud.includes("window.dispatchEvent(new Event('hesabatak:cloud-snapshot-updated'))"), 'cloud pull must announce the completed same-tab snapshot replacement');
  for (const page of ['operations.html', 'pos.html', 'accounting.html', 'production.html']) {
    const html = read(page);
    assert.ok(html.includes("window.addEventListener('hesabatak:cloud-snapshot-updated',()=>{if(window.HesabatakCloudReloadGuard?.deferReload())return;location.reload()})"), page + ' must refresh safely after the restored local snapshot');
  }
  const home = read('index.html');
  assert.ok(home.includes("window.addEventListener('hesabatak:cloud-snapshot-updated'"), 'the simple ledger page must rebase and refresh after the same cloud restore');
});

test('ledger screens explain atomic cloud revision conflicts and permission/session failures', () => {
  for (const page of ['operations.html', 'pos.html', 'accounting.html', 'production.html']) {
    const html = read(page);
    assert.ok(html.includes('error?.conflict||error?.status===409'), page + ' must recognize an optimistic revision conflict');
    assert.ok(html.includes('error?.status===403'), page + ' must explain missing module write permission');
    assert.ok(html.includes('error?.status===401'), page + ' must explain an expired cloud session');
    assert.ok(html.includes('لم تُرفع أي وحدة') || html.includes('لم تُرفع هذه العملية'), page + ' must state that a rejected atomic transaction did not partially sync');
  }
});

test('failed cloud restore rolls back both local stores after a partial LocalStorage write', () => {
  const cloud = read('cloud-sync.js');
  assert.ok(cloud.includes('const previous={simple:localStorage.getItem(KEYS.simple),ledger:localStorage.getItem(KEYS.ledger)}'), 'cloud restore must capture both original local stores');
  assert.ok(cloud.includes('if(previous[k]===null)localStorage.removeItem(k);else localStorage.setItem(k,previous[k])'), 'a failed restore must put back the original values');
  assert.ok(cloud.includes('تمت إعادة البيانات المحلية السابقة ولم يتم اعتماد الاستبدال'), 'the user must be told when the local restore was rolled back');
});

test('failed sales or purchase return processing restores the pre-return local ledger snapshot', () => {
  const html = read('operations.html');
  assert.match(html,/async function saveReturn\(\)\{\s*if\(returnSaving\)return;\s*returnSaving=true;[\s\S]*?const before=JSON\.stringify\(db\);\s*try\{/,'return processing must snapshot the database before posting');
  assert.ok(html.includes('rollbackLocal(before);') && html.includes('ledgerGuard.rollback(snapshot)'), 'a failed return must restore safely without overwriting a newer tab snapshot');
  assert.match(html,/catch\(error\)\{\s*rollbackLocal\(before\);render\(\);returnOptions\(\);alert\(error\.message\);\s*\}finally\{\s*returnSaving=false;submitButton\.disabled=false;\s*\}/,'the page must refresh after rollback and always release the return lock');
});

test('cloud auto-sync polling starts after login and stops on logout or expired session', () => {
  const cloud = read('cloud-sync.js');
  assert.ok(cloud.includes('function startPolling(){if(token&&!pollTimer)pollTimer=setInterval(()=>{if(!document.hidden)sync(true)},15000)}'), 'login should start one 15-second polling timer');
  assert.ok(cloud.includes('function stopPolling(){if(pollTimer){clearInterval(pollTimer);pollTimer=null}}'), 'polling timer should be safely stoppable');
  assert.ok(cloud.includes('sync(true);startPolling()}'), 'successful login or registration should start automatic sync');
  assert.ok(cloud.includes("sessionStorage.removeItem('hesabatak_cloud_token_v1');stopPolling();connected();state('انتهت الجلسة"), 'expired sessions should stop polling');
  assert.ok(cloud.includes("sessionStorage.removeItem(REV);stopPolling();connected();state('تم تسجيل الخروج"), 'logout should stop polling');
  assert.doesNotThrow(() => new Function(cloud), 'cloud sync script must remain valid JavaScript');
});

test('failed invoice posting restores the complete pre-invoice ledger and inventory snapshot', () => {
  const html = read('operations.html');
  assert.ok(html.includes("document.getElementById('saveDoc').onclick=async()=>{if(invoiceSaving)return;invoiceSaving=true;const submitButton=document.getElementById('saveDoc');submitButton.disabled=true;const before=JSON.stringify(db);try{"), 'invoice save must snapshot existing data before posting');
  assert.ok(html.includes('rollbackLocal(before);render();alert(e.message)}finally{invoiceSaving=false;submitButton.disabled=false}};'), 'failed invoice save must restore safely without overwriting a newer tab snapshot');
});

test('failed stock count adjustment restores inventory and ledger snapshot', () => {
  const html = read('operations.html');
  assert.ok(html.includes("document.getElementById('saveCount').onclick=async()=>{const beforeState=JSON.stringify(db);try{"), 'stock count must snapshot data before posting');
  assert.ok(html.includes('rollbackLocal(beforeState);render();renderWarehouseTools();alert(e.message)}};'), 'failed stock count must restore safely without overwriting newer data');
});

test('failed warehouse transfer restores both warehouse balances and ledger snapshot', () => {
  const html = read('operations.html');
  assert.ok(html.includes("document.getElementById('saveTransfer').onclick=async()=>{const beforeState=JSON.stringify(db);try{"), 'warehouse transfer must snapshot data before changing stock');
  assert.ok(html.includes('rollbackLocal(beforeState);render();renderWarehouseTools();alert(e.message)}};'), 'failed warehouse transfer must restore safely without overwriting newer data');
});

test('failed production and factory-cost postings restore inventory and ledger snapshots', () => {
  const html = read('production.html');
  for (const [handler, label] of [
    ["document.getElementById('saveProduction').onclick=async()=>{const beforeState=JSON.stringify(db);try{", 'production order'],
    ["document.getElementById('saveFactoryCost').onclick=async()=>{const beforeState=JSON.stringify(db);try{", 'factory cost'],
    ["document.getElementById('allocateFactoryCost').onclick=async()=>{const beforeState=JSON.stringify(db);try{", 'factory cost allocation']
  ]) assert.ok(html.includes(handler), label + ' must snapshot data before posting');
  assert.ok((html.match(/rollbackLocal\(beforeState\);render\(\);alert\(e\.message\)\}\};/g)||[]).length >= 3, 'all production posting failures must restore safely without overwriting newer data');
});

test('failed POS checkout restores inventory, shift totals, and ledger snapshot', () => {
  const html = read('pos.html');
  assert.match(html,/async function checkout\(\)\{\s*if\(checkoutSaving\)return;\s*checkoutSaving=true;[\s\S]*?const beforeState=JSON\.stringify\(db\);\s*try\{/,'POS checkout must snapshot shared data before posting');
  assert.match(html,/catch\(error\)\{\s*rollbackLocal\(beforeState\);fill\(\);msg\(error\.message\);\s*\}\s*finally\{\s*checkoutSaving=false;submitButton\.disabled=false;\s*\}\s*\}\s*function printReceipt/,'failed POS checkout must restore persisted and in-memory data');
});

test('failed voucher and treasury transfer postings restore the shared ledger snapshot', () => {
  const html = read('operations.html');
  assert.ok(html.includes("document.getElementById('saveVoucher').onclick=async()=>{if(voucherSaving)return;voucherSaving=true;const submitButton=document.getElementById('saveVoucher');submitButton.disabled=true;const beforeState=JSON.stringify(db);try{"), 'voucher posting must snapshot data');
  assert.ok(html.includes("document.getElementById('saveTreasuryTransfer').onclick=async()=>{const beforeState=JSON.stringify(db);try{"), 'treasury transfer must snapshot data');
});
test('POS card-sale returns reverse into the original bank account', () => {
  const pos = read('pos.html');
  const ops = read('operations.html');
  assert.ok(pos.includes("settlement:payment==='bank'?'bank':'cash',paymentMethod:payment"), 'POS documents must retain their payment settlement type');
  assert.ok(ops.includes("doc.paymentMethod==='bank'||doc.settlement==='bank'?'1120':'1110'"), 'card sale returns must credit the bank account, not the cash drawer');
});

test('failed POS shift open and close restore the saved session state', () => {
  const html = read('pos.html');
  assert.ok(html.includes("async function openShift(){const beforeState=JSON.stringify(db);try{"), 'opening a POS shift must snapshot data');
  assert.ok(html.includes("async function closeShift(){const beforeState=JSON.stringify(db);try{"), 'closing a POS shift must snapshot data');
});

test('invoice bank settlement posts to the bank and purchase returns debit the same bank', () => {
  const html = read('operations.html');
  assert.ok(html.includes('<option value="bank">بطاقة / تحويل بنكي</option>'), 'invoice settlement must offer bank payments');
  assert.ok(html.includes("settle==='bank'?'1120'"), 'bank-paid invoices must post to the bank account');
  assert.ok(html.includes("doc.settlement==='bank'?'1120':'1110'"), 'purchase returns must reverse the original bank or cash account');
  assert.ok(html.includes("doc.paymentMethod==='bank'||doc.settlement==='bank'?'1120':'1110'"), 'sales returns must reverse the original bank or cash account');
});

test('cloud API revalidates the signed user and tenant against D1 for every protected request', () => {
  const worker = read('cloud/src/worker.js');
  assert.ok(worker.includes('SELECT tenant_id,role,is_active FROM users WHERE id=?'), 'authenticated requests must verify that the user still exists and is active');
  assert.ok(worker.includes('user.tenant_id!==claims.tenant'), 'a token must not access a different tenant');
  assert.ok(worker.includes('return {...claims,role:user.role}'), 'the database role must override the role embedded in the token');
});

test('cloud bearer parsing accepts normal Authorization headers', () => {
  const worker = read('cloud/src/worker.js');
  assert.ok(worker.includes(String.raw`replace(/^Bearer\s+/i,"")`), 'bearer prefix must be matched with a whitespace expression, not a literal backslash');
});


test('cloud Worker allows preflight only for the production app origin without touching the database', async () => {
  const response = await worker.fetch(new Request('https://cloud.example/api/data', {
    method: 'OPTIONS',
    headers: { Origin: 'https://safety15mayhospital-pixel.github.io' },
  }), {});
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://safety15mayhospital-pixel.github.io');
  assert.equal(response.headers.get('Vary'), 'Origin');
  assert.match(response.headers.get('Access-Control-Allow-Headers') || '', /Authorization/);
});

test('cloud Worker allows private LAN app origins for local shared-server access', async () => {
  const env = { DB: {}, SESSION_SECRET: 'local-session-secret' };
  const local = await worker.fetch(new Request('http://192.168.1.20:8787/api/health', {
    headers: { Origin: 'http://192.168.1.20:8080' },
  }), env);
  assert.equal(local.status, 200);
  assert.equal(local.headers.get('Access-Control-Allow-Origin'), 'http://192.168.1.20:8080');
  const publicOrigin = await worker.fetch(new Request('http://192.168.1.20:8787/api/health', {
    headers: { Origin: 'http://203.0.113.20:8080' },
  }), env);
  assert.equal(publicOrigin.status, 403);
  assert.equal(publicOrigin.headers.get('Access-Control-Allow-Origin'), null);
});

test('cloud Worker rejects browser requests from untrusted origins before database access', async () => {
  const env = { DB: { prepare() { throw new Error('database must not be queried for a blocked origin'); } }, SESSION_SECRET: 'test-secret' };
  const response = await worker.fetch(new Request('https://cloud.example/api/data', {
    headers: { Origin: 'https://attacker.example' },
  }), env);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
});

test('cloud Worker rejects lookalike and suffix-spoofed GitHub Pages origins', async () => {
  const blockedOrigins = [
    'https://safety15mayhospital-pixel.github.io.attacker.example',
    'https://attacker-safety15mayhospital-pixel.github.io',
    'https://safety15mayhospital-pixel.github.io@attacker.example',
    'http://safety15mayhospital-pixel.github.io',
    'https://github.io',
    'http://localhost.attacker.example',
    'null'
  ];
  for (const origin of blockedOrigins) {
    const env = {
      DB: { prepare() { throw new Error('database must not be queried for spoofed CORS origin: ' + origin); } },
      SESSION_SECRET: 'test-secret'
    };
    const response = await worker.fetch(new Request('https://cloud.example/api/health', {
      headers: { Origin: origin }
    }), env);
    assert.equal(response.status, 403, 'lookalike origin must be rejected: ' + origin);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  }
});

test('cloud Worker permits localhost development origins', async () => {
  const response = await worker.fetch(new Request('https://cloud.example/api/data', {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5173' },
  }), {});
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173');
});

test('cloud Worker refuses protected data requests without a bearer token', async () => {
  const env = { DB: { prepare() { throw new Error('database must not be queried without a token'); } }, SESSION_SECRET: 'test-secret' };
  const response = await worker.fetch(new Request('https://cloud.example/api/data'), env);
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /تسجيل الدخول/);
});

test('cloud Worker health endpoint reports service readiness when required bindings exist', async () => {
  const env = { DB: {}, SESSION_SECRET: 'test-secret' };
  const response = await worker.fetch(new Request('https://cloud.example/api/health'), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: 'hesabatak-smart-db', version: 1 });
});

test('cloud Worker fails closed when required server configuration is missing', async () => {
  const response = await worker.fetch(new Request('https://cloud.example/api/health'), {});
  assert.equal(response.status, 503);
});


test('cloud payload validator accepts the two existing company stores and rejects unknown or malformed data', () => {
  assert.equal(validPayload({ simple: null, ledger: null }), true);
  assert.equal(validPayload({ simple: {}, ledger: {} }), true);
  assert.equal(validPayload({ simple: [], ledger: {} }), false);
  assert.equal(validPayload({ simple: {}, ledger: [], extra: {} }), false);
  assert.equal(validPayload({ simple: {}, ledger: 'corrupt' }), false);
  assert.equal(validPayload([]), false);
  assert.equal(validPayload(null), false);
});

test('cloud restore rollback releases the temporary backup before restoring old local values', () => {
  const cloud = read('cloud-sync.js');
  assert.ok(cloud.includes("backupKey='hesabatak_cloud_backup_'+stamp"), 'cloud restore must track the temporary backup key');
  assert.ok(cloud.includes('localStorage.removeItem(backupKey);for(const [k,v] of Object.entries(KEYS))'), 'rollback must free backup quota before restoring the original local stores');
});


test('cloud backup history and restore routes are tenant-scoped and use optimistic revision checks', () => {
  const workerSource = read('cloud/src/worker.js');
  assert.ok(workerSource.includes('if(req.method==="GET"&&path==="/api/versions")'), 'backup history endpoint must exist');
  assert.ok(workerSource.includes('WHERE tenant_id=? ORDER BY revision DESC LIMIT 20'), 'backup history must be limited to the authenticated tenant');
  assert.ok(workerSource.includes('if(req.method==="POST"&&path==="/api/restore")'), 'restore endpoint must exist');
  assert.ok(workerSource.includes('body.expectedRevision') && workerSource.includes('body.targetRevision'), 'restore must require current and target revisions');
  assert.ok(workerSource.includes('revision=revision+1,updated_at=? WHERE tenant_id=? AND revision=?'), 'restore must use optimistic concurrency and advance the revision');
  assert.ok(workerSource.includes('INSERT OR REPLACE INTO app_data_versions'), 'restore must archive the current company version before replacement');
});

test('cloud panel exposes backup history and restores only after explicit confirmation', () => {
  const cloud = read('cloud-sync.js');
  assert.ok(cloud.includes("request('/api/versions')"), 'cloud panel must load saved company versions');
  assert.ok(cloud.includes("request('/api/restore','POST',{expectedRevision:revision,targetRevision})"), 'cloud panel must submit the selected version with the current revision');
  assert.ok(cloud.includes("سيتم استعادة الإصدار '+targetRevision+' على مستوى الشركة"), 'restore must require an explicit confirmation');
  assert.ok(cloud.includes('const latest=await request(\'/api/data\');await pull(latest)'), 'restored company data must be downloaded with a local safety backup');
  assert.doesNotThrow(() => new Function(cloud), 'cloud sync UI must remain valid JavaScript');
});


async function testCloudToken(sub, tenant, claimedRole, overrides = {}) {
  const enc = new TextEncoder();
  const encode = (value) => btoa(String.fromCharCode(...(value instanceof Uint8Array ? value : enc.encode(value)))).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_');
  const header = encode(JSON.stringify(overrides.header || { alg: 'HS256', typ: 'JWT' }));
  const claims = { sub, tenant, exp: Math.floor(Date.now() / 1000) + 300, ...(overrides.claims || {}) };
  if (claimedRole) claims.role = claimedRole;
  const payload = encode(JSON.stringify(claims));
  const data = header + '.' + payload;
  const key = await crypto.subtle.importKey('raw', enc.encode('test-secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return data + '.' + encode(new Uint8Array(signature)) + (overrides.extraSegment ? '.ignored' : '');
}

function fakeCloudDb(tenantId, versions = [], restoreChanges = 1, role = 'owner', isActive = 1, employeeActive = 1, employeeRole = 'accountant', employeeTenant = tenantId, branchRows = [], branchTenant = tenantId, assignedBranchIds = null) {
  const statements = [];
  const scopedBranches = branchRows.length ? branchRows : [{ id: 'branch-main', code: 'MAIN', name: 'الفرع الرئيسي', is_main: 1, is_active: 1 }];
  const assignedBranches = new Set(assignedBranchIds || scopedBranches.filter(row => Number(row.is_main) === 1).map(row => row.id));
  const db = {
    statements,
    prepare(sql) {
      const statement = {
        sql,
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes('SELECT tenant_id,role,is_active FROM users')) return { tenant_id: tenantId, role, is_active: isActive };
          if (sql.includes('SELECT id,role,is_active FROM users WHERE id=? AND tenant_id=?')) return this.args[1] === employeeTenant ? { id: '11111111-1111-4111-8111-111111111111', role: employeeRole, is_active: employeeActive } : null;
          if (sql.includes('FROM tenant_branches WHERE id=? AND tenant_id=?')) return this.args[1] === branchTenant ? (branchRows.find(row => row.id === this.args[0]) || null) : null;
          if (sql.includes('SELECT revision FROM app_data WHERE tenant_id=?')) return { revision: 9 };
          return null;
        },
        async all() {
          if (this.args[0] !== branchTenant && sql.includes('tenant_branches')) return { results: [] };
          if (sql.includes('FROM tenant_branches b WHERE b.tenant_id=?')) {
            const ownerView = Number(this.args[1]) === 1;
            return { results: scopedBranches.filter(row => ownerView || (assignedBranches.has(row.id) && Number(row.is_active) === 1)) };
          }
          if (sql.includes('FROM tenant_user_branches ub JOIN tenant_branches b')) {
            return { results: scopedBranches.filter(row => assignedBranches.has(row.id) && Number(row.is_active) !== 0) };
          }
          if (sql.includes('JOIN tenant_user_branches ub')) {
            return { results: scopedBranches.filter(row => assignedBranches.has(row.id) && Number(row.is_active) !== 0) };
          }
          if (sql.includes('FROM tenant_branches')) {
            if (sql.includes('id IN (')) {
              const selectedIds = new Set(this.args.slice(1));
              return { results: scopedBranches.filter(row => selectedIds.has(row.id) && Number(row.is_active) === 1) };
            }
            return { results: scopedBranches };
          }
          if (sql.includes('FROM tenant_user_branches ub')) {
            return { results: scopedBranches.filter(row => assignedBranches.has(row.id) && Number(row.is_active) !== 0) };
          }
          return { results: versions };
        },
        async run() { return { meta: { changes: 1 } }; },
      };
      statements.push(statement);
      return statement;
    },
    async batch(batchStatements) {
      this.batchStatements = batchStatements;
      return [{ meta: { changes: 1 } }, { meta: { changes: restoreChanges } }];
    },
  };
  return db;
}

function registeredDeviceDb(tenantId,userId,devices){
 const statements=[];
 const byId=new Map(devices.map(device=>[device.id,{...device}]));
 const db={
  statements,
  prepare(sql){
   const statement={sql,args:[],bind(...args){this.args=args;return this;},
    async first(){
     if(sql.includes('SELECT tenant_id,role,is_active FROM users'))return {tenant_id:tenantId,role:'owner',is_active:1};
     if(sql.includes('SELECT status,last_seen_at FROM tenant_devices WHERE id=? AND tenant_id=? AND user_id=?')){
      const item=byId.get(this.args[0]);
      return item&&item.tenant_id===this.args[1]&&item.user_id===this.args[2]?{status:item.status,last_seen_at:item.last_seen_at}:null;
     }
     if(sql.includes('SELECT id FROM tenant_devices WHERE tenant_id=? LIMIT 1')){
      return [...byId.values()].find(item=>item.tenant_id===this.args[0])||null;
     }
     if(sql.includes('SELECT id,status FROM tenant_devices WHERE id=? AND tenant_id=?')){
      const item=byId.get(this.args[0]);
      return item&&item.tenant_id===this.args[1]?{id:item.id,status:item.status}:null;
     }
     return null;
    },
    async all(){
     if(sql.includes('FROM tenant_devices d JOIN users u')){
      return {results:[...byId.values()].filter(item=>item.tenant_id===this.args[0]).map(item=>({...item,email:'owner@example.test'}))};
     }
     return {results:[]};
    },
    async run(){
     if(sql.includes('UPDATE tenant_devices SET status=COALESCE')){
      const item=byId.get(this.args[3]);
      if(item&&item.tenant_id===this.args[4]){
       if(this.args[0]!==null)item.status=this.args[0];
       if(this.args[1]!==null)item.name=this.args[1];
       return {meta:{changes:1}};
      }
      return {meta:{changes:0}};
     }
     if(sql.includes('UPDATE tenant_devices SET last_seen_at='))return {meta:{changes:1}};
     return {meta:{changes:1}};
    }
   };
   statements.push(statement);return statement;
  }
 };
 return {db,byId,statements};
}

test('owner can see and block company devices, revoked device sessions and legacy sessions are rejected', async()=>{
 const tenantId='tenant-device-isolation',userId='owner-device-user';
 const ownerDevice='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const otherDevice='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const now=new Date().toISOString();
 const {db,byId}=registeredDeviceDb(tenantId,userId,[
  {id:ownerDevice,tenant_id:tenantId,user_id:userId,name:'كمبيوتر المالك',platform:'Windows',status:'active',first_seen_at:now,last_seen_at:now,updated_at:now},
  {id:otherDevice,tenant_id:tenantId,user_id:userId,name:'موبايل موظف',platform:'Android',status:'active',first_seen_at:now,last_seen_at:now,updated_at:now}
 ]);
 const env={DB:db,SESSION_SECRET:'test-secret'};
 const ownerToken=await testCloudToken(userId,tenantId,'owner',{claims:{device:ownerDevice}});
 const list=await worker.fetch(new Request('https://cloud.example/api/devices',{headers:{Authorization:'Bearer '+ownerToken}}),env);
 assert.equal(list.status,200);
 const listed=await list.json();
 assert.equal(listed.devices.length,2);
 assert.equal(listed.devices.find(item=>item.id===ownerDevice).is_current,true);
 assert.equal(listed.devices.find(item=>item.id===otherDevice).is_current,false);

 const blocked=await worker.fetch(new Request('https://cloud.example/api/devices/'+otherDevice,{
  method:'PATCH',headers:{Authorization:'Bearer '+ownerToken,'Content-Type':'application/json'},
  body:JSON.stringify({status:'blocked'})
 }),env);
 assert.equal(blocked.status,200);
 assert.equal(byId.get(otherDevice).status,'blocked');

 const revokedToken=await testCloudToken(userId,tenantId,'owner',{claims:{device:otherDevice}});
 const revoked=await worker.fetch(new Request('https://cloud.example/api/devices',{headers:{Authorization:'Bearer '+revokedToken}}),env);
 assert.equal(revoked.status,401,'blocking a device must invalidate its existing session at the next API request');

 const legacyToken=await testCloudToken(userId,tenantId,'owner');
 const legacy=await worker.fetch(new Request('https://cloud.example/api/devices',{headers:{Authorization:'Bearer '+legacyToken}}),env);
 assert.equal(legacy.status,401,'old sessions without a device binding must be rejected after device enrollment');

 const selfBlock=await worker.fetch(new Request('https://cloud.example/api/devices/'+ownerDevice,{
  method:'PATCH',headers:{Authorization:'Bearer '+ownerToken,'Content-Type':'application/json'},
  body:JSON.stringify({status:'blocked'})
 }),env);
 assert.equal(selfBlock.status,409,'the owner cannot accidentally disable the device being used to administer the company');
 assert.equal(byId.get(ownerDevice).status,'active');
});

test('cloud backup history requires authentication and scopes its query to the authenticated tenant', async () => {
  const tenantId = 'tenant-safe-test';
  const db = fakeCloudDb(tenantId, [{ revision: 3, updated_at: '2026-12-19T00:00:00.000Z', archived_at: '2026-12-19T01:00:00.000Z' }]);
  const env = { DB: db, SESSION_SECRET: 'test-secret' };
  const unauthorized = await worker.fetch(new Request('https://cloud.example/api/versions'), env);
  assert.equal(unauthorized.status, 401);
  const token = await testCloudToken('user-safe-test', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/versions', { headers: { Authorization: 'Bearer ' + token } }), env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).versions[0].revision, 3);
  const query = db.statements.find((statement) => statement.sql.includes('FROM app_data_versions'));
  assert.deepEqual(query.args, [tenantId], 'version query must bind only the authenticated tenant');
});

test('cloud restore requires a signed-in tenant and advances data only with the supplied expected revision', async () => {
  const tenantId = 'tenant-restore-test';
  const db = fakeCloudDb(tenantId);
  const env = { DB: db, SESSION_SECRET: 'test-secret' };
  const token = await testCloudToken('user-restore-test', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/restore', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: 8, targetRevision: 4 }),
  }), env);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.revision, 9);
  assert.equal(data.restoredFrom, 4);
  assert.equal(typeof data.updatedAt, 'string');
  assert.match(data.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(db.batchStatements.length, 2, 'restore must archive the current version and update the company data atomically');
  assert.deepEqual(db.batchStatements[0].args, [data.updatedAt, tenantId, 8]);
  assert.deepEqual(db.batchStatements[1].args, [tenantId, 4, data.updatedAt, tenantId, 8, tenantId, 4]);
});


test('cloud Worker rejects a valid token whose tenant claim differs from the user record', async () => {
  const db = fakeCloudDb('tenant-real');
  const token = await testCloudToken('user-real', 'tenant-forged');
  const response = await worker.fetch(new Request('https://cloud.example/api/versions', {
    headers: { Authorization: 'Bearer ' + token },
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 401);
});

test('cloud restore returns a conflict and does not report success when the expected revision is stale', async () => {
  const tenantId = 'tenant-conflict-test';
  const db = fakeCloudDb(tenantId, [], 0);
  const token = await testCloudToken('user-conflict-test', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/restore', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: 8, targetRevision: 4 }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 409);
  const data = await response.json();
  assert.equal(data.conflict, true);
  assert.equal(db.batchStatements.length, 2);
});


test('Cloud Worker deployment requires an explicit production confirmation before remote migrations', () => {
  const workflow = readFileSync(resolve(root, '../.github/workflows/deploy-hesabatak-worker.yml'), 'utf8');
  assert.match(workflow, /workflow_dispatch:/, 'Cloudflare deployment must require an explicit manual run');
  assert.ok(workflow.includes('confirm_production_changes:'), 'production confirmation input must exist');
  assert.ok(workflow.includes('required: true'), 'production confirmation must be required');
  assert.ok(workflow.includes('type: boolean'), 'production confirmation must be a boolean');
  assert.ok(workflow.includes('default: false'), 'production confirmation must default to false');
  assert.ok(workflow.includes('CONFIRM_PRODUCTION_CHANGES: ${{ inputs.confirm_production_changes }}'), 'the dispatch input must be passed to the gate');
  assert.ok(workflow.indexOf('Require explicit production deployment confirmation') < workflow.indexOf('wrangler d1 migrations apply hesabatak-smart-db --remote'), 'confirmation must run before any remote migration');
  assert.ok(workflow.includes('CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}'), 'Cloudflare token must come from a protected GitHub Actions secret');
  assert.ok(workflow.indexOf('wrangler d1 migrations apply hesabatak-smart-db --remote') < workflow.indexOf('wrangler deploy'), 'D1 migrations must run before Worker deployment');
  assert.ok(workflow.includes('CLOUDFLARE_ACCOUNT_ID:'), 'deployment must target the configured Cloudflare account');
  assert.equal(JSON.parse(read('cloud/package.json')).type, 'module', 'Worker package must declare ES module mode');
});

test('legacy whole-company data and backup-history reads remain owner-only after module isolation', async () => {
  for (const role of ['admin', 'accountant', 'inventory', 'sales', 'cashier', 'viewer', 'unknown']) {
    const tenantId = 'tenant-read-role-' + role;
    const db = fakeCloudDb(tenantId, [{ revision: 2 }], 1, role);
    const token = await testCloudToken('user-read-' + role, tenantId);
    const headers = { Authorization: 'Bearer ' + token };
    const data = await worker.fetch(new Request('https://cloud.example/api/data', { headers }), { DB: db, SESSION_SECRET: 'test-secret' });
    const versions = await worker.fetch(new Request('https://cloud.example/api/versions', { headers }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(data.status, 403, role + ' must not read the full company data payload');
    assert.equal(versions.status, 403, role + ' must not inspect company backup history');
    assert.equal(db.statements.some(statement => /FROM app_data(?:_versions)? WHERE tenant_id=/.test(statement.sql)), false, 'denied reads must stop before querying company data');
  }
});

test('cloud data writes and restores fail closed for every role except the company owner', async () => {
  for (const role of ['admin', 'accountant', 'inventory', 'sales', 'cashier', 'viewer', 'unknown']) {
    const tenantId = 'tenant-role-' + role;
    const db = fakeCloudDb(tenantId, [], 1, role);
    const token = await testCloudToken('user-' + role, tenantId);
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const restore = await worker.fetch(new Request('https://cloud.example/api/restore', {
      method: 'POST', headers, body: JSON.stringify({ expectedRevision: 8, targetRevision: 4 }),
    }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(restore.status, 403, role + ' must not restore company data before server-side role permissions exist');
    const put = await worker.fetch(new Request('https://cloud.example/api/data', {
      method: 'PUT', headers, body: JSON.stringify({ expectedRevision: 8, payload: { simple: {}, ledger: {} } }),
    }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(put.status, 403, role + ' must not overwrite company data before server-side role permissions exist');
    assert.equal(db.batchStatements, undefined, 'denied roles must not reach a database write batch');
  }
});

test('company owner retains permission to restore and synchronize company data', async () => {
  const tenantId = 'tenant-owner-write';
  const db = fakeCloudDb(tenantId);
  const token = await testCloudToken('user-owner', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/data', {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: 8, payload: { simple: {}, ledger: {} } }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 200);
  assert.equal(db.batchStatements.length, 3);
});

test('cloud employee management is owner-only and scopes employee listing to the authenticated tenant', async () => {
  const tenantId = 'tenant-staff-owner';
  const db = fakeCloudDb(tenantId);
  const ownerToken = await testCloudToken('user-staff-owner', tenantId);
  const headers = { Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json' };
  const list = await worker.fetch(new Request('https://cloud.example/api/users', { headers }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(list.status, 200);
  const listQuery = db.statements.find(statement => statement.sql.includes('FROM users WHERE tenant_id=? ORDER BY created_at'));
  assert.deepEqual(listQuery.args, [tenantId]);
  const create = await worker.fetch(new Request('https://cloud.example/api/users', {
    method: 'POST', headers,
    body: JSON.stringify({ email: 'accountant@example.com', password: 'A-long-safe-password-2026', role: 'accountant' }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(create.status, 201);
  const result = await create.json();
  assert.equal(result.user.email, 'accountant@example.com');
  assert.equal(result.user.role, 'accountant');
  assert.equal(result.user.is_active, true);
  assert.equal('password' in result.user, false);
  const insert = db.statements.find(statement => statement.sql.includes('INSERT INTO users'));
  assert.equal(insert.args[1], tenantId, 'new employee must be assigned to the authenticated tenant');
  assert.equal(insert.args[5], 'accountant');
});

test('cloud branch registry is owner-only and creates branches under the authenticated tenant', async () => {
  const tenantId = 'tenant-branches-owner';
  const mainBranch = {
    id: '11111111-1111-4111-8111-111111111111',
    code: 'MAIN', name: 'شركة الفتح', address: '', phone: '',
    is_main: 1, is_active: 1, created_at: '2026-12-20', updated_at: '2026-12-20',
  };
  const db = fakeCloudDb(tenantId, [], 1, 'owner', 1, 1, 'accountant', tenantId, [mainBranch], tenantId);
  const token = await testCloudToken('user-branches-owner', tenantId);
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };

  const list = await worker.fetch(new Request('https://cloud.example/api/branches', { headers }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(list.status, 200);
  const listed = await list.json();
  assert.equal(listed.branches.length, 1);
  assert.equal(listed.branches[0].is_main, true);
  const listQuery = db.statements.find(statement => statement.sql.includes('FROM tenant_branches b WHERE b.tenant_id=?'));
  assert.deepEqual(listQuery.args, [tenantId, 1, 'user-branches-owner']);

  const create = await worker.fetch(new Request('https://cloud.example/api/branches', {
    method: 'POST', headers,
    body: JSON.stringify({ code: 'north', name: 'فرع الشمال', address: 'القاهرة', phone: '01000000000' }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(create.status, 201);
  const result = await create.json();
  assert.equal(result.branch.code, 'NORTH');
  assert.equal(result.branch.name, 'فرع الشمال');
  assert.equal(result.branch.is_main, false);
  const insert = db.statements.find(statement => statement.sql.includes('INSERT INTO tenant_branches'));
  assert.deepEqual(insert.args.slice(1, 6), [tenantId, 'NORTH', 'فرع الشمال', 'القاهرة', '01000000000']);
  assert.equal(insert.args[8], 'user-branches-owner');
  assert.equal(insert.args[9], tenantId);
});

test('authenticated employees can read only their company branch list but cannot manage branches', async () => {
  const tenantId = 'tenant-branches-denied';
  const branch = { id: '44444444-4444-4444-8444-444444444444', code: 'MAIN', name: 'الشركة', is_main: 1, is_active: 1 };
  const db = fakeCloudDb(tenantId, [], 1, 'accountant', 1, 1, 'accountant', tenantId, [branch], tenantId);
  const token = await testCloudToken('user-branches-denied', tenantId);
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const list = await worker.fetch(new Request('https://cloud.example/api/branches', { headers }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).branches[0].code, 'MAIN');
  const listQuery = db.statements.find(statement => statement.sql.includes('FROM tenant_branches b WHERE b.tenant_id=?'));
  assert.deepEqual(listQuery.args, [tenantId, 0, 'user-branches-denied']);
  const create = await worker.fetch(new Request('https://cloud.example/api/branches', {
    method: 'POST', headers,
    body: JSON.stringify({ code: 'EAST', name: 'فرع الشرق' }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(create.status, 403);
  assert.equal(db.statements.some(statement => statement.sql.includes('INSERT INTO tenant_branches')), false, 'employees must not create branches');
});

test('branch identifiers from another tenant cannot be listed by employee sessions', async () => {
  const tenantId = 'tenant-branches-list-a';
  const foreign = { id: '55555555-5555-4555-8555-555555555555', code: 'WEST', name: 'فرع الشركة الأخرى', is_main: 0, is_active: 1 };
  const db = fakeCloudDb(tenantId, [], 1, 'accountant', 1, 1, 'accountant', tenantId, [foreign], 'tenant-branches-list-b');
  const token = await testCloudToken('user-branches-list-a', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/branches', {
    headers: { Authorization: 'Bearer ' + token },
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).branches, []);
  const query = db.statements.find(statement => statement.sql.includes('FROM tenant_branches b WHERE b.tenant_id=?'));
  assert.deepEqual(query.args, [tenantId, 0, 'user-branches-list-a']);
});

test('branch edits are tenant-scoped and the main branch cannot be deactivated', async () => {
  const tenantId = 'tenant-branches-edit';
  const mainBranch = {
    id: '11111111-1111-4111-8111-111111111111',
    code: 'MAIN', name: 'شركة الفتح', address: '', phone: '',
    is_main: 1, is_active: 1, created_at: '2026-12-20', updated_at: '2026-12-20',
  };
  const childBranch = {
    id: '22222222-2222-4222-8222-222222222222',
    code: 'NORTH', name: 'فرع الشمال', address: '', phone: '',
    is_main: 0, is_active: 1, created_at: '2026-12-20', updated_at: '2026-12-20',
  };
  const token = await testCloudToken('user-branches-edit', tenantId);
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const db = fakeCloudDb(tenantId, [], 1, 'owner', 1, 1, 'accountant', tenantId, [mainBranch, childBranch], tenantId);

  const protectMain = await worker.fetch(new Request('https://cloud.example/api/branches/' + mainBranch.id, {
    method: 'PATCH', headers, body: JSON.stringify({ isActive: false }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(protectMain.status, 400);
  assert.equal(db.statements.some(statement => statement.sql.startsWith('UPDATE tenant_branches')), false);

  const update = await worker.fetch(new Request('https://cloud.example/api/branches/' + childBranch.id, {
    method: 'PATCH', headers, body: JSON.stringify({ name: 'فرع شمال القاهرة', address: 'مدينة نصر', phone: '0220000000' }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(update.status, 200);
  const updateResult = await update.json();
  assert.equal(updateResult.branch.name, 'فرع شمال القاهرة');
  assert.equal(updateResult.branch.address, 'مدينة نصر');
  const statement = db.statements.find(item => item.sql.startsWith('UPDATE tenant_branches'));
  assert.equal(statement.args[7], tenantId);
  assert.equal(statement.args[10], tenantId);

  const immutableCode = await worker.fetch(new Request('https://cloud.example/api/branches/' + childBranch.id, {
    method: 'PATCH', headers, body: JSON.stringify({ code: 'SOUTH' }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(immutableCode.status, 400);
});

test('branch identifiers from another tenant cannot be read or updated', async () => {
  const tenantId = 'tenant-branches-a';
  const foreignBranch = {
    id: '33333333-3333-4333-8333-333333333333',
    code: 'WEST', name: 'فرع غريب', address: '', phone: '',
    is_main: 0, is_active: 1, created_at: '2026-12-20', updated_at: '2026-12-20',
  };
  const db = fakeCloudDb(tenantId, [], 1, 'owner', 1, 1, 'accountant', tenantId, [foreignBranch], 'tenant-branches-b');
  const token = await testCloudToken('user-branches-a', tenantId);
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const list = await worker.fetch(new Request('https://cloud.example/api/branches', { headers }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).branches, []);
  const update = await worker.fetch(new Request('https://cloud.example/api/branches/' + foreignBranch.id, {
    method: 'PATCH', headers, body: JSON.stringify({ name: 'محاولة تغيير' }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(update.status, 404);
  const lookup = db.statements.find(statement => statement.sql.includes('FROM tenant_branches WHERE id=? AND tenant_id=?'));
  assert.deepEqual(lookup.args, [foreignBranch.id, tenantId]);
});

test('branch API validates branch codes, names and editable fields', async () => {
  const tenantId = 'tenant-branches-validation';
  const db = fakeCloudDb(tenantId);
  const token = await testCloudToken('user-branches-validation', tenantId);
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  for (const body of [
    { code: 'N', name: 'فرع صحيح' },
    { code: 'NORTH', name: 'س' },
    { code: 'BAD CODE', name: 'فرع صحيح' },
  ]) {
    const response = await worker.fetch(new Request('https://cloud.example/api/branches', {
      method: 'POST', headers, body: JSON.stringify(body),
    }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(response.status, 400);
  }
});

test('cloud employee creation rejects weak passwords and unsupported roles', async () => {
  const tenantId = 'tenant-staff-validation';
  const db = fakeCloudDb(tenantId);
  const token = await testCloudToken('user-staff-validation', tenantId);
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  for (const body of [
    { email: 'valid@example.com', password: 'short', role: 'accountant' },
    { email: 'valid@example.com', password: 'A-long-safe-password-2026', role: 'owner' },
    { email: 'not-an-email', password: 'A-long-safe-password-2026', role: 'cashier' },
  ]) {
    const response = await worker.fetch(new Request('https://cloud.example/api/users', { method: 'POST', headers, body: JSON.stringify(body) }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(response.status, 400);
  }
});

test('inactive cloud employees cannot authenticate even with a previously valid signed token', async () => {
  const tenantId = 'tenant-disabled-staff';
  const db = fakeCloudDb(tenantId, [], 1, 'accountant', 0);
  const token = await testCloudToken('user-disabled-staff', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/versions', { headers: { Authorization: 'Bearer ' + token } }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 401);
});

test('cloud employee management endpoints reject non-owner roles', async () => {
  const tenantId = 'tenant-staff-forbidden';
  const db = fakeCloudDb(tenantId, [], 1, 'accountant');
  const token = await testCloudToken('user-staff-forbidden', tenantId);
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const list = await worker.fetch(new Request('https://cloud.example/api/users', { headers }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(list.status, 403);
  const create = await worker.fetch(new Request('https://cloud.example/api/users', { method: 'POST', headers, body: JSON.stringify({ email: 'x@example.com', password: 'A-long-safe-password-2026', role: 'cashier' }) }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(create.status, 403);
});

test('employee active-status migration is included in the cloud migration sequence', () => {
  const migration = read('cloud/migrations/0003_user_status.sql');
  assert.match(migration, /ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1/);
  assert.match(migration, /idx_users_tenant_active/);
});

test('company owner can change employee role and deactivate access in one scoped update', async () => {
  const tenantId = 'tenant-staff-update';
  const db = fakeCloudDb(tenantId);
  const token = await testCloudToken('user-staff-update', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/users/11111111-1111-4111-8111-111111111111', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'cashier', isActive: false }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.user.role, 'cashier');
  assert.equal(result.user.is_active, false);
  const update = db.statements.find(statement => statement.sql.startsWith('UPDATE users SET role='));
  assert.deepEqual(update.args, ['cashier', 0, '11111111-1111-4111-8111-111111111111', tenantId]);
  assert.match(update.sql, /role!='owner'/, 'owner account must not be editable through employee management');
});

test('changing an inactive employee role does not reactivate the account', async () => {
  const tenantId = 'tenant-staff-role-only';
  const db = fakeCloudDb(tenantId, [], 1, 'owner', 1, 0);
  const token = await testCloudToken('user-staff-role-only', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/users/11111111-1111-4111-8111-111111111111', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'sales' }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 200);
  const update = db.statements.find(statement => statement.sql.startsWith('UPDATE users SET role='));
  assert.equal(update.args[1], 0, 'role-only update must preserve inactive status');
});

test('cloud authorization trusts the current database role rather than a stale owner claim in the JWT', async () => {
  const tenantId = 'tenant-role-refresh';
  const db = fakeCloudDb(tenantId, [], 1, 'accountant');
  const staleOwnerToken = await testCloudToken('user-role-refresh', tenantId, 'owner');
  const response = await worker.fetch(new Request('https://cloud.example/api/restore', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + staleOwnerToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: 8, targetRevision: 4 }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 403, 'a stale JWT owner claim must not grant owner-only restore permissions');
  assert.equal(db.batchStatements, undefined, 'unauthorized restore must not mutate version history');
});

test('employee management cannot edit an employee belonging to another tenant', async () => {
  const tenantId = 'tenant-owner-isolated';
  const db = fakeCloudDb(tenantId, [], 1, 'owner', 1, 1, 'accountant', 'different-tenant');
  const token = await testCloudToken('user-owner-isolated', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/users/11111111-1111-4111-8111-111111111111', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'sales' }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 404);
  const update = db.statements.find(statement => statement.sql.startsWith('UPDATE users SET role='));
  assert.equal(update, undefined, 'cross-tenant employee must never reach the update statement');
});

test('employee management refuses to modify the company owner account', async () => {
  const tenantId = 'tenant-owner-protected';
  const db = fakeCloudDb(tenantId, [], 1, 'owner', 1, 1, 'owner');
  const token = await testCloudToken('user-owner-protected', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/users/11111111-1111-4111-8111-111111111111', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isActive: false }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 403);
  const update = db.statements.find(statement => statement.sql.startsWith('UPDATE users SET role='));
  assert.equal(update, undefined, 'owner account must not reach the update statement');
});

test('non-owner employees cannot change roles or deactivate other accounts', async () => {
  const tenantId = 'tenant-staff-no-admin';
  const db = fakeCloudDb(tenantId, [], 1, 'admin');
  const token = await testCloudToken('user-staff-no-admin', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/users/11111111-1111-4111-8111-111111111111', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'viewer', isActive: false }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 403);
  const update = db.statements.find(statement => statement.sql.startsWith('UPDATE users SET role='));
  assert.equal(update, undefined);
});

test('cloud login query excludes deactivated employees', () => {
  const source = read('cloud/src/worker.js');
  assert.ok(source.includes('WHERE u.email=? AND u.is_active=1'));
});

test('cloud team page provides its own owner login and keeps cloud employee administration outside local PIN-only panels', () => {
  const page = read('team.html');
  assert.ok(page.includes('id="cloudStaffLogin"'));
  assert.ok(page.includes("fetch(base+path"));
  assert.ok(page.includes("'/api/login'"));
  assert.ok(page.includes("'/api/users'"));
  assert.ok(page.includes("'/api/users/'+encodeURIComponent(user.id)"));
  assert.ok(!page.includes('<script src="cloud-sync.js"></script>'), 'team page must not start cloud-sync without its required sync controls');
  assert.ok(page.indexOf('id="cloudStaffPanel"') < page.indexOf('id="adminArea"'), 'cloud employee administration must be available independently of the local PIN panel');
});


test('cloud login rejects malformed emails and oversized passwords before querying users or running PBKDF2', async () => {
  const tenantId = 'tenant-login-input-limits';
  const db = fakeCloudDb(tenantId);
  const env = { DB: db, SESSION_SECRET: 'test-secret' };
  for (const body of [
    { email: 'not-an-email', password: 'some-password' },
    { email: 'a'.repeat(250) + '@example.com', password: 'some-password' },
    { email: 'valid@example.com', password: 'x'.repeat(201) },
    { email: 'valid@example.com', password: '' },
  ]) {
    const response = await worker.fetch(new Request('https://cloud.example/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }), env);
    assert.equal(response.status, 400);
  }
  assert.equal(db.statements.length, 0, 'invalid login inputs must be rejected before database access');
});


test('cloud company registration rejects overlong email addresses before database access', async () => {
  const db = fakeCloudDb('tenant-register-email-limit');
  const response = await worker.fetch(new Request('https://cloud.example/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'شركة اختبار',
      email: 'a'.repeat(245) + '@example.com',
      password: 'A-long-safe-password-2026',
    }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 400);
  assert.equal(db.statements.length, 0, 'invalid registration email must be rejected before database access');
});


test('unauthenticated company data and backup-history reads return 401 before querying protected records', async () => {
  const db = fakeCloudDb('tenant-unauthenticated-reads');
  const env = { DB: db, SESSION_SECRET: 'test-secret' };
  for (const path of ['/api/data', '/api/versions']) {
    const response = await worker.fetch(new Request('https://cloud.example' + path), env);
    assert.equal(response.status, 401, path + ' must require a valid session');
  }
  assert.equal(db.statements.length, 0, 'unauthenticated requests must not query company data or backup history');
});


test('legacy whole-company data, versions and restore APIs remain owner-only for employees', async () => {
  const tenantId = 'tenant-legacy-package-owner-only';
  const token = await testCloudToken('employee-legacy-package', tenantId);
  const headers = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json'
  };
  const cases = [
    { path: '/api/data', method: 'GET' },
    { path: '/api/versions', method: 'GET' },
    {
      path: '/api/data',
      method: 'PUT',
      body: { expectedRevision: 9, payload: { simple: {}, ledger: {} } }
    },
    {
      path: '/api/restore',
      method: 'POST',
      body: { expectedRevision: 9, targetRevision: 3 }
    }
  ];

  for (const item of cases) {
    const db = fakeCloudDb(tenantId, [], 1, 'accountant');
    const response = await worker.fetch(new Request('https://cloud.example' + item.path, {
      method: item.method,
      headers,
      ...(item.body ? { body: JSON.stringify(item.body) } : {})
    }), { DB: db, SESSION_SECRET: 'test-secret' });

    assert.equal(response.status, 403, item.method + ' ' + item.path + ' must remain owner-only');
    assert.equal(db.batchStatements, undefined, 'employee requests must not mutate company data or backup history');
    assert.equal(
      db.statements.some(statement =>
        statement.sql.includes('FROM app_data WHERE') ||
        statement.sql.includes('FROM app_data_versions')
      ),
      false,
      'employee requests must be denied before reading the whole-company payload or version history'
    );
  }
});

test('legacy simple ledger and local team PIN data keep separate storage keys from the double-entry module ledger', () => {
  const home = read('index.html');
  const team = read('team.html');
  const accounting = read('accounting.html');
  const simpleCloud = read('cloud-sync.js');
  assert.ok(home.includes("const KEY='hesabatak_smart_v1'"));
  assert.ok(team.includes("KEY='hesabatak_team_v1'"));
  assert.ok(accounting.includes("const KEY='hesabatak_double_entry_v1'"));
  assert.ok(simpleCloud.includes("simple:'hesabatak_smart_v1',ledger:'hesabatak_double_entry_v1'"));
  assert.ok(!team.includes('<script src="cloud-sync.js"></script>'), 'local PIN data must not enter the whole-company sync panel');
});


test('cloud employee creation rejects overlong email before checking duplicates or deriving a password hash', async () => {
  const tenantId = 'tenant-staff-email-limit';
  const db = fakeCloudDb(tenantId);
  const token = await testCloudToken('user-staff-email-limit', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/users', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'a'.repeat(245) + '@example.com',
      password: 'A-long-safe-password-2026',
      role: 'accountant',
    }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 400);
  assert.equal(db.statements.length, 2, 'session user and legacy-device checks may run; duplicate-email lookup must not run');
  assert.match(db.statements[0].sql, /SELECT tenant_id,role,is_active FROM users/);
});


function moduleCloudDb(options={}) {
 const tenantId=options.tenantId||"tenant-module-test",role=options.role||"owner",employeeId=options.employeeId||"employee-module-test",employeeRole=options.employeeRole||"accountant",employeeTenant=options.employeeTenant||tenantId,revokePermissionBeforeWrite=options.revokePermissionBeforeWrite||null,revokePermissionBeforeRead=options.revokePermissionBeforeRead||null;
 const permissions=(options.permissions||[]).map(row=>({...row})),moduleRows={...(options.moduleRows||{})},moduleVersions=options.moduleVersions||[],statements=[];
 const branchRows=(options.branchRows||[{id:"branch-main",code:"MAIN",name:"الفرع الرئيسي",is_active:1,is_main:1}]).map(row=>({...row}));
 const assignedBranchIds=new Set(options.assignedBranchIds||branchRows.filter(row=>Number(row.is_main)===1).map(row=>row.id));
 const db={statements,prepare(sql){
  const statement={sql,args:[],bind(...args){this.args=args;return this;},
   async first(){
    if(sql.includes("SELECT tenant_id,role,is_active FROM users WHERE id=?"))return {tenant_id:tenantId,role,is_active:options.isActive===undefined?1:options.isActive};
    if(sql.includes("SELECT id,role FROM users WHERE id=? AND tenant_id=?"))return this.args[0]===employeeId&&this.args[1]===employeeTenant?{id:employeeId,role:employeeRole}:null;
    if(sql.includes("SELECT can_read,can_write FROM tenant_module_permissions"))return permissions.find(row=>row.tenant_id===this.args[0]&&row.user_id===this.args[1]&&row.module_key===this.args[2])||null;
    if(sql.includes("AS authorized")&&sql.includes("LEFT JOIN tenant_module_data")){
     const [userId,userTenant,moduleKey,dataTenant,dataModule]=this.args;
     if(revokePermissionBeforeRead===moduleKey){for(let i=permissions.length-1;i>=0;i--)if(permissions[i].tenant_id===userTenant&&permissions[i].user_id===userId&&permissions[i].module_key===moduleKey)permissions.splice(i,1);}
     const row=moduleRows[moduleKey]||null,active=options.isActive===undefined?1:options.isActive;
     const authorized=userTenant===tenantId&&dataTenant===tenantId&&dataModule===moduleKey&&active===1&&(role==="owner"||permissions.some(p=>p.tenant_id===userTenant&&p.user_id===userId&&p.module_key===moduleKey&&p.can_read===1));
     return {revision:authorized?(row?.revision??null):null,payload:authorized?(row?.payload??null):null,updated_at:authorized?(row?.updated_at??null):null,authorized:authorized?1:0};
    }
    if(sql.includes("SELECT revision,payload FROM tenant_module_data WHERE tenant_id=? AND module_key=?"))return moduleRows[this.args[1]]||null;
    if(sql.includes("SELECT revision,payload,updated_at FROM tenant_module_data"))return moduleRows[this.args[1]]||null;
    if(sql.includes("SELECT revision FROM tenant_module_data"))return moduleRows[this.args[1]]?{revision:moduleRows[this.args[1]].revision}:null;
    return null;
   },
   async all(){
    if(sql.includes("tenant_module_data_versions"))return {results:moduleVersions};
    if(sql.includes("SELECT module_key,can_read,can_write FROM tenant_module_permissions"))return {results:permissions.filter(row=>row.tenant_id===this.args[0]&&row.user_id===this.args[1])};
    if(sql.includes("FROM tenant_branches b WHERE b.tenant_id=?")){const ownerView=Number(this.args[1])===1;return {results:branchRows.filter(row=>ownerView||(assignedBranchIds.has(row.id)&&Number(row.is_active)===1))}}
    if(sql.includes("FROM tenant_user_branches ub JOIN tenant_branches b"))return {results:branchRows.filter(row=>assignedBranchIds.has(row.id)&&Number(row.is_active)!==0)};
    if(sql.includes("JOIN tenant_user_branches"))return {results:branchRows.filter(row=>assignedBranchIds.has(row.id)&&Number(row.is_active)!==0)};
    if(sql.includes("FROM tenant_branches")){
     if(sql.includes("id IN ("))return {results:branchRows.filter(row=>this.args.slice(1).includes(row.id)&&Number(row.is_active)!==0)};
     if(sql.includes("EXISTS(SELECT 1 FROM tenant_user_branches"))return {results:branchRows.filter(row=>(role==="owner"||assignedBranchIds.has(row.id))&&(role==="owner"||Number(row.is_active)!==0))};
     return {results:branchRows.filter(row=>this.args[0]===tenantId)};
    }
    return {results:[]};
   },
   async run(){
    if(sql.startsWith("INSERT INTO tenant_module_data")&&sql.includes("?=0 OR EXISTS")){
     const [tenantArg,key,payload,updatedAt,expected] = this.args;
     const authOffset=7,userId=this.args[authOffset],tenantCheck=this.args[authOffset+1],roleArg=this.args[authOffset+2],bypassRole=this.args[authOffset+3];
     const permissionTenant=this.args[authOffset+4],permissionUser=this.args[authOffset+5],permissionModule=this.args[authOffset+6];
     const authorized=tenantArg===tenantId&&tenantCheck===tenantId&&roleArg===role&&(bypassRole==="owner"||permissions.some(row=>row.tenant_id===permissionTenant&&row.user_id===permissionUser&&row.module_key===permissionModule&&row.can_write===1));
     if(!authorized)return {meta:{changes:0}};
     const row=moduleRows[key];
     if(expected===0){if(row)return {meta:{changes:0}};moduleRows[key]={revision:1,payload,updated_at:updatedAt};return {meta:{changes:1}}}
     if(!row||row.revision!==expected)return {meta:{changes:0}};
     moduleRows[key]={revision:row.revision+1,payload,updated_at:updatedAt};return {meta:{changes:1}};
    }
    if(sql.startsWith("INSERT INTO tenant_module_data")||sql.startsWith("UPDATE tenant_module_data")){
     const isInsert=sql.startsWith("INSERT INTO"),key=this.args[isInsert?1:3],authOffset=isInsert?4:5;
     if(revokePermissionBeforeWrite===key){for(let i=permissions.length-1;i>=0;i--)if(permissions[i].module_key===key)permissions.splice(i,1);}
     const userId=this.args[authOffset],tenantArg=this.args[authOffset+1],roleArg=this.args[authOffset+2],bypassRole=this.args[authOffset+3];
     const permissionTenant=this.args[authOffset+4],permissionUser=this.args[authOffset+5],permissionModule=this.args[authOffset+6];
     const authorized=tenantArg===tenantId&&roleArg===role&&(bypassRole==="owner"||permissions.some(row=>row.tenant_id===permissionTenant&&row.user_id===permissionUser&&row.module_key===permissionModule&&row.can_write===1));
     if(!authorized)return {meta:{changes:0}};
     if(isInsert){if(moduleRows[key])return {meta:{changes:0}};moduleRows[key]={revision:1,payload:this.args[2],updated_at:this.args[3]};return {meta:{changes:1}}}
     const row=moduleRows[key],expected=this.args[4];if(!row||row.revision!==expected)return {meta:{changes:0}};
     moduleRows[key]={revision:row.revision+1,payload:this.args[0],updated_at:this.args[1]};return {meta:{changes:1}};
    }
    if(sql.startsWith("DELETE FROM tenant_user_branches")){assignedBranchIds.clear();return {meta:{changes:1}}}
    if(sql.startsWith("INSERT INTO tenant_user_branches")){assignedBranchIds.add(this.args[2]);return {meta:{changes:1}}}
    if(sql.startsWith("DELETE FROM tenant_module_permissions")){for(let i=permissions.length-1;i>=0;i--)if(permissions[i].tenant_id===this.args[0]&&permissions[i].user_id===this.args[1])permissions.splice(i,1);return {meta:{changes:1}}}
    if(sql.startsWith("INSERT INTO tenant_module_permissions")){permissions.push({tenant_id:this.args[0],user_id:this.args[1],module_key:this.args[2],can_read:this.args[3],can_write:this.args[4]});return {meta:{changes:1}}}
    return {meta:{changes:1}};
   }};
  statements.push(statement);return statement;
 },async batch(batchStatements){const results=[];for(const statement of batchStatements)results.push(await statement.run());return results;}};
 db.moduleRows=moduleRows;db.permissions=permissions;db.assignments=assignedBranchIds;return db;
}
test('branch payload filtering restricts accounting and sales rows to assigned branches', () => {
  const accounting = filterBranchScopedPayload('accounting', {
    accounts: [{ code: '1110' }],
    entries: [
      { id: 'JE-MAIN', branchCode: 'MAIN' },
      { id: 'JE-NORTH', branchCode: 'NORTH' },
      { id: 'JE-SOUTH', branchCode: 'SOUTH' },
    ],
  }, new Set(['NORTH']));
  assert.deepEqual(accounting.entries.map(row => row.id), ['JE-NORTH']);
  assert.deepEqual(accounting.accounts, [{ code: '1110' }], 'company chart of accounts remains shared');
  const sales = filterBranchScopedPayload('sales', {
    documents: [
      { id: 'INV-MAIN', branchCode: 'MAIN' },
      { id: 'INV-NORTH', branchCode: 'NORTH' },
    ],
  }, ['NORTH']);
  assert.deepEqual(sales.documents.map(row => row.id), ['INV-NORTH']);
});

test('branch inventory reads expose only assigned warehouses and recompute branch stock quantities', () => {
  const result = filterBranchScopedPayload('inventory', {
    warehouses: [
      { id: 'WH-MAIN', branchCode: 'MAIN' },
      { id: 'WH-NORTH', branchCode: 'NORTH' },
      { id: 'WH-SOUTH', branchCode: 'SOUTH' },
    ],
    products: [
      { sku: 'A', qty: 19, warehouseQty: { 'WH-MAIN': 10, 'WH-NORTH': 7, 'WH-SOUTH': 2 } },
    ],
  }, ['NORTH']);
  assert.deepEqual(result.warehouses.map(row => row.id), ['WH-NORTH']);
  assert.deepEqual(result.products[0].warehouseQty, { 'WH-NORTH': 7 });
  assert.equal(result.products[0].qty, 7);
});

test('branch scoped merge preserves inaccessible rows and refuses edits to another branch', () => {
  const existing = {
    entries: [
      { id: 'JE-MAIN', branchCode: 'MAIN', memo: 'main original' },
      { id: 'JE-NORTH', branchCode: 'NORTH', memo: 'north original' },
    ],
  };
  const merged = mergeBranchScopedPayload('accounting', existing, {
    entries: [{ id: 'JE-NORTH', branchCode: 'NORTH', memo: 'north updated' }],
  }, { codes: new Set(['NORTH']), isOwner: false });
  assert.deepEqual(merged.entries, [
    { id: 'JE-MAIN', branchCode: 'MAIN', memo: 'main original' },
    { id: 'JE-NORTH', branchCode: 'NORTH', memo: 'north updated' },
  ]);
  assert.throws(() => mergeBranchScopedPayload('accounting', existing, {
    entries: [{ id: 'JE-MAIN', branchCode: 'MAIN', memo: 'tampered' }],
  }, { codes: new Set(['NORTH']), isOwner: false }), error => error.code === 'BRANCH_ACCESS_DENIED');
  assert.throws(() => mergeBranchScopedPayload('accounting', existing, {
    entries: [{ id: 'JE-NORTH', branchCode: 'SOUTH', memo: 'moved between branches' }],
  }, { codes: new Set(['NORTH', 'SOUTH']), isOwner: false }), error => error.code === 'BRANCH_ACCESS_DENIED',
  'even an employee assigned to both branches cannot move an existing record between branches');
  const ownerMove = mergeBranchScopedPayload('accounting', existing, {
    entries: [{ id: 'JE-NORTH', branchCode: 'SOUTH', memo: 'owner moved record' }],
  }, { codes: new Set(['MAIN', 'NORTH', 'SOUTH']), isOwner: true });
  assert.equal(ownerMove.entries.find(row => row.id === 'JE-NORTH').branchCode, 'SOUTH');
});

test('branch inventory reads expose only the assigned branch average cost', () => {
  const result = filterBranchScopedPayload('inventory', {
    warehouses: [
      { id: 'WH-MAIN', branchCode: 'MAIN' },
      { id: 'WH-NORTH', branchCode: 'NORTH' },
      { id: 'WH-SOUTH', branchCode: 'SOUTH' },
    ],
    products: [{
      sku: 'A', qty: 19, costMinor: 2368,
      warehouseQty: { 'WH-MAIN': 10, 'WH-NORTH': 7, 'WH-SOUTH': 2 },
      branchCostMinor: { MAIN: 1000, NORTH: 2500, SOUTH: 4000 },
    }],
  }, ['NORTH']);
  assert.deepEqual(result.warehouses.map(row => row.id), ['WH-NORTH']);
  assert.deepEqual(result.products[0].warehouseQty, { 'WH-NORTH': 7 });
  assert.deepEqual(result.products[0].branchCostMinor, { NORTH: 2500 });
  assert.equal(result.products[0].costMinor, 2500, 'company-wide average must not be exposed to a single-branch employee');
  assert.equal(result.products[0].qty, 7);
});

test('branch inventory merge preserves hidden branch costs and recalculates weighted company cost', () => {
  const existing = {
    warehouses: [
      { id: 'WH-MAIN', branchCode: 'MAIN' },
      { id: 'WH-NORTH', branchCode: 'NORTH' },
      { id: 'WH-SOUTH', branchCode: 'SOUTH' },
    ],
    products: [{
      sku: 'A', name: 'منتج', qty: 16, costMinor: 1875,
      warehouseQty: { 'WH-MAIN': 10, 'WH-NORTH': 4, 'WH-SOUTH': 2 },
      branchCostMinor: { MAIN: 1000, NORTH: 2500, SOUTH: 4000 },
    }],
  };
  const merged = mergeBranchScopedPayload('inventory', existing, {
    warehouses: [{ id: 'WH-NORTH', branchCode: 'NORTH', name: 'مخزن شمال معدل' }],
    products: [{
      sku: 'A', name: 'منتج معدل', costMinor: 999999,
      warehouseQty: { 'WH-NORTH': 8 },
      branchCostMinor: { NORTH: 3000 },
    }],
  }, { codes: new Set(['NORTH']), isOwner: false });
  const product = merged.products[0];
  assert.deepEqual(product.warehouseQty, { 'WH-MAIN': 10, 'WH-NORTH': 8, 'WH-SOUTH': 2 });
  assert.deepEqual(product.branchCostMinor, { MAIN: 1000, NORTH: 3000, SOUTH: 4000 });
  assert.equal(product.qty, 20);
  assert.equal(product.costMinor, 2100, 'legacy company average is derived from every branch stock and cost, not trusted from the employee request');

  assert.throws(() => mergeBranchScopedPayload('inventory', existing, {
    warehouses: [{ id: 'WH-NORTH', branchCode: 'NORTH' }],
    products: [{
      sku: 'A', warehouseQty: { 'WH-NORTH': 8 },
      branchCostMinor: { NORTH: 3000, MAIN: 9999 },
    }],
  }, { codes: new Set(['NORTH']), isOwner: false }), error => error.code === 'BRANCH_ACCESS_DENIED',
  'employees cannot change another branch average even when they send the full map manually');
});

test('new branch-created products do not seed costs into unassigned branches', () => {
  const existing = {
    warehouses: [
      { id: 'WH-MAIN', branchCode: 'MAIN' },
      { id: 'WH-NORTH', branchCode: 'NORTH' },
      { id: 'WH-SOUTH', branchCode: 'SOUTH' },
    ],
    products: [],
  };
  const merged = mergeBranchScopedPayload('inventory', existing, {
    warehouses: [{ id: 'WH-NORTH', branchCode: 'NORTH' }],
    products: [{
      sku: 'NEW-NORTH', name: 'صنف جديد', costMinor: 1750,
      branchCostMinor: { NORTH: 1750 },
      warehouseQty: { 'WH-NORTH': 0 },
    }],
  }, { codes: new Set(['NORTH']), isOwner: false });
  assert.deepEqual(merged.products[0].branchCostMinor, { NORTH: 1750 });
  assert.equal(Object.hasOwn(merged.products[0].branchCostMinor, 'MAIN'), false);
  assert.equal(Object.hasOwn(merged.products[0].branchCostMinor, 'SOUTH'), false);
});

test('branch inventory merge rejects invalid negative or unsafe branch unit costs', () => {
  const existing = {
    warehouses: [{ id: 'WH-NORTH', branchCode: 'NORTH' }],
    products: [{ sku: 'A', qty: 1, warehouseQty: { 'WH-NORTH': 1 }, branchCostMinor: { NORTH: 1000 }, costMinor: 1000 }],
  };
  for (const invalidCost of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => mergeBranchScopedPayload('inventory', existing, {
      warehouses: existing.warehouses,
      products: [{ sku: 'A', qty: 1, warehouseQty: { 'WH-NORTH': 1 }, branchCostMinor: { NORTH: invalidCost } }],
    }, { codes: new Set(['NORTH']), isOwner: false }), /متوسط تكلفة الفرع غير صالح/);
  }
});

test('branch scoped inventory merge preserves other branch stock and blocks unauthorized warehouse writes', () => {
  const existing = {
    warehouses: [
      { id: 'WH-MAIN', branchCode: 'MAIN' },
      { id: 'WH-NORTH', branchCode: 'NORTH' },
    ],
    products: [
      { sku: 'A', name: 'منتج', warehouseQty: { 'WH-MAIN': 10, 'WH-NORTH': 4 }, qty: 14 },
    ],
  };
  const merged = mergeBranchScopedPayload('inventory', existing, {
    warehouses: [{ id: 'WH-NORTH', branchCode: 'NORTH', name: 'مخزن شمال معدل' }],
    products: [{ sku: 'A', name: 'منتج معدل', warehouseQty: { 'WH-NORTH': 8 }, qty: 8 }],
  }, { codes: new Set(['NORTH']), isOwner: false });
  assert.deepEqual(merged.warehouses.map(row => row.id), ['WH-MAIN', 'WH-NORTH']);
  assert.equal(merged.warehouses[1].name, 'مخزن شمال معدل');
  assert.deepEqual(merged.products[0].warehouseQty, { 'WH-MAIN': 10, 'WH-NORTH': 8 });
  assert.equal(merged.products[0].qty, 18);
  assert.throws(() => mergeBranchScopedPayload('inventory', existing, {
    warehouses: existing.warehouses,
    products: [{ sku: 'A', name: 'منتج', warehouseQty: { 'WH-MAIN': 99, 'WH-NORTH': 8 } }],
  }, { codes: new Set(['NORTH']), isOwner: false }), error => error.code === 'BRANCH_ACCESS_DENIED');
});

test('module data API filters branch reads and preserves unauthorized branch rows on employee writes', async () => {
  const tenantId = 'tenant-module-branch-employee';
  const employeeId = 'employee-module-branch';
  const existingPayload = {
    accounts: [{ code: '1110', name: 'نقدية' }],
    entries: [
      { id: 'JE-MAIN', branchCode: 'MAIN', description: 'قيد رئيسي' },
      { id: 'JE-NORTH', branchCode: 'NORTH', description: 'قيد شمال' },
    ],
  };
  const db = moduleCloudDb({
    tenantId, role: 'accountant', employeeId, employeeRole: 'accountant',
    branchRows: [
      { id: 'branch-main', code: 'MAIN', is_main: 1, is_active: 1 },
      { id: 'branch-north', code: 'NORTH', is_main: 0, is_active: 1 },
      { id: 'branch-south', code: 'SOUTH', is_main: 0, is_active: 1 },
    ],
    assignedBranchIds: ['branch-north'],
    permissions: [{ tenant_id: tenantId, user_id: employeeId, module_key: 'accounting', can_read: 1, can_write: 1 }],
    moduleRows: { accounting: { revision: 4, payload: JSON.stringify(existingPayload), updated_at: '2026-12-20T00:00:00.000Z' } },
  });
  const token = await testCloudToken(employeeId, tenantId);
  const env = { DB: db, SESSION_SECRET: 'test-secret' };
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };

  const read = await worker.fetch(new Request('https://cloud.example/api/modules/accounting/data', { headers }), env);
  assert.equal(read.status, 200);
  const readData = await read.json();
  assert.deepEqual(readData.payload.entries.map(row => row.id), ['JE-NORTH']);
  assert.deepEqual(readData.payload.accounts, existingPayload.accounts);

  const save = await worker.fetch(new Request('https://cloud.example/api/modules/accounting/data', {
    method: 'PUT', headers,
    body: JSON.stringify({ expectedRevision: 4, payload: { ...readData.payload, entries: [
      { id: 'JE-NORTH', branchCode: 'NORTH', description: 'تعديل شمال' },
      { id: 'JE-NORTH-NEW', branchCode: 'NORTH', description: 'قيد شمال جديد' },
    ] } }),
  }), env);
  assert.equal(save.status, 200);
  const saved = JSON.parse(db.moduleRows.accounting.payload);
  assert.deepEqual(saved.entries.map(row => row.id), ['JE-MAIN', 'JE-NORTH', 'JE-NORTH-NEW']);
  assert.equal(saved.entries[0].description, 'قيد رئيسي');

  const forbidden = await worker.fetch(new Request('https://cloud.example/api/modules/accounting/data', {
    method: 'PUT', headers,
    body: JSON.stringify({ expectedRevision: 5, payload: { ...readData.payload, entries: [
      { id: 'JE-MAIN', branchCode: 'MAIN', description: 'تعديل غير مصرح' },
    ] } }),
  }), env);
  assert.equal(forbidden.status, 403);
  const afterDenied = JSON.parse(db.moduleRows.accounting.payload);
  assert.equal(afterDenied.entries.find(row => row.id === 'JE-MAIN').description, 'قيد رئيسي');
});

test('module inventory API exposes only assigned warehouse stock and preserves other branch stock on writes', async () => {
  const tenantId = 'tenant-inventory-branch';
  const employeeId = 'employee-inventory-branch';
  const existingPayload = {
    warehouses: [
      { id: 'WH-MAIN', name: 'الرئيسي', branchCode: 'MAIN', is_active: true },
      { id: 'WH-NORTH', name: 'الشمال', branchCode: 'NORTH', is_active: true },
    ],
    products: [
      { sku: 'A', name: 'منتج', qty: 14, warehouseQty: { 'WH-MAIN': 10, 'WH-NORTH': 4 } },
    ],
  };
  const db = moduleCloudDb({
    tenantId, role: 'inventory', employeeId, employeeRole: 'inventory',
    branchRows: [
      { id: 'branch-main', code: 'MAIN', is_main: 1, is_active: 1 },
      { id: 'branch-north', code: 'NORTH', is_main: 0, is_active: 1 },
    ],
    assignedBranchIds: ['branch-north'],
    permissions: [{ tenant_id: tenantId, user_id: employeeId, module_key: 'inventory', can_read: 1, can_write: 1 }],
    moduleRows: { inventory: { revision: 2, payload: JSON.stringify(existingPayload), updated_at: '2026-12-20T00:00:00.000Z' } },
  });
  const token = await testCloudToken(employeeId, tenantId);
  const env = { DB: db, SESSION_SECRET: 'test-secret' };
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const read = await worker.fetch(new Request('https://cloud.example/api/modules/inventory/data', { headers }), env);
  assert.equal(read.status, 200);
  const payload = (await read.json()).payload;
  assert.deepEqual(payload.warehouses.map(row => row.id), ['WH-NORTH']);
  assert.equal(payload.products[0].qty, 4);
  assert.deepEqual(payload.products[0].warehouseQty, { 'WH-NORTH': 4 });

  const save = await worker.fetch(new Request('https://cloud.example/api/modules/inventory/data', {
    method: 'PUT', headers,
    body: JSON.stringify({ expectedRevision: 2, payload: {
      warehouses: [{ id: 'WH-NORTH', name: 'الشمال الجديد', branchCode: 'NORTH', is_active: true }],
      products: [{ sku: 'A', name: 'منتج معدل', warehouseQty: { 'WH-NORTH': 8 }, qty: 8 }],
    } }),
  }), env);
  assert.equal(save.status, 200);
  const saved = JSON.parse(db.moduleRows.inventory.payload);
  assert.deepEqual(saved.warehouses.map(row => row.id), ['WH-MAIN', 'WH-NORTH']);
  assert.deepEqual(saved.products[0].warehouseQty, { 'WH-MAIN': 10, 'WH-NORTH': 8 });
  assert.equal(saved.products[0].qty, 18);
});

test('only the company owner can restore a whole module snapshot across branches', async () => {
  const tenantId = 'tenant-branch-restore';
  const db = fakeCloudDb(tenantId, [], 1, 'accountant');
  const token = await testCloudToken('user-branch-restore-staff', tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/modules/accounting/restore', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: 8, targetRevision: 4 }),
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 403);
  assert.equal(db.statements.some(statement => statement.sql.startsWith('UPDATE tenant_module_data')), false,
    'employees must not restore a whole-company module payload');
});

test('module data reads use only the requested tenant module store and never fall back to legacy company data',async()=>{
 const tenantId="tenant-module-owner",db=moduleCloudDb({tenantId,moduleRows:{inventory:{revision:3,payload:JSON.stringify({items:[{sku:"A-1",qty:5}]}),updated_at:"2026-12-19T00:00:00.000Z"}}});
 const token=await testCloudToken("user-module-owner",tenantId);
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/inventory/data",{headers:{Authorization:"Bearer "+token}}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,200);const data=await response.json();assert.equal(data.revision,3);assert.equal(data.payload.items[0].qty,5);
 assert.deepEqual(db.statements.find(s=>s.sql.includes("LEFT JOIN tenant_module_data")).args,["user-module-owner",tenantId,"inventory",tenantId,"inventory"]);
 assert.equal(db.statements.some(s=>s.sql.includes("FROM app_data WHERE")),false);
});

test('module data is denied by default to employees and denial happens before reading module payload',async()=>{
 const tenantId="tenant-module-deny",db=moduleCloudDb({tenantId,role:"accountant",employeeId:"user-module-deny"});
 const token=await testCloudToken("user-module-deny",tenantId);
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/accounting/data",{headers:{Authorization:"Bearer "+token}}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,403);assert.equal(db.statements.some(s=>s.sql.includes("FROM tenant_module_data")),false);
});

test('module reads recheck current read permission in the same D1 query that loads the payload',async()=>{
 const tenantId="tenant-module-read-race",employeeId="employee-read-race",db=moduleCloudDb({tenantId,role:"accountant",employeeId,revokePermissionBeforeRead:"inventory",
  permissions:[{tenant_id:tenantId,user_id:employeeId,module_key:"inventory",can_read:1,can_write:0}],
  moduleRows:{inventory:{revision:4,payload:JSON.stringify({items:[{sku:"private",qty:8}]}),updated_at:"now"}}
 });
 const token=await testCloudToken(employeeId,tenantId),headers={Authorization:"Bearer "+token};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/inventory/data",{headers}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,403,"a permission revoked after the initial check must fail closed at the data query");
 const result=await response.json();assert.equal(result.payload,undefined,"the module payload must not be returned to the revoked employee");
 const read=db.statements.find(s=>s.sql.includes("AS authorized")&&s.sql.includes("LEFT JOIN tenant_module_data"));
 assert.ok(read.sql.includes("u.is_active=1"),"the data query must check current account status");
 assert.ok(read.sql.includes("p.can_read=1"),"the data query must check current read permission");
 assert.deepEqual(read.args,[employeeId,tenantId,"inventory",tenantId,"inventory"]);
});

test('inventory valuation uses branch-specific average cost throughout operations POS and production', () => {
  const operations = read('operations.html');
  const pos = read('pos.html');
  const production = read('production.html');
  const branchContext = read('branch-context.js');

  assert.ok(branchContext.includes('branchCostMinor'));
  assert.ok(branchContext.includes('function receiveInventory('));
  assert.ok(branchContext.includes('function transferInventory('));
  assert.ok(branchContext.includes('function addBranchCostValue('));

  assert.ok(operations.includes('getWarehouseCostForQuantityMinor(x.product,db,warehouseId,x.qty)'), 'sales COGS must use the exact branch inventory value for the requested quantity');
  assert.ok(operations.includes('receiveInventory(product,db,order.warehouseId,line.qty,line.totalMinor)'), 'purchase receipts must update only their branch weighted average');
  assert.ok(operations.includes('transferInventory(p,db,from,to,qty)'), 'cross-branch transfers must move source cost into the destination average');
  assert.ok(operations.includes('estimateWarehouseCostForQuantityMinor(p,db,warehouseId,Math.abs(diff))'), 'stock count journals must use the same exact value that will be added or removed from inventory');

  assert.ok(pos.includes('getWarehouseCostForQuantityMinor(p,db,warehouseId,qty)'), 'POS COGS must use the exact selected-warehouse inventory value');
  assert.ok(pos.includes('unitCostMinor:Math.round(item.cogsMinor/item.qty)'), 'POS invoice must preserve its pre-sale unit cost derived from allocated exact COGS');

  assert.ok(production.includes('getWarehouseCostForQuantityMinor(p,db,warehouseId,need)'), 'raw material costs must use the exact production-warehouse inventory value');
  assert.ok(production.includes('setWhQty=(p,id,n)=>window.HesabatakBranchContext.setWarehouseQty(p,db,id,n)'), 'production consumption must decrement the exact branch inventory value');
  assert.ok(production.includes('receiveInventory(finished,db,x.warehouseId,x.qty,x.totalMinor)'), 'finished goods must receive their branch manufacturing cost');
  assert.ok(production.includes('addBranchCostValue(p,db,window.HesabatakBranchContext.codeForWarehouse(db,order.warehouseId),cost.amountMinor)'), 'factory cost allocation must update only the production branch');
});

test('production orders validate positive material costs and post a traceable inventory transfer entry',()=>{
 const source=read('production.html');
 assert.ok(source.includes('unitCostMinor<=0'), 'unpriced raw materials must be blocked before production');
 assert.ok(source.includes("const entry=journalPost(productionDate,'تحويل خامات إلى إنتاج تام - '+x.finishedSku"), 'production completion must post its inventory transfer journal');
 assert.ok(source.includes("entryId:entry.id"), 'the production order must retain its journal entry reference');
 assert.ok(source.includes('Number.isSafeInteger(totalMinor)'), 'production totals must stay inside safe integer accounting limits');
});

test('manual journal screens reject impossible calendar dates and unsafe lines',()=>{
 const operations=read('operations.html'),accounting=read('accounting.html');
 for(const source of [operations,accounting]){
  assert.ok(source.includes('function validISODate(value)'), 'the screen must define strict calendar-date validation');
  assert.ok(source.includes('!validISODate(date)'), 'posting must reject invalid dates before mutating the ledger');
 }
 assert.ok(operations.includes('Number.isSafeInteger(d)')&&operations.includes('account(l.accountCode).active===false'), 'operations posting must reject unsafe totals and inactive accounts');
 assert.ok(accounting.includes('Number.isSafeInteger(d)')&&accounting.includes('a.active!==false'), 'manual accounting posting must reject unsafe totals and inactive accounts');
});

test('module permissions are owner-managed, tenant-scoped, and reject edits to an owner account',async()=>{
 const tenantId="tenant-permission-owner",db=moduleCloudDb({tenantId,employeeId:"11111111-1111-4111-8111-111111111111",employeeTenant:tenantId});
 const token=await testCloudToken("owner-1",tenantId,"owner"),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const permissions={accounting:{read:true,write:false},inventory:{read:true,write:true}};
 const response=await worker.fetch(new Request("https://cloud.example/api/users/11111111-1111-4111-8111-111111111111/permissions",{method:"PUT",headers,body:JSON.stringify({permissions})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,200);const result=await response.json();assert.equal(result.permissions.inventory.write,true);
 assert.ok(db.permissions.some(row=>row.tenant_id===tenantId&&row.user_id==="11111111-1111-4111-8111-111111111111"&&row.module_key==="inventory"&&row.can_write===1));
 const invalid=await worker.fetch(new Request("https://cloud.example/api/users/11111111-1111-4111-8111-111111111111/permissions",{method:"PUT",headers,body:JSON.stringify({permissions:{payroll:{read:true,write:false}}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(invalid.status,400);
 const ownerTarget=moduleCloudDb({tenantId,employeeId:"22222222-2222-4222-8222-222222222222",employeeRole:"owner"});
 const protectedResponse=await worker.fetch(new Request("https://cloud.example/api/users/22222222-2222-4222-8222-222222222222/permissions",{method:"PUT",headers,body:JSON.stringify({permissions:{}})}),{DB:ownerTarget,SESSION_SECRET:"test-secret"});
 assert.equal(protectedResponse.status,403);
});

test('employee module permissions grant only the selected module and honor read versus write separately',async()=>{
 const tenantId="tenant-module-grant",db=moduleCloudDb({tenantId,role:"accountant",employeeId:"employee-grant",permissions:[
  {tenant_id:tenantId,user_id:"employee-grant",module_key:"inventory",can_read:1,can_write:0},
  {tenant_id:tenantId,user_id:"employee-grant",module_key:"sales",can_read:1,can_write:1}
 ],moduleRows:{inventory:{revision:2,payload:JSON.stringify({items:[]}),updated_at:"now"}}});
 const token=await testCloudToken("employee-grant",tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const readResponse=await worker.fetch(new Request("https://cloud.example/api/modules/inventory/data",{headers}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(readResponse.status,200);
 const writeDenied=await worker.fetch(new Request("https://cloud.example/api/modules/inventory/data",{method:"PUT",headers,body:JSON.stringify({expectedRevision:2,payload:{items:[1]}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(writeDenied.status,403);
 const salesWrite=await worker.fetch(new Request("https://cloud.example/api/modules/sales/data",{method:"PUT",headers,body:JSON.stringify({expectedRevision:0,payload:{invoices:[1]}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(salesWrite.status,200);assert.equal((await salesWrite.json()).revision,1);
});

test('module writes enforce optimistic revisions, payload shape, module allowlist, and size limits',async()=>{
 const tenantId="tenant-module-write",db=moduleCloudDb({tenantId,role:"sales",employeeId:"employee-write",permissions:[{tenant_id:tenantId,user_id:"employee-write",module_key:"sales",can_read:1,can_write:1}]});
 const token=await testCloudToken("employee-write",tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const first=await worker.fetch(new Request("https://cloud.example/api/modules/sales/data",{method:"PUT",headers,body:JSON.stringify({expectedRevision:0,payload:{invoices:[1]}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(first.status,200);assert.equal((await first.json()).revision,1);
 const stale=await worker.fetch(new Request("https://cloud.example/api/modules/sales/data",{method:"PUT",headers,body:JSON.stringify({expectedRevision:0,payload:{invoices:[2]}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(stale.status,409);
 const malformed=await worker.fetch(new Request("https://cloud.example/api/modules/sales/data",{method:"PUT",headers,body:JSON.stringify({expectedRevision:1,payload:[]})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(malformed.status,400);
 const unknown=await worker.fetch(new Request("https://cloud.example/api/modules/payroll/data",{headers}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(unknown.status,404);
 const oversized=await worker.fetch(new Request("https://cloud.example/api/modules/sales/data",{method:"PUT",headers,body:JSON.stringify({expectedRevision:1,payload:{blob:"x".repeat(1_500_001)}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(oversized.status,413);
});

test('single-module writes recheck active user and current write permission inside the D1 statement',async()=>{
 const tenantId="tenant-module-permission-race",db=moduleCloudDb({tenantId,role:"sales",employeeId:"employee-race",permissions:[
  {tenant_id:tenantId,user_id:"employee-race",module_key:"sales",can_read:1,can_write:1}
 ],revokePermissionBeforeWrite:"sales"});
 const token=await testCloudToken("employee-race",tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/sales/data",{method:"PUT",headers,body:JSON.stringify({expectedRevision:0,payload:{documents:[{id:"S-1"}]}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,409,"a permission revoked between the initial check and the write must fail closed");
 assert.equal(db.moduleRows.sales,undefined,"the revoked employee must not create a module payload");
 const insert=db.statements.find(statement=>statement.sql.startsWith("INSERT INTO tenant_module_data"));
 assert.ok(insert.sql.includes("is_active=1 AND role=?"),"the insert must recheck active account and current role");
 assert.ok(insert.sql.includes("can_write=1"),"the insert must recheck the live module permission");
});

test('module isolation migration creates tenant-scoped data and database-enforced read-only reports',()=>{
 const migration=read('cloud/migrations/0004_module_isolation.sql');
 assert.match(migration,/PRIMARY KEY \(tenant_id, module_key\)/);
 assert.match(migration,/PRIMARY KEY \(tenant_id, user_id, module_key\)/);
 assert.match(migration,/CHECK \(can_write <= can_read\)/);
 assert.match(migration,/CHECK \(module_key != 'reports' OR can_write = 0\)/);
 assert.match(migration,/FOREIGN KEY \(user_id, tenant_id\) REFERENCES users\(id, tenant_id\)/);
});

test('team page loads the owner module-permissions editor and its script parses',()=>{
 const page=read('team.html'),script=read('cloud-permissions.js');
 assert.ok(page.includes('<script src="cloud-permissions.js"></script>'));
 assert.ok(script.includes("'/api/users/'+encodeURIComponent(userId)+'/permissions'"));
 assert.doesNotThrow(()=>new Function(script));
});


function transactionCloudDb(options={}) {
 const tenantId=options.tenantId||"tenant-transaction",role=options.role||"accountant",permissions=options.permissions||[],moduleRows={...(options.moduleRows||{})},isActive=options.isActive===undefined?1:options.isActive,revokePermissionBeforeBatch=options.revokePermissionBeforeBatch||null;
 const statements=[];let batchCalls=0;
 const restoreRows=(snapshot)=>{for(const key of Object.keys(moduleRows))delete moduleRows[key];Object.assign(moduleRows,snapshot)};
 const db={statements,moduleRows,get batchCalls(){return batchCalls;},
  prepare(sql){const statement={sql,args:[],bind(...args){this.args=args;return this;},
   async first(){
    if(sql.includes("SELECT tenant_id,role,is_active FROM users WHERE id=?"))return {tenant_id:tenantId,role,is_active:isActive};
    if(sql.includes("SELECT can_read,can_write FROM tenant_module_permissions"))return permissions.find(row=>row.tenant_id===this.args[0]&&row.user_id===this.args[1]&&row.module_key===this.args[2])||null;
    return null;
   },
   async all(){return {results:[{id:"branch-main",code:"MAIN"}]};}
  };statements.push(statement);return statement;},
  async batch(batchStatements){
   batchCalls++;
   const snapshot=JSON.parse(JSON.stringify(moduleRows));let lastChanges=1;const results=[];
   if(revokePermissionBeforeBatch){for(let i=permissions.length-1;i>=0;i--)if(permissions[i].module_key===revokePermissionBeforeBatch)permissions.splice(i,1)}
   try{
    for(const statement of batchStatements){
     if(statement.sql.startsWith("INSERT INTO tenant_module_data")){
      if(statement.args.length===8){
       const [tenant,module,payload,updatedAt,whereTenant,whereModule,userId,userTenant]=statement.args;
       const current=moduleRows[module],valid=tenant===tenantId&&whereTenant===tenantId&&whereModule===module&&userId!==""&&userTenant===tenantId&&role==="owner"&&isActive===1&&!current;
       if(valid){moduleRows[module]={revision:1,payload,updated_at:updatedAt};lastChanges=1}else lastChanges=0;
      }else{
       const [tenant,module,payload,updatedAt,expected,legacyTenant,legacyModule,userId,userTenant,userRole,permissionRole,permissionTenant,permissionUser,permissionModule,finalExpected]=statement.args;
       const current=moduleRows[module];
       const userStillValid=userTenant===tenantId&&userId!=="";
       const permissionStillValid=permissionRole==="owner"||permissions.some(row=>row.tenant_id===permissionTenant&&row.user_id===permissionUser&&row.module_key===permissionModule&&row.can_write===1);
       const revisionEligible=(!current&&expected===0)||!!current;
       if(userStillValid&&userRole===role&&isActive===1&&permissionStillValid&&revisionEligible&&!current){moduleRows[module]={revision:1,payload,updated_at:updatedAt};lastChanges=1}
       else if(userStillValid&&userRole===role&&isActive===1&&permissionStillValid&&current&&current.revision===finalExpected){moduleRows[module]={revision:current.revision+1,payload,updated_at:updatedAt};lastChanges=1}
       else lastChanges=0;
      }
      results.push({meta:{changes:lastChanges}});
     }else if(statement.sql.startsWith("INSERT INTO tenant_module_write_guard")&&statement.sql.includes("SELECT 1, CASE WHEN EXISTS")){
      const [tenant,module,revision,userId,userTenant]=statement.args,current=moduleRows[module];
      const valid=tenant===tenantId&&userId!==""&&userTenant===tenantId&&role==="owner"&&isActive===1&&current?.revision===revision;
      if(!valid)throw new Error("CHECK constraint failed: success=1");
      lastChanges=1;results.push({meta:{changes:1}});
     }else if(statement.sql.startsWith("INSERT INTO tenant_module_write_guard")){
      if(lastChanges!==1)throw new Error("CHECK constraint failed: success=1");
      lastChanges=1;results.push({meta:{changes:1}});
     }else if(statement.sql.startsWith("DELETE FROM tenant_module_write_guard")){
      lastChanges=1;results.push({meta:{changes:1}});
     }
    }
    return results;
   }catch(error){restoreRows(snapshot);throw error}
  }
 };
 return db;
}

test('owner can atomically initialize all eight writable modules while validating already initialized revisions',async()=>{
 const tenantId="tenant-initialize",userId="user-initialize";
 const existingSales={module:"sales",rows:[{id:"S-1"}]};
 const db=transactionCloudDb({tenantId,role:"owner",moduleRows:{sales:{revision:4,payload:JSON.stringify(existingSales),updated_at:"before"}}});
 const modules=["accounting","parties","sales","purchases","inventory","treasury","production","pos"];
 const updates=modules.map(module=>({module,expectedRevision:module==="sales"?4:0,payload:module==="sales"?existingSales:{module,rows:[]}}));
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/initialize",{method:"POST",headers,body:JSON.stringify({updates})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(db.batchCalls,1);
 assert.equal(Object.keys(db.moduleRows).length,8);
 assert.deepEqual(result.revisions,{accounting:1,parties:1,sales:4,purchases:1,inventory:1,treasury:1,production:1,pos:1});
 assert.deepEqual(JSON.parse(db.moduleRows.sales.payload),existingSales,'existing matching module must not be overwritten or advanced');
});

test('module initialization is owner-only even when an employee has every module write permission',async()=>{
 const tenantId="tenant-initialize-denied",userId="user-initialize-denied";
 const modules=["accounting","parties","sales","purchases","inventory","treasury","production","pos"];
 const permissions=modules.map(module_key=>({tenant_id:tenantId,user_id:userId,module_key,can_read:1,can_write:1}));
 const db=transactionCloudDb({tenantId,role:"accountant",permissions});
 const updates=modules.map(module=>({module,expectedRevision:0,payload:{rows:[]}}));
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/initialize",{method:"POST",headers,body:JSON.stringify({updates})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,403);
 assert.equal(db.batchCalls,0);
 assert.deepEqual(Object.keys(db.moduleRows),[]);
});

test('stale existing module revision cancels the entire initialization batch without partial inserts',async()=>{
 const tenantId="tenant-initialize-stale",userId="user-initialize-stale";
 const existingSales={module:"sales",rows:[{id:"S-1"}]};
 const initialRows={sales:{revision:4,payload:JSON.stringify(existingSales),updated_at:"before"}};
 const db=transactionCloudDb({tenantId,role:"owner",moduleRows:initialRows});
 const modules=["accounting","parties","sales","purchases","inventory","treasury","production","pos"];
 const updates=modules.map(module=>({module,expectedRevision:module==="sales"?3:0,payload:module==="sales"?existingSales:{module,rows:[]}}));
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/initialize",{method:"POST",headers,body:JSON.stringify({updates})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,409);
 assert.equal((await response.json()).conflict,true);
 assert.equal(db.batchCalls,1);
 assert.deepEqual(Object.keys(db.moduleRows),["sales"]);
 assert.deepEqual(db.moduleRows.sales,initialRows.sales);
});

test('a competing device creation of a previously empty module cancels earlier initialization inserts',async()=>{
 const tenantId="tenant-initialize-late-create",userId="user-initialize-late-create";
 const racedInventory={revision:2,payload:JSON.stringify({module:"inventory",rows:[{sku:"REMOTE"}]}),updated_at:"remote"};
 const initialRows={inventory:racedInventory};
 const db=transactionCloudDb({tenantId,role:"owner",moduleRows:initialRows});
 const modules=["accounting","parties","sales","purchases","inventory","treasury","production","pos"];
 const updates=modules.map(module=>({module,expectedRevision:0,payload:{module,rows:[]}}));
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/initialize",{method:"POST",headers,body:JSON.stringify({updates})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,409);
 assert.equal((await response.json()).conflict,true);
 assert.equal(db.batchCalls,1);
 assert.deepEqual(Object.keys(db.moduleRows),["inventory"]);
 assert.deepEqual(db.moduleRows.inventory,racedInventory,'the device-created module must remain untouched');
});

test('module initialization rejects incomplete or read-only reports module sets',async()=>{
 const tenantId="tenant-initialize-invalid",userId="user-initialize-invalid";
 const db=transactionCloudDb({tenantId,role:"owner"});
 const base=["accounting","parties","sales","purchases","inventory","treasury","production","pos"].map(module=>({module,expectedRevision:0,payload:{rows:[]}}));
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const incomplete=await worker.fetch(new Request("https://cloud.example/api/modules/initialize",{method:"POST",headers,body:JSON.stringify({updates:base.slice(1)})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(incomplete.status,400);
 const withReports=await worker.fetch(new Request("https://cloud.example/api/modules/initialize",{method:"POST",headers,body:JSON.stringify({updates:[...base.slice(1),{module:"reports",expectedRevision:0,payload:{rows:[]}}]})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(withReports.status,400);
 assert.equal(db.batchCalls,0);
});

test('multi-module transaction saves related module payloads together with one revision advance',async()=>{
 const tenantId="tenant-atomic-success",userId="user-atomic-success";
 const permissions=["sales","inventory","accounting"].map(module_key=>({tenant_id:tenantId,user_id:userId,module_key,can_read:1,can_write:1}));
 const db=transactionCloudDb({tenantId,role:"accountant",permissions});
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/transaction",{method:"POST",headers,body:JSON.stringify({updates:[
  {module:"sales",expectedRevision:0,payload:{invoices:[{id:"S-1"}]}},
  {module:"inventory",expectedRevision:0,payload:{items:[{sku:"A",qty:4}]}},
  {module:"accounting",expectedRevision:0,payload:{journal:[{debit:100,credit:100}]}}
 ]})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,200);const data=await response.json();
 assert.deepEqual(data.revisions,{sales:1,inventory:1,accounting:1});
 assert.equal(db.batchCalls,1);assert.equal(db.moduleRows.sales.revision,1);assert.equal(db.moduleRows.inventory.revision,1);assert.equal(db.moduleRows.accounting.revision,1);
});

test('multi-module transaction rolls back earlier module writes when any later expected revision is stale',async()=>{
 const tenantId="tenant-atomic-conflict",userId="user-atomic-conflict";
 const permissions=["sales","inventory"].map(module_key=>({tenant_id:tenantId,user_id:userId,module_key,can_read:1,can_write:1}));
 const db=transactionCloudDb({tenantId,role:"accountant",permissions,moduleRows:{sales:{revision:2,payload:JSON.stringify({invoices:["old"]}),updated_at:"before"}}});
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/transaction",{method:"POST",headers,body:JSON.stringify({updates:[
  {module:"sales",expectedRevision:2,payload:{invoices:["new"]}},
  {module:"inventory",expectedRevision:9,payload:{items:[{sku:"A",qty:1}]}}
 ]})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,409);assert.equal((await response.json()).conflict,true);
 assert.equal(db.moduleRows.sales.revision,2);assert.deepEqual(JSON.parse(db.moduleRows.sales.payload),{invoices:["old"]});
 assert.equal(db.moduleRows.inventory,undefined);
});

test('multi-module transaction rejects missing write permission before starting a batch',async()=>{
 const tenantId="tenant-atomic-deny",userId="user-atomic-deny";
 const db=transactionCloudDb({tenantId,role:"accountant",permissions:[{tenant_id:tenantId,user_id:userId,module_key:"sales",can_read:1,can_write:1}]});
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/transaction",{method:"POST",headers,body:JSON.stringify({updates:[
  {module:"sales",expectedRevision:0,payload:{invoices:[]}},
  {module:"inventory",expectedRevision:0,payload:{items:[]}}
 ]})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,403);assert.equal(db.batchCalls,0);
});

test('module transaction guard migration defines a checked transient write marker',()=>{
 const migration=read('cloud/migrations/0005_atomic_module_transactions.sql');
 assert.match(migration,/id INTEGER PRIMARY KEY/);
 assert.match(migration,/CHECK \(success = 1\)/);
 const source=read('cloud/src/worker.js');
 assert.ok(source.includes('INSERT INTO tenant_module_write_guard(id,success) VALUES(1,changes())'));
});

test('multi-module transaction rechecks active account and write permissions inside the atomic batch',async()=>{
 const tenantId="tenant-atomic-revoked",userId="user-atomic-revoked";
 const permissions=["sales","inventory"].map(module_key=>({tenant_id:tenantId,user_id:userId,module_key,can_read:1,can_write:1}));
 const db=transactionCloudDb({tenantId,role:"accountant",permissions,revokePermissionBeforeBatch:"inventory"});
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/transaction",{method:"POST",headers,body:JSON.stringify({updates:[
  {module:"sales",expectedRevision:0,payload:{invoices:[{id:"S-2"}]}},
  {module:"inventory",expectedRevision:0,payload:{items:[{sku:"B",qty:2}]}}
 ]})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,409);
 assert.equal((await response.json()).conflict,true);
 assert.equal(db.moduleRows.sales,undefined);
 assert.equal(db.moduleRows.inventory,undefined);
 assert.ok(db.statements.some(statement=>statement.sql.includes("is_active=1 AND role=?")));
 assert.ok(db.statements.some(statement=>statement.sql.includes("can_write=1")));
});


test('legacy module converter round-trips a mixed company ledger without losing order or unknown fields',()=>{
 const original={
  accounts:[{code:'1110',name:'الصندوق'}],entries:[{id:'JE-1',lines:[{debit:100,credit:100}]}],next:2,
  parties:[{id:'P-1',name:'عميل'},{id:'P-2',name:'مورد'}],products:[{sku:'A',qty:5}],
  warehouses:[{id:'WH-1',name:'رئيسي'}],transfers:[{id:'T-1'}],stockCounts:[{id:'C-1'}],
  documents:[{type:'بيع',entryId:'S-1',party:'P-1'},{type:'شراء',entryId:'B-1',party:'P-2'},{type:'بيع',entryId:'S-2',party:'P-1'},{type:'بيع',pos:true,entryId:'POS-1'}],
  returns:[{type:'مرتجع شراء',entryId:'PR-1',originalEntryId:'B-1'},{type:'مرتجع بيع',entryId:'SR-1',originalEntryId:'S-1'}],
  vouchers:[{id:'V-1'}],treasuryAccounts:[{accountCode:'1110'}],treasuryTransfers:[{id:'TT-1'}],
  recipes:[{id:'R-1'}],productionOrders:[{id:'M-1'}],factoryCosts:[{id:'FC-1'}],posSessions:[{id:'SHIFT-1'}],
  futureUnknown:{preserve:[1,2,3]}
 };
 const before=JSON.stringify(original),split=splitLegacyLedger(original);
 assert.deepEqual(split.parties.parties,original.parties);
 assert.deepEqual(split.sales.documents.map(x=>x.entryId),['S-1','S-2','POS-1']);
 assert.deepEqual(split.purchases.documents.map(x=>x.entryId),['B-1']);
 assert.deepEqual(mergeLegacyLedger(split),original);
 assert.equal(JSON.stringify(original),before,'conversion must never mutate the source object');
});

test('legacy module converter preserves missing keys, explicit empty arrays, and null ledger payloads',()=>{
 const missing={accounts:[],entries:[],next:1,customFlag:false};
 assert.deepEqual(mergeLegacyLedger(splitLegacyLedger(missing)),missing);
 const empty={parties:[],documents:[],returns:[],accounts:[],entries:[],next:1};
 assert.deepEqual(mergeLegacyLedger(splitLegacyLedger(empty)),empty);
 assert.equal(splitLegacyLedger(null),null);
 assert.equal(mergeLegacyLedger(null),null);
});

test('company payload converter preserves simple data and unknown outer fields',()=>{
 const payload={simple:{entries:[{amount:12}]},ledger:{accounts:[],entries:[],next:1,parties:[{id:'P-1'}]},tenantNote:{label:'legacy'}};
 assert.deepEqual(mergeLegacyCompanyPayload(splitLegacyCompanyPayload(payload)),payload);
 const nullLedger={simple:null,ledger:null};
 assert.deepEqual(mergeLegacyCompanyPayload(splitLegacyCompanyPayload(nullLedger)),nullLedger);
 const withoutLedger={simple:{cash:7},companyNote:"keep"};
 assert.deepEqual(mergeLegacyCompanyPayload(splitLegacyCompanyPayload(withoutLedger)),withoutLedger);
 const withoutSimple={ledger:null,companyNote:"keep"};
 assert.deepEqual(mergeLegacyCompanyPayload(splitLegacyCompanyPayload(withoutSimple)),withoutSimple);
});

test('parties is an independent allowlisted module and employees need its explicit permission',async()=>{
 const tenantId="tenant-parties-module",userId="employee-parties-module";
 const db=moduleCloudDb({tenantId,role:"accountant",employeeId:userId,permissions:[{tenant_id:tenantId,user_id:userId,module_key:"parties",can_read:1,can_write:1}]});
 const token=await testCloudToken(userId,tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const save=await worker.fetch(new Request("https://cloud.example/api/modules/parties/data",{method:"PUT",headers,body:JSON.stringify({expectedRevision:0,payload:{parties:[{id:"P-1",name:"عميل"}]}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(save.status,200);assert.equal((await save.json()).revision,1);assert.equal(db.moduleRows.parties.revision,1);
});

test('reports remain read-only even for the owner and cannot receive write permission',async()=>{
 const tenantId="tenant-reports-readonly";
 const db=moduleCloudDb({tenantId,role:"owner",employeeId:"11111111-1111-4111-8111-111111111111"});
 const ownerToken=await testCloudToken("owner-reports-readonly",tenantId,"owner"),headers={Authorization:"Bearer "+ownerToken,"Content-Type":"application/json"};
 const write=await worker.fetch(new Request("https://cloud.example/api/modules/reports/data",{method:"PUT",headers,body:JSON.stringify({expectedRevision:0,payload:{}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(write.status,403);
 const permissions=await worker.fetch(new Request("https://cloud.example/api/users/11111111-1111-4111-8111-111111111111/permissions",{method:"PUT",headers,body:JSON.stringify({permissions:{reports:{read:true,write:true}}})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(permissions.status,400);
});


test('multi-module transaction enforces the same per-module payload limit as single-module writes',async()=>{
 const tenantId="tenant-atomic-size-limit",db=transactionCloudDb({tenantId,role:"owner"});
 const token=await testCloudToken("owner-atomic-size-limit",tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/transaction",{method:"POST",headers,body:JSON.stringify({updates:[
  {module:"inventory",expectedRevision:0,payload:{blob:"x".repeat(1_500_001)}}
 ]})}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,413);assert.equal(db.batchCalls,0,"oversized module payload must be rejected before any D1 batch");
});


test('legacy cloud sync stops polling and hides whole-company controls after employee access is denied',()=>{
 const source=read('cloud-sync.js');
 assert.ok(source.includes("else if(e.status===403){stopPolling();"));
 assert.ok(source.includes("$('hscSync').hidden=true;$('hscVersions').hidden=true;"));
 assert.ok(source.includes("حسابك لا يملك صلاحية قراءة نسخة الشركة الكاملة"));
 assert.ok(source.includes("واجهات الوحدات بصلاحياتها المحددة"));
 assert.ok(!source.includes("e.status===403){token=''"),'a permission denial must not erase a valid employee session');
});


test('module endpoints reject oversized streamed request bodies before permission or payload database reads',async()=>{
 const tenantId="tenant-module-request-cap",db=moduleCloudDb({tenantId,role:"owner"});
 const token=await testCloudToken("owner-module-request-cap",tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const body=JSON.stringify({expectedRevision:0,payload:{blob:"x".repeat(1_650_000)}});
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/inventory/data",{method:"PUT",headers,body}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,413);
 assert.equal(db.statements.some(s=>s.sql.includes("tenant_module_permissions")),false);
 assert.equal(db.statements.some(s=>s.sql.includes("tenant_module_data")),false);
});

test('atomic module endpoint caps the streamed JSON request before parsing or starting a D1 batch',async()=>{
 const tenantId="tenant-atomic-request-cap",db=transactionCloudDb({tenantId,role:"owner"});
 const token=await testCloudToken("owner-atomic-request-cap",tenantId),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const body=JSON.stringify({updates:[{module:"inventory",expectedRevision:0,payload:{blob:"x".repeat(4_600_000)}}]});
 const response=await worker.fetch(new Request("https://cloud.example/api/modules/transaction",{method:"POST",headers,body}),{DB:db,SESSION_SECRET:"test-secret"});
 assert.equal(response.status,413);
 assert.equal(db.batchCalls,0);
 assert.equal(db.statements.some(s=>s.sql.includes("tenant_module_permissions")),false);
});


test('module cloud client exposes only allowlisted module APIs and keeps legacy storage untouched', () => {
 const source=read('module-cloud.js');
 assert.ok(source.includes("globalThis.HesabatakModuleCloud=Object.freeze({modules:MODULES,read,readLegacyCompany,backfillLegacy,write,transaction,initialize,listVersions,restore,mergeAppendOnlyParties,syncParties,tenantStatus,markLocalTenant})"));
 assert.ok(source.includes("'/api/modules/'+module+'/data'"));
 assert.ok(source.includes("'/api/modules/transaction'"));
 assert.ok(source.includes("sessionStorage.getItem(TOKEN_KEY)"));
 assert.ok(source.includes("async function readLegacyCompany()"));
 assert.ok(source.includes("request('/api/data')"));
 assert.ok(!source.includes("request('/api/data','PUT'"), 'the module client may read the legacy bundle but must not write it');
 assert.ok(source.includes("localStorage.setItem(LOCAL_TENANT_KEY,status.sessionTenant)"), 'the adapter may persist only the tenant binding, never ledger contents');
 assert.ok(!source.includes("localStorage.setItem('hesabatak_smart_v1'"));
 assert.ok(!source.includes("localStorage.setItem('hesabatak_double_entry_v1'"));
 assert.ok(!source.includes("localStorage.removeItem('hesabatak_smart_v1'"));
 assert.ok(!source.includes("localStorage.removeItem('hesabatak_double_entry_v1'"));
 assert.ok(source.includes("credentials:'omit'"));
});

test('module cloud client validates module names, revisions, and transaction uniqueness before network writes', () => {
 const source=read('module-cloud.js');
 assert.ok(source.includes('MODULES=Object.freeze'));
 assert.ok(source.includes('Number.isSafeInteger(expectedRevision)'));
 assert.ok(source.includes('if(seen.has(module))'));
 assert.ok(source.includes('1500000'));
 assert.ok(source.includes('4500000'));
 assert.ok(source.includes('error.conflict=response.status===409'));
});


test('all main app pages load the module cloud adapter before the legacy sync panel', () => {
 for(const page of ['index.html','accounting.html','operations.html','production.html','pos.html']){
  const html=read(page);
  const adapter=html.indexOf('<script src="module-cloud.js"></script>');
  const legacy=html.indexOf('cloud-sync.js?v=20261221-devices-1');
  const device=html.indexOf('cloud-device.js?v=20261221-devices-1');
  assert.ok(adapter>=0, page+' must load the module API adapter');
  assert.ok(legacy>adapter, page+' must keep the adapter available before legacy sync initializes');
  assert.ok(device>=0&&legacy>device,page+' must load persistent device identity before cloud sync');
 }
});


function createModuleCloudHarness(fetchImpl, token = 'test-session-token', apiUrl = 'https://cloud.example', localTenant = null) {
 const local = new Map([['hesabatak_cloud_api_v1', apiUrl]]);
 if(localTenant)local.set('hesabatak_local_data_tenant_v1',localTenant);
 const session = new Map(token ? [['hesabatak_cloud_token_v1', token]] : []);
 const context = {
  TextEncoder,TextDecoder,Uint8Array,atob,
  URL,
  fetch: fetchImpl,
  localStorage: { getItem: key => local.has(key) ? local.get(key) : null, setItem:(key,value)=>local.set(key,String(value)), removeItem:key=>local.delete(key) },
  sessionStorage: { getItem: key => session.has(key) ? session.get(key) : null, setItem:(key,value)=>session.set(key,String(value)), removeItem:key=>session.delete(key) }
 };
 context.globalThis = context;
 runInNewContext(read('module-cloud.js'), context);
 return context.HesabatakModuleCloud;
}
function tenantTestToken(tenant){
 const payload=Buffer.from(JSON.stringify({tenant,sub:'user-'+tenant}),'utf8').toString('base64url');
 return 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.'+payload+'.test-signature';
}

test('module cloud adapter sends authenticated, no-cache reads to the selected module endpoint', async () => {
 let captured;
 const client=createModuleCloudHarness(async (url,options) => {
  captured={url,options};
  return {ok:true,json:async()=>({module:'sales',revision:3,payload:{documents:[{id:'S-1'}]}})};
 });
 const result=await client.read('sales');
 assert.equal(result.revision,3);
 assert.equal(captured.url,'https://cloud.example/api/modules/sales/data');
 assert.equal(captured.options.method,'GET');
 assert.equal(captured.options.credentials,'omit');
 assert.equal(captured.options.cache,'no-store');
 assert.equal(captured.options.headers.Authorization,'Bearer test-session-token');
});

test('module cloud adapter writes optimistically and rejects invalid or oversized writes before fetch', async () => {
 let calls=0,captured;
 const client=createModuleCloudHarness(async (url,options) => {
  calls++;captured={url,options};
  return {ok:true,json:async()=>({ok:true,module:'inventory',revision:5})};
 });
 const saved=await client.write('inventory',4,{items:[{sku:'A',qty:2}]});
 assert.equal(saved.revision,5);
 assert.equal(captured.options.method,'PUT');
 assert.deepEqual(JSON.parse(captured.options.body),{expectedRevision:4,payload:{items:[{sku:'A',qty:2}]}});
 await assert.rejects(client.write('users',0,{}),/غير معتمدة/);
 await assert.rejects(client.write('inventory',-1,{}),/غير صالح/);
 await assert.rejects(client.write('inventory',5,[]),/كائن/);
 await assert.rejects(client.write('inventory',5,{blob:'x'.repeat(1_500_001)}),/الحد المسموح/);
 assert.equal(calls,1,'invalid writes must not reach the network');
});

test('module cloud adapter submits several modules in one atomic transaction', async () => {
 let captured;
 const client=createModuleCloudHarness(async (url,options) => {
  captured={url,options};
  return {ok:true,json:async()=>({ok:true,revisions:{sales:2,inventory:8}})};
 });
 const result=await client.transaction([
  {module:'sales',expectedRevision:1,payload:{documents:[{id:'S-2'}]}},
  {module:'inventory',expectedRevision:7,payload:{items:[{sku:'B',qty:4}]}}
 ]);
 assert.equal(result.revisions.inventory,8);
 assert.equal(captured.url,'https://cloud.example/api/modules/transaction');
 assert.equal(captured.options.method,'POST');
 assert.deepEqual(JSON.parse(captured.options.body),{updates:[
  {module:'sales',expectedRevision:1,payload:{documents:[{id:'S-2'}]}},
  {module:'inventory',expectedRevision:7,payload:{items:[{sku:'B',qty:4}]}}
 ]});
});

test('module cloud adapter initializes all eight writable modules in one explicit request', async () => {
 let captured;
 const client=createModuleCloudHarness(async (url,options)=>{
  captured={url,options};
  return {ok:true,json:async()=>({ok:true,revisions:{accounting:1,parties:1,sales:1,purchases:1,inventory:1,treasury:1,production:1,pos:1}})};
 });
 const modules=['accounting','parties','sales','purchases','inventory','treasury','production','pos'];
 const updates=modules.map((module,index)=>({module,expectedRevision:index===2?7:0,payload:{rows:[]}}));
 const result=await client.initialize(updates);
 assert.equal(result.ok,true);
 assert.equal(captured.url,'https://cloud.example/api/modules/initialize');
 assert.equal(captured.options.method,'POST');
 assert.deepEqual(JSON.parse(captured.options.body),{updates});
});

test('module cloud initialization rejects incomplete, duplicate, read-only and invalid revision requests before fetch', async () => {
 let calls=0;
 const client=createModuleCloudHarness(async()=>{calls++;return {ok:true,json:async()=>({})}});
 const modules=['accounting','parties','sales','purchases','inventory','treasury','production','pos'];
 const valid=modules.map(module=>({module,expectedRevision:0,payload:{}}));
 await assert.rejects(client.initialize(valid.slice(1)),/الوحدات الثماني/);
 const duplicate=valid.map(item=>({...item}));
 duplicate[7]={...duplicate[7],module:'accounting'};
 await assert.rejects(client.initialize(duplicate),/غير معتمدة أو مكررة/);
 const reports=valid.slice();reports[7]={module:'reports',expectedRevision:0,payload:{}};
 await assert.rejects(client.initialize(reports),/غير معتمدة أو مكررة/);
 const unsafe=valid.slice();unsafe[3]={...unsafe[3],expectedRevision:-1};
 await assert.rejects(client.initialize(unsafe),/إصدار إحدى وحدات التهيئة غير صالح/);
 const noSession=createModuleCloudHarness(async()=>{calls++;return {ok:true,json:async()=>({})}},null);
 await assert.rejects(noSession.initialize(valid),/سجّل الدخول/);
 assert.equal(calls,0);
});

test('module cloud initialization enforces per-module and total payload limits before fetch', async () => {
 let calls=0;
 const client=createModuleCloudHarness(async()=>{calls++;return {ok:true,json:async()=>({})}});
 const modules=['accounting','parties','sales','purchases','inventory','treasury','production','pos'];
 const tooLargeModule=modules.map((module,index)=>({module,expectedRevision:0,payload:index===0?{value:'x'.repeat(1_500_001)}:{}}));
 await assert.rejects(client.initialize(tooLargeModule),/حجم بيانات إحدى الوحدات/);
 const tooLargeTotal=modules.map(module=>({module,expectedRevision:0,payload:{value:'x'.repeat(600_000)}}));
 await assert.rejects(client.initialize(tooLargeTotal),/حجم التهيئة أكبر/);
 assert.equal(calls,0);
});

test('module cloud adapter refuses duplicate modules and missing sessions before network access', async () => {
 let calls=0;
 const fetchImpl=async()=>{calls++;return {ok:true,json:async()=>({})}};
 const client=createModuleCloudHarness(fetchImpl);
 await assert.rejects(client.transaction([
  {module:'sales',expectedRevision:0,payload:{}},
  {module:'sales',expectedRevision:0,payload:{}}
 ]),/لا تكرر الوحدة/);
 const noSession=createModuleCloudHarness(fetchImpl,null);
 await assert.rejects(noSession.read('sales'),/سجّل الدخول/);
 assert.equal(calls,0);
});

test('module cloud adapter preserves revision conflicts for the caller', async () => {
 const client=createModuleCloudHarness(async () => ({
  ok:false,status:409,json:async()=>({error:'توجد تعديلات أحدث.',conflict:true})
 }));
 await assert.rejects(client.write('sales',2,{documents:[]}), error =>
  error.status===409 && error.conflict===true && /تعديلات أحدث/.test(error.message)
 );
});


test('module cloud adapter refuses insecure non-local endpoints before exposing the session token', async () => {
 let calls=0;
 const fetchImpl=async()=>{calls++;return {ok:true,json:async()=>({module:'sales',revision:0,payload:{}})}};
 const insecure=createModuleCloudHarness(fetchImpl,'sensitive-session-token','http://public.example');
 await assert.rejects(insecure.read('sales'),/HTTPS/);
 const credentialUrl=createModuleCloudHarness(fetchImpl,'sensitive-session-token','https://user:pass@cloud.example');
 await assert.rejects(credentialUrl.read('sales'),/رابط خدمة السحابة/);
 assert.equal(calls,0,'insecure or credential-bearing URLs must be rejected before fetch');
});

test('module cloud adapter permits HTTP only for local development endpoints', async () => {
 let captured;
 const local=createModuleCloudHarness(async (url,options)=>{
  captured={url,options};
  return {ok:true,json:async()=>({module:'sales',revision:0,payload:{}})};
 },'local-token','http://localhost:8787/');
 await local.read('sales');
 assert.equal(captured.url,'http://localhost:8787/api/modules/sales/data');
 assert.equal(captured.options.headers.Authorization,'Bearer local-token');
});

function runModuleCloudMerge(local,remote){
 const client=createModuleCloudHarness(async()=>{throw new Error('Unexpected network call')});
 return JSON.parse(JSON.stringify(client.mergeAppendOnlyParties(local,remote)));
}
test('append-only party merge unions local and cloud records without losing order',()=>{
 const local=[{name:'عميل أ',kind:'customer',phone:'0100'},{name:'مورد ب',kind:'supplier',phone:'0200'}];
 const remote=[{name:'مورد ب',kind:'supplier',phone:'0200'},{name:'عميل ج',kind:'customer',phone:'0300'}];
 const result=runModuleCloudMerge(local,remote);
 assert.deepEqual(result.parties,[local[0],local[1],remote[1]]);
 assert.equal(result.cloudAdded,1);
 assert.equal(result.localAdded,1);
});
test('append-only party merge deduplicates identical rows and refuses conflicting edits',()=>{
 const item={name:'عميل',kind:'customer',phone:'0100'};
 const result=runModuleCloudMerge([item],[{...item}]);
 assert.deepEqual(result.parties,[item]);
 assert.equal(result.cloudAdded,0);
 assert.equal(result.localAdded,0);
 assert.throws(()=>runModuleCloudMerge([item],[{...item,phone:'9999'}]),/تعارض/);
});
test('append-only party merge validates rows and preserves additional fields',()=>{
 const local={name:'عميل',kind:'both',phone:'0100',futureField:{x:1}};
 assert.deepEqual(runModuleCloudMerge([local],[]).parties,[local]);
 assert.throws(()=>runModuleCloudMerge([{kind:'customer'}],[]),/بلا اسم/);
 assert.throws(()=>runModuleCloudMerge({},[]),/قوائم/);
});
test('manual parties sync uploads only missing local rows with the remote revision',async()=>{
 const calls=[];
 const client=createModuleCloudHarness(async(url,options)=>{
  calls.push({url,options});
  if(options.method==='GET')return {ok:true,json:async()=>({module:'parties',revision:5,payload:{parties:[{name:'Cloud',kind:'customer',phone:'1'}]}})};
  return {ok:true,json:async()=>({ok:true,module:'parties',revision:6})};
 });
 const result=await client.syncParties([{name:'Local',kind:'supplier',phone:'2'}]);
 assert.equal(calls.length,2);
 assert.equal(calls[0].options.method,'GET');
 assert.equal(calls[1].options.method,'PUT');
 assert.deepEqual(JSON.parse(calls[1].options.body),{expectedRevision:5,payload:{parties:[
  {name:'Local',kind:'supplier',phone:'2'},
  {name:'Cloud',kind:'customer',phone:'1'}
 ]}});
 assert.equal(result.revision,6);
 assert.equal(result.uploaded,1);
 assert.equal(result.downloaded,1);
});
test('manual parties sync stops at a conflicting name without sending a write',async()=>{
 let calls=0;
 const client=createModuleCloudHarness(async()=>{
  calls++;
  return {ok:true,json:async()=>({module:'parties',revision:2,payload:{parties:[{name:'Client',kind:'customer',phone:'111'}]}})};
 });
 await assert.rejects(client.syncParties([{name:' client ',kind:'customer',phone:'222'}]),/تعارض/);
 assert.equal(calls,1,'the conflicting party must not be uploaded');
});
test('parties page exposes the explicit safe sync action',()=>{
 const html=read('operations.html');
 assert.ok(html.includes('id="syncPartiesCloud"'));
 assert.ok(html.includes('window.HesabatakModuleCloud.syncParties(initial)'));
});
test('Pages upload and deployment use one unique artifact name for each workflow attempt',()=>{
 const workflow=read('../.github/workflows/deploy-hesabatak-pages.yml');
 const uniqueName='github-pages-${{ github.run_id }}-${{ github.run_attempt }}';
 assert.ok(workflow.includes('name: '+uniqueName));
 assert.ok(workflow.includes('artifact_name: '+uniqueName));
});

test('owner-triggered cloud backfill imports the server legacy snapshot without uploading local device data', async() => {
  const init = read('module-initialize.mjs');
  const client = read('module-cloud.js');
  const cloud = read('cloud-sync.js');
  const workerSource = read('cloud/src/worker.js');
  for (const fragment of [
    'cloud.backfillLegacy()',
    'localStorage',
    'ترحيل بيانات الشركة القديمة',
    'result.sourceRevision'
  ]) {
    if (fragment === 'localStorage') assert.ok(!init.includes(fragment), 'backfill UI must not upload or alter local ledger data');
    else assert.ok(init.includes(fragment), 'missing safe cloud backfill behavior: ' + fragment);
  }
  await assert.doesNotReject(() => import('./module-initialize.mjs'), 'cloud backfill browser module must parse safely in Node');
  assert.ok(init.includes("const isOperationsPage = Boolean(globalThis.document?.getElementById?.('saveDoc'))"), 'backfill action must be restricted to the operations page');
  assert.ok(init.includes('if (button && status && isOperationsPage)') && init.includes('else if (button)'), 'hide backfill action on all other pages');
  assert.ok(client.includes("request('/api/modules/backfill','POST',{})"), 'module client must call the dedicated server backfill endpoint');
  assert.ok(client.includes('legacySnapshotPreserved'), 'client must verify the original company snapshot is retained');
  assert.ok(client.includes('backfillLegacy,write'), 'module client must expose the owner backfill method');
  assert.ok(cloud.includes('id="hscInitModules"') && cloud.includes('ترحيل بيانات الشركة القديمة'), 'cloud panel must expose a clearly named migration action');
  assert.ok(workerSource.includes('path==="/api/modules/backfill"') && workerSource.includes('!canManageCompanyData(session)'), 'Worker must enforce owner-only backfill');
  for (const page of ['index.html','operations.html','pos.html','accounting.html','production.html']) {
    assert.ok(read(page).includes('<script type="module" src="module-initialize.mjs"></script>'), page + ' must load the owner backfill action');
  }
});

test('team page clearly distinguishes local PIN from real cloud module authorization', () => {
  const page = read('team.html');
  assert.ok(page.includes("const KEY='hesabatak_team_v1'"), 'local PIN data key must remain unchanged');
  assert.ok(page.includes('تسجيل الدخول برقم PIN هنا محلي لهذا المتصفح فقط'));
  assert.ok(page.includes('لا يمنع فتح بقية صفحات البرنامج مباشرة'));
  assert.ok(page.includes('حسابات الموظفين السحابية وصلاحيات كل وحدة منفصلة'));
  assert.ok(page.includes('id="cloudStaffPanel"'));
  assert.ok(page.includes("TOKEN_KEY='hesabatak_cloud_token_v1'"));
  assert.ok(page.includes('<script src="cloud-permissions.js"></script>'));
});


test('zero-discount sales invoices create balanced journal lines without a zero-value line', () => {
  const html = read('operations.html');
  const start = html.indexOf('const journalLines=');
  const end = html.indexOf(';const entry=post', start);
  assert.ok(start >= 0 && end > start, 'invoice journal construction must remain discoverable');
  const expression = html.slice(start, end);
  for (const discountMinor of [0, 125]) {
    const grossMinor = 10000;
    const totalMinor = grossMinor - discountMinor;
    const lines = runInNewContext(expression + '; journalLines', {
      kind: 'sale',
      debitAccount: '1110',
      creditAccount: '4110',
      totalMinor,
      grossMinor,
      discountMinor,
      discountPercent: discountMinor / 100,
      ref: 'TEST-INV'
    });
    assert.equal(lines.length, discountMinor > 0 ? 3 : 2);
    assert.equal(lines.reduce((sum, line) => sum + line.debitMinor, 0), grossMinor);
    assert.equal(lines.reduce((sum, line) => sum + line.creditMinor, 0), grossMinor);
    assert.ok(lines.every(line => (line.debitMinor > 0) !== (line.creditMinor > 0)));
  }
});


test('POS journal helper rejects invalid dates, unsafe amounts, and inactive accounts', () => {
  const html = read('pos.html');
  const start = html.indexOf('function validPOSDate(');
  const end = html.indexOf('\nasync function syncCloudMutation', start);
  assert.ok(start >= 0 && end > start, 'POS date and journal validators must remain available');
  const branchSource = read('branch-context.js');
  const branchStart = branchSource.indexOf('function nextScopedRecordId(');
  const branchEnd = branchSource.indexOf('\nfunction emitChange(', branchStart);
  const nextScopedRecordId = runInNewContext('(' + branchSource.slice(branchStart, branchEnd) + ')', {
    activeCode: 'MAIN',
    activeBranch: () => ({ code: 'MAIN' })
  });
  const sandbox = {
    window: { HesabatakBranchContext: {
      getActiveCode: () => 'MAIN',
      nextScopedRecordId
    } },
    db: {
      accounts: [
        { code: '1110', active: true },
        { code: '4110', active: true },
        { code: '5110', active: false }
      ],
      entries: [],
      next: 1
    }
  };
  const api = runInNewContext('(() => {' + html.slice(start, end) + '; return { validPOSDate, post }; })()', sandbox);
  const balanced = [
    { accountCode: '1110', debitMinor: 500, creditMinor: 0 },
    { accountCode: '4110', debitMinor: 0, creditMinor: 500 }
  ];
  assert.equal(api.validPOSDate('2026-12-20'), true);
  assert.equal(api.validPOSDate('2026-02-30'), false);
  assert.throws(() => api.post('2026-02-30', 'بيع تجريبي', balanced), /تعذر ترحيل القيد/);
  assert.throws(() => api.post('2026-12-20', 'بيع تجريبي', [
    { accountCode: '1110', debitMinor: -500, creditMinor: 0 },
    { accountCode: '4110', debitMinor: 0, creditMinor: -500 }
  ]), /تعذر ترحيل القيد/);
  assert.throws(() => api.post('2026-12-20', 'بيع تجريبي', [
    { accountCode: '1110', debitMinor: 500, creditMinor: 0 },
    { accountCode: '5110', debitMinor: 0, creditMinor: 500 }
  ]), /تعذر ترحيل القيد/);
  const entry = api.post('2026-12-20', 'بيع تجريبي', balanced);
  assert.equal(entry.id, 'JE-MAIN-000001');
  assert.equal(sandbox.db.entries.length, 1);
  assert.equal(sandbox.db.next, 2);
});


test('document references are normalized and duplicate invoice references are rejected', () => {
  const html = read('operations.html');
  const start = html.indexOf('function duplicateDocumentReference(');
  const end = html.indexOf('function post(', start);
  assert.ok(start >= 0 && end > start, 'invoice reference helper must be present');
  const helper = runInNewContext('(() => {' + html.slice(start, end) + '; return duplicateDocumentReference; })()');
  const rows = [
    { type: 'بيع', ref: ' INV-100 ' },
    { type: 'شراء', ref: 'PO-100' }
  ];
  assert.equal(helper('بيع', 'inv-100', rows), true);
  assert.equal(helper('بيع', ' INV-100 ', rows), true);
  assert.equal(helper('شراء', 'inv-100', rows), false);
  assert.equal(helper('بيع', '', rows), false);
  assert.equal(helper('بيع', 'INV-101', rows), false);
  assert.ok(html.includes('if(invoiceSaving)return;invoiceSaving=true;'));
  assert.ok(html.includes('finally{invoiceSaving=false;submitButton.disabled=false}'));
  assert.match(html,/if\(returnSaving\)return;\s*returnSaving=true;/);
  assert.ok(html.includes('if(voucherSaving)return;voucherSaving=true;'));
});

test('POS checkout locks against repeated submit and generates branch-specific receipt references', () => {
  const html = read('pos.html');
  const start = html.indexOf('function nextPOSReference(');
  const end = html.indexOf('function validPOSDate(', start);
  assert.ok(start >= 0 && end > start, 'POS reference generator must be present');
  const nextReference = runInNewContext('(() => {' + html.slice(start, end) + '; return nextPOSReference; })()');
  const documents = [
    { pos: true, ref: 'POS-MAIN-000001' },
    { pos: true, ref: 'POS-MAIN-000003' },
    { pos: false, ref: 'POS-MAIN-000004' }
  ];
  assert.equal(nextReference(documents, 'MAIN'), 'POS-MAIN-000005');
  assert.equal(nextReference([{ pos: true, ref: 'POS-SOUTH-000001' }], 'NORTH'), 'POS-NORTH-000001');
  assert.ok(html.includes("nextPOSReference(db.documents,window.HesabatakBranchContext.getActiveCode())"));
  assert.ok(html.includes("nextScopedRecordId('SHIFT',db.posSessions,5)"));
  assert.match(html,/if\(checkoutSaving\)return;\s*checkoutSaving=true;/);
  assert.match(html,/finally\{\s*checkoutSaving=false;submitButton\.disabled=false;\s*\}/);
});



test('scoped record IDs remain unique when different branches create their first records', () => {
  const context = read('branch-context.js');
  const start = context.indexOf('function nextScopedRecordId(');
  const end = context.indexOf('\nfunction emitChange(', start);
  const source = context.slice(start, end);
  assert.ok(start >= 0 && end > start, 'branch-scoped record ID generator must exist');
  const rows = [{ id: 'SHIFT-NORTH-00001' }, { id: 'SHIFT-SOUTH-00001' }];
  const north = runInNewContext('(' + source + ')', { activeCode: 'NORTH', activeBranch: () => ({ code: 'NORTH' }) });
  const south = runInNewContext('(' + source + ')', { activeCode: 'SOUTH', activeBranch: () => ({ code: 'SOUTH' }) });
  assert.equal(north('SHIFT', rows, 5), 'SHIFT-NORTH-00002');
  assert.equal(south('SHIFT', rows, 5), 'SHIFT-SOUTH-00002');
  assert.equal(north('PRD', [], 6), 'PRD-NORTH-000001');
  assert.equal(south('FC', [], 5), 'FC-SOUTH-00001');
  const allBranches = runInNewContext('(' + source + ')', { activeCode: 'ALL', activeBranch: () => null });
  assert.throws(() => allBranches('SHIFT', [], 5), /اختر فرعًا محددًا/);
});

test('journal entry IDs are branch-specific in every financial workflow', () => {
  const pages = ['accounting.html', 'operations.html', 'pos.html', 'production.html'];
  for (const page of pages) {
    const html = read(page);
    assert.ok(html.includes("nextScopedRecordId('JE',db.entries,6)"), page + ' must generate branch-specific journal IDs');
  }
});
test('production orders and factory costs use branch-specific identifiers', () => {
  const production = read('production.html');
  assert.ok(production.includes("nextScopedRecordId('PRD',db.productionOrders,6)"));
  assert.ok(production.includes("nextScopedRecordId('FC',db.factoryCosts,5)"));
});

test('CRM, purchasing, HR and fixed-asset records use branch-specific IDs', () => {
  const operations = read('operations.html');
  for (const token of [
    "nextScopedRecordId('LEAD',db.crmLeads,6)",
    "nextScopedRecordId('TASK',db.crmTasks,6)",
    "nextScopedRecordId('SRV',db.serviceTickets,6)",
    "nextScopedRecordId('ACT',db.crmInteractions,6)",
    "nextScopedRecordId('Q',db.quotations,6)",
    "nextScopedRecordId('SO',db.salesOrders,6)",
    "nextScopedRecordId('REQ',db.purchaseRequisitions,6)",
    "nextScopedRecordId('SQ',db.supplierQuotes,6)",
    "nextScopedRecordId('PO',db.purchaseOrders,6)",
    "nextScopedRecordId('PRC',db.purchaseReceipts,6)",
    "nextScopedRecordId('WH',db.warehouses,6)"
  ]) assert.ok(operations.includes(token), 'operations must use ' + token);
  const accounting = read('accounting.html');
  for (const token of [
    "nextScopedRecordId('HR',db.hrEmployees,6)",
    "nextScopedRecordId('FA',db.fixedAssets,6)",
    "nextScopedRecordId('FAD',db.fixedAssetDepreciations,6)",
    "nextScopedRecordId('FADSP',db.fixedAssetDisposals,6)"
  ]) assert.ok(accounting.includes(token), 'accounting must use ' + token);
});

test('CRM, sales and purchasing record lookups remain within the active branch', () => {
  const operations = read('operations.html');
  for (const collection of ['crmLeads','crmTasks','serviceTickets','quotations','salesOrders','purchaseRequisitions','supplierQuotes','purchaseOrders','purchaseReceipts','warehouses']) {
    assert.ok(operations.includes('HesabatakBranchContext.filter(db.' + collection + ').find('), collection + ' lookup must be branch-scoped');
  }
  assert.ok(operations.includes('!window.HesabatakBranchContext.isCurrent(doc)'), 'returns must reject source invoices from another branch');
  const accounting = read('accounting.html');
  assert.ok(accounting.includes('HesabatakBranchContext.filter(db.entries).find(item=>item.id===entryId'));
  assert.ok(accounting.includes('HesabatakBranchContext.filter(db.payrollRuns).find(x=>x.id===activePayrollRunId)'));
});

test('returns and purchase receipts cannot modify inventory in another branch warehouse', () => {
  const operations = read('operations.html');
  assert.ok(operations.includes('const branchWarehouses=window.HesabatakBranchContext.visibleWarehouseList(db);'));
  assert.ok(operations.includes('const warehouseId=doc.warehouseId||branchWarehouses[0]?.id;'));
  assert.ok(operations.includes("!branchWarehouses.some(warehouse=>warehouse.id===warehouseId)"));
  assert.ok(operations.includes("!window.HesabatakBranchContext.visibleWarehouseList(db).some(warehouse=>warehouse.id===order.warehouseId)"));
});

test('sales, purchasing, invoices and stock mutations reject warehouses outside the active branch', () => {
  const operations = read('operations.html');
  const activeWarehouseGuard = "!window.HesabatakBranchContext.visibleWarehouseList(db).some(w=>w.id===warehouseId)";
  assert.equal(operations.split(activeWarehouseGuard).length - 1, 5,
    'quotations, requisitions, manual purchase orders, invoices and stock counts must validate the active branch warehouse at save time');
  assert.ok(operations.includes("!window.HesabatakBranchContext.visibleWarehouseList(db).some(w=>w.id===req.warehouseId)"),
    'supplier quotations cannot create a purchase order for a request whose warehouse is outside the active branch');
  assert.ok(operations.includes("!window.HesabatakBranchContext.visibleWarehouseList(db).some(w=>w.id===from)||!window.HesabatakBranchContext.visibleWarehouseList(db).some(w=>w.id===to)"),
    'both source and destination warehouses in a stock transfer must belong to the active branch');
  assert.ok(operations.includes("!window.HesabatakBranchContext.visibleWarehouseList(db).some(warehouse=>warehouse.id===order.warehouseId)"),
    'purchase receipts must remain restricted to the active branch warehouse');
  assert.ok(operations.includes("!branchWarehouses.some(warehouse=>warehouse.id===warehouseId)"),
    'returns must remain restricted to the source invoice branch warehouse');
});

test('default quotation and purchasing references include the active branch code', () => {
  const operations = read('operations.html');
  assert.ok(operations.includes("'QT-'+date.replace(/-/g,'')+'-'+window.HesabatakBranchContext.getActiveCode()+'-'+String(db.nextQuote)"));
  assert.ok(operations.includes("'REQ-'+date.replace(/-/g,'')+'-'+window.HesabatakBranchContext.getActiveCode()+'-'+String(db.nextPurchaseRequisition)"));
  assert.ok(operations.includes("'PO-'+localISODate().replace(/-/g,'')+'-'+window.HesabatakBranchContext.getActiveCode()+'-'+String(db.nextPurchaseOrder)"));
  assert.ok(operations.includes("'PO-'+date.replace(/-/g,'')+'-'+window.HesabatakBranchContext.getActiveCode()+'-'+String(db.nextPurchaseOrder)"));
});
test('date defaults use the local calendar date instead of UTC', () => {
  const operations = read('operations.html');
  const start = operations.indexOf('function localISODate(');
  const end = operations.indexOf("const seeds=", start);
  assert.ok(start >= 0 && end > start, 'local date helper must be defined before the operations seed data');
  const localISODate = runInNewContext('(() => {' + operations.slice(start, end) + '; return localISODate; })()');
  const cairoJustAfterMidnight = {
    getTime: () => Date.parse('2026-12-19T22:30:00.000Z'),
    getTimezoneOffset: () => -120
  };
  assert.equal(localISODate(cairoJustAfterMidnight), '2026-12-20');
  for (const page of ['operations.html', 'pos.html', 'production.html', 'accounting.html']) {
    const html = read(page);
    assert.ok(html.includes('function localISODate('), page + ' must define local date helper');
    assert.ok(!html.includes("new Date().toISOString().slice(0,10)"), page + ' must not derive the default calendar date from UTC');
    assert.ok(html.includes('localISODate()'), page + ' must use the local date for current-day defaults');
  }
});


test('cloud sync pauses background polling while the page is hidden and checks immediately when visible', () => {
  const cloud = read('cloud-sync.js');
  assert.ok(cloud.includes("setInterval(()=>{if(!document.hidden)sync(true)},15000)"), 'hidden tabs must not poll the Worker');
  assert.ok(cloud.includes("document.addEventListener('visibilitychange',()=>{if(!document.hidden&&token)sync(true)})"), 'visible tabs must check for remote changes on return');
});


test('legacy cloud sync validates the Worker URL before sending a bearer token', async () => {
  const cloud = read('cloud-sync.js');
  const start = cloud.indexOf('function apiBase()');
  const requestStart = cloud.indexOf('async function request(', start);
  const requestEnd = cloud.indexOf('\nfunction connected()', requestStart);
  assert.ok(start >= 0 && requestStart > start && requestEnd > requestStart, 'cloud sync must expose a dedicated URL validator and request function');
  const apiSource = cloud.slice(start, requestStart);
  const requestSource = cloud.slice(requestStart, requestEnd);
  const createRequest = (api, token, fetchImpl) => new Function(
    'api', 'token', 'fetch', 'URL',
    apiSource + '\n' + requestSource + '\nreturn request;'
  )(api, token, fetchImpl, URL);
  const apiBase = new Function('api', 'URL', apiSource + '; return apiBase()');
  assert.equal(apiBase('https://cloud.example/worker/', URL), 'https://cloud.example/worker');
  assert.equal(apiBase('http://localhost:8787/', URL), 'http://localhost:8787');
  assert.equal(apiBase('http://127.0.0.1:8787/', URL), 'http://127.0.0.1:8787');
  assert.throws(() => apiBase('http://public.example', URL), /HTTPS/);
  assert.throws(() => apiBase('ftp://localhost:8787', URL), /HTTPS/);
  assert.throws(() => apiBase('https://user:pass@cloud.example', URL), /رابط خدمة السحابة/);
  assert.throws(() => apiBase('https://cloud.example/?token=secret', URL), /رابط خدمة السحابة/);
  assert.ok(requestSource.indexOf('const base=apiBase()') < requestSource.indexOf('fetch('), 'URL validation must happen before fetch can receive the bearer token');
  assert.ok(requestSource.includes("credentials:'omit'") && requestSource.includes("cache:'no-store'"), 'cloud requests must omit cookies and bypass cache');

  let fetchCalls = 0;
  const blocked = createRequest('http://public.example', 'sensitive-session-token', async () => {
    fetchCalls++;
    return { ok: true, json: async () => ({}) };
  });
  await assert.rejects(() => blocked('/api/data'), /HTTPS/);
  assert.equal(fetchCalls, 0, 'an insecure endpoint must be rejected before fetch receives the session token');

  let captured;
  const allowed = createRequest('https://cloud.example/worker/', 'valid-session-token', async (url, options) => {
    captured = { url, options };
    return { ok: true, json: async () => ({ ok: true }) };
  });
  await allowed('/api/data');
  assert.equal(captured.url, 'https://cloud.example/worker/api/data');
  assert.equal(captured.options.headers.Authorization, 'Bearer valid-session-token');
  assert.equal(captured.options.credentials, 'omit');
  assert.equal(captured.options.cache, 'no-store');
});

test('cloud restore message explains how to preserve an unsubmitted local draft', () => {
  const cloud = read('cloud-sync.js');
  assert.ok(cloud.includes('انسخ تفاصيله خارجها قبل التحديث'), 'cloud restore must explain that active drafts should be copied before refreshing');
});

test('legacy public auth endpoints cap streamed JSON before any D1 query or PBKDF2 work', async () => {
  for (const path of ['/api/login', '/api/register']) {
    const db = fakeCloudDb('tenant-auth-body-cap');
    const oversized = JSON.stringify({
      companyName: 'شركة اختبار',
      email: 'valid@example.com',
      password: 'A-long-safe-password-2026',
      extra: 'x'.repeat(20_000)
    });
    const response = await worker.fetch(new Request('https://cloud.example' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: oversized
    }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(response.status, 413, path + ' must reject an oversized request body');
    assert.equal(db.statements.length, 0, path + ' must not query D1 for oversized input');
  }
});

test('legacy employee administration caps JSON before employee lookup or password hashing', async () => {
  const tenantId = 'tenant-staff-body-cap';
  const token = await testCloudToken('owner-staff-body-cap', tenantId, 'owner');
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const largeSuffix = 'x'.repeat(20_000);
  for (const request of [
    { path: '/api/users', method: 'POST', body: { email: 'staff@example.com', password: 'A-long-safe-password-2026', role: 'accountant', extra: largeSuffix } },
    { path: '/api/users/11111111-1111-4111-8111-111111111111', method: 'PATCH', body: { role: 'accountant', extra: largeSuffix } },
    { path: '/api/users/11111111-1111-4111-8111-111111111111/permissions', method: 'PUT', body: { permissions: {}, extra: largeSuffix } }
  ]) {
    const db = fakeCloudDb(tenantId);
    const response = await worker.fetch(new Request('https://cloud.example' + request.path, {
      method: request.method, headers, body: JSON.stringify(request.body)
    }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(response.status, 413, request.method + ' ' + request.path + ' must reject oversized JSON');
    assert.equal(db.statements.length, 2, request.method + ' ' + request.path + ' must stop after user and device authentication');
  }
});

test('legacy owner restore and whole-company sync cap JSON before any write batch', async () => {
  const tenantId = 'tenant-legacy-write-body-cap';
  const token = await testCloudToken('owner-legacy-write-body-cap', tenantId, 'owner');
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const requests = [
    { path: '/api/restore', method: 'POST', body: JSON.stringify({ expectedRevision: 8, targetRevision: 4, extra: 'x'.repeat(20_000) }) },
    { path: '/api/data', method: 'PUT', body: JSON.stringify({ expectedRevision: 8, payload: { simple: {}, ledger: {} }, extra: 'x'.repeat(4_700_000) }) }
  ];
  for (const request of requests) {
    const db = fakeCloudDb(tenantId);
    const response = await worker.fetch(new Request('https://cloud.example' + request.path, {
      method: request.method, headers, body: request.body
    }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(response.status, 413, request.path + ' must reject oversized JSON');
    assert.equal(db.batchStatements, undefined, request.path + ' must not start a D1 write batch');
    assert.equal(db.statements.length, 2, request.path + ' must stop after user and device authentication');
  }
});

test('cloud login performs the same password-hash work for unknown and known accounts', async () => {
  const salts = [];
  let hashes = 0;
  const fakeHash = async (password, salt) => {
    hashes++;
    salts.push(Array.from(salt));
    return password === 'correct-password' ? 'same-length-digest' : 'wrong-digest';
  };
  const missing = await verifyLoginPassword('candidate-password', null, fakeHash);
  const valid = await verifyLoginPassword('correct-password', {
    password_salt: 'AQEBAQEBAQEBAQEBAQEBAQ',
    password_hash: 'same-length-digest'
  }, fakeHash);
  const wrong = await verifyLoginPassword('wrong-password', {
    password_salt: 'AQEBAQEBAQEBAQEBAQEBAQ',
    password_hash: 'same-length-digest'
  }, fakeHash);
  assert.equal(missing, false);
  assert.equal(valid, true);
  assert.equal(wrong, false);
  assert.equal(hashes, 3, 'password hashing must run even when the account lookup returns no user');
  assert.equal(salts[0].length, 16, 'the missing-account path must use a fixed-size dummy salt');
  assert.deepEqual(salts[1], salts[2], 'existing-account checks must use the stored salt');
});

test('cloud login uses a constant-time text comparison for derived password hashes', () => {
  const source = read('cloud/src/worker.js');
  assert.ok(source.includes('function constantTimeTextEqual('));
  assert.ok(source.includes('difference|=(a[i]||0)^(b[i]||0)'));
  assert.ok(source.includes('return Boolean(user)&&constantTimeTextEqual(digest,user.password_hash)'));
  assert.ok(!source.includes('digest!==row.password_hash'), 'login must not use an early-exit string comparison for password hashes');
});

test('cloud authentication fails closed for every non-active database flag representation', async () => {
  const tenantId = 'tenant-active-flag-strict';
  const token = await testCloudToken('user-active-flag-strict', tenantId, 'owner');
  for (const isActive of [0, false, '0', null, 'inactive', 2]) {
    const db = fakeCloudDb(tenantId, [], 1, 'owner', isActive);
    const response = await worker.fetch(new Request('https://cloud.example/api/versions', {
      headers: { Authorization: 'Bearer ' + token }
    }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(response.status, 401, 'non-active flag ' + String(isActive) + ' must not authenticate');
    assert.equal(db.statements.length, 1, 'inactive users must stop after current-user lookup');
  }
});

test('cloud authentication rejects ambiguous or malformed signed JWT structures before D1 access', async () => {
  const tenantId = 'tenant-jwt-strict';
  const malformedTokens = [
    await testCloudToken('user-jwt-strict', tenantId, null, { header: { alg: 'none', typ: 'JWT' } }),
    await testCloudToken('user-jwt-strict', tenantId, null, { header: { alg: 'HS384', typ: 'JWT' } }),
    await testCloudToken('user-jwt-strict', tenantId, null, { header: { alg: 'HS256', typ: 'NOT-JWT' } }),
    await testCloudToken('user-jwt-strict', tenantId, null, { extraSegment: true }),
    await testCloudToken('user-jwt-strict', tenantId, null, { claims: { exp: String(Math.floor(Date.now() / 1000) + 300) } }),
    await testCloudToken('user-jwt-strict', tenantId, null, { claims: { exp: Date.now() / 1000 + 300 } }),
    await testCloudToken('', tenantId),
    await testCloudToken('user-jwt-strict', '')
  ];
  for (const token of malformedTokens) {
    const db = fakeCloudDb(tenantId);
    const response = await worker.fetch(new Request('https://cloud.example/api/versions', {
      headers: { Authorization: 'Bearer ' + token }
    }), { DB: db, SESSION_SECRET: 'test-secret' });
    assert.equal(response.status, 401, 'malformed JWT must not authenticate');
    assert.equal(db.statements.length, 0, 'malformed JWT must be rejected before D1 user lookup');
  }
});

test('cloud JWT verifier rejects oversized token strings before cryptographic processing', async () => {
  const db = fakeCloudDb('tenant-jwt-length-cap');
  const response = await worker.fetch(new Request('https://cloud.example/api/versions', {
    headers: { Authorization: 'Bearer ' + 'a'.repeat(9000) }
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 401);
  assert.equal(db.statements.length, 0);
});

test('Worker rejects unsafe JavaScript integer revisions on legacy, single-module, and atomic write routes', async () => {
  const tenantId = 'tenant-unsafe-revision';
  const ownerToken = await testCloudToken('owner-unsafe-revision', tenantId, 'owner');
  const headers = { Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json' };
  const unsafe = Number.MAX_SAFE_INTEGER + 1;

  const legacyDb = fakeCloudDb(tenantId);
  const legacySave = await worker.fetch(new Request('https://cloud.example/api/data', {
    method: 'PUT', headers, body: JSON.stringify({ expectedRevision: unsafe, payload: { simple: {}, ledger: {} } })
  }), { DB: legacyDb, SESSION_SECRET: 'test-secret' });
  assert.equal(legacySave.status, 400);
  assert.equal(legacyDb.batchStatements, undefined);

  const restoreDb = fakeCloudDb(tenantId);
  const restore = await worker.fetch(new Request('https://cloud.example/api/restore', {
    method: 'POST', headers, body: JSON.stringify({ expectedRevision: unsafe, targetRevision: 1 })
  }), { DB: restoreDb, SESSION_SECRET: 'test-secret' });
  assert.equal(restore.status, 400);
  assert.equal(restoreDb.batchStatements, undefined);

  const moduleDb = moduleCloudDb({ tenantId, role: 'owner' });
  const singleModule = await worker.fetch(new Request('https://cloud.example/api/modules/inventory/data', {
    method: 'PUT', headers, body: JSON.stringify({ expectedRevision: unsafe, payload: { items: [] } })
  }), { DB: moduleDb, SESSION_SECRET: 'test-secret' });
  assert.equal(singleModule.status, 400);
  assert.equal(moduleDb.statements.some(s => s.sql.includes('SELECT revision FROM tenant_module_data')), false);

  const atomicDb = transactionCloudDb({ tenantId, role: 'owner' });
  const atomic = await worker.fetch(new Request('https://cloud.example/api/modules/transaction', {
    method: 'POST', headers, body: JSON.stringify({ updates: [
      { module: 'inventory', expectedRevision: unsafe, payload: { items: [] } }
    ] })
  }), { DB: atomicDb, SESSION_SECRET: 'test-secret' });
  assert.equal(atomic.status, 400);
  assert.equal(atomicDb.batchCalls, 0);
});

test('shared cloud API URL validator allows only HTTPS or local development endpoints', () => {
  const source = read('cloud-api-base.js');
  const api = runInNewContext(source + '; globalThis.HesabatakCloudApiBase', { URL });
  assert.equal(api.normalize('https://cloud.example/worker/'), 'https://cloud.example/worker');
  assert.equal(api.normalize('http://localhost:8787/'), 'http://localhost:8787');
  assert.equal(api.normalize('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
  assert.equal(api.normalize('http://[::1]:8787/'), 'http://[::1]:8787');
  assert.throws(() => api.normalize('http://public.example'), /HTTPS/);
  assert.throws(() => api.normalize('ftp://localhost:8787'), /HTTPS/);
  assert.throws(() => api.normalize('https://user:pass@cloud.example'), /رابط خدمة السحابة/);
  assert.throws(() => api.normalize('https://cloud.example/?token=secret'), /رابط خدمة السحابة/);
  assert.throws(() => api.normalize('https://cloud.example/#access-token'), /رابط خدمة السحابة/);
});

test('team admin and module permission clients validate API URL before reading and sending session tokens', () => {
  const team = read('team.html');
  const permissions = read('cloud-permissions.js');
  const helperTag = '<script src="cloud-api-base.js"></script>';
  assert.ok(team.includes(helperTag));
  assert.ok(team.indexOf(helperTag) < team.indexOf('<script id="cloud-team-admin">'), 'team page must load URL validation before employee admin starts');
  assert.ok(team.includes('const base=api();const headers='));
  assert.ok(team.includes("credentials:'omit',cache:'no-store'"));
  assert.ok(permissions.includes('const base=api(),token=accessToken()'));
  assert.ok(permissions.includes("credentials:'omit',cache:'no-store'"));
  assert.ok(permissions.includes('HesabatakCloudApiBase?.normalize'));
});

test('module version listing is tenant-scoped and rechecks active read permission in its query', async () => {
  const tenantId = 'tenant-module-history-auth';
  const employeeId = 'employee-module-history';
  const history = [
    { revision: 2, updated_at: '2026-12-20T00:00:00.000Z', archived_at: '2026-12-20T00:01:00.000Z', authorized: 1 },
    { revision: 1, updated_at: '2026-12-19T00:00:00.000Z', archived_at: '2026-12-19T00:01:00.000Z', authorized: 1 }
  ];
  const db = moduleCloudDb({ tenantId, role: 'accountant', employeeId, moduleVersions: history,
    permissions: [{ tenant_id: tenantId, user_id: employeeId, module_key: 'inventory', can_read: 1, can_write: 0 }]
  });
  const token = await testCloudToken(employeeId, tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/modules/inventory/versions', {
    headers: { Authorization: 'Bearer ' + token }
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.module, 'inventory');
  assert.deepEqual(result.versions.map(item => item.revision), [2, 1]);
  const query = db.statements.find(statement => statement.sql.includes('tenant_module_data_versions'));
  assert.deepEqual(query.args, [employeeId, tenantId, 'inventory', tenantId, 'inventory']);
  assert.ok(query.sql.includes('u.is_active=1') && query.sql.includes('p.can_read=1'));
});

test('module version history is denied without explicit employee read permission', async () => {
  const tenantId = 'tenant-module-history-denied', employeeId = 'employee-module-history-denied';
  const db = moduleCloudDb({ tenantId, role: 'accountant', employeeId,
    moduleVersions: [{ revision: 1, updated_at: 'now', archived_at: 'now', authorized: 1 }]
  });
  const token = await testCloudToken(employeeId, tenantId);
  const response = await worker.fetch(new Request('https://cloud.example/api/modules/inventory/versions', {
    headers: { Authorization: 'Bearer ' + token }
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 403);
  assert.equal(db.statements.some(statement => statement.sql.includes('tenant_module_data_versions')), false);
});

test('module restore validates revisions and performs an owner-checked compare-and-swap update', async () => {
  const tenantId = 'tenant-module-restore', userId = 'owner-module-restore';
  const token = await testCloudToken(userId, tenantId, 'owner');
  const statements = []; let changes = 1;
  const db = {
    statements,
    prepare(sql) {
      const statement = { sql, args: [], bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes('SELECT tenant_id,role,is_active FROM users WHERE id=?')) return { tenant_id: tenantId, role: 'owner', is_active: 1 };
          if (sql.startsWith('UPDATE tenant_module_data')) return changes ? { revision: 4, payload: JSON.stringify({ items: [{ sku: 'RESTORED', qty: 2 }] }), updated_at: this.args[3] } : null;
          return null;
        }
      };
      statements.push(statement); return statement;
    }
  };
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const invalid = await worker.fetch(new Request('https://cloud.example/api/modules/inventory/restore', {
    method: 'POST', headers, body: JSON.stringify({ expectedRevision: 3, targetRevision: 0 })
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(invalid.status, 400);
  assert.equal(statements.filter(s => s.sql.startsWith('UPDATE tenant_module_data')).length, 0);

  const restored = await worker.fetch(new Request('https://cloud.example/api/modules/inventory/restore', {
    method: 'POST', headers, body: JSON.stringify({ expectedRevision: 3, targetRevision: 1 })
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(restored.status, 200);
  const result = await restored.json();
  assert.deepEqual({ module: result.module, revision: result.revision, restoredFrom: result.restoredFrom }, { module: 'inventory', revision: 4, restoredFrom: 1 });
  const update = statements.find(statement => statement.sql.startsWith('UPDATE tenant_module_data'));
  assert.ok(update.sql.includes('FROM tenant_module_data_versions'));
  assert.ok(update.sql.includes("is_active=1 AND role='owner'"));
  assert.equal(update.args[0], tenantId);
  assert.equal(update.args[1], 'inventory');
  assert.equal(update.args[2], 1);
  assert.equal(update.args[3], result.updatedAt);
  assert.deepEqual(update.args.slice(4), [tenantId, 'inventory', 3, tenantId, 'inventory', 1, userId, tenantId]);
  assert.deepEqual(result.payload, { items: [{ sku: 'RESTORED', qty: 2 }] });
  assert.ok(update.sql.includes('RETURNING revision,payload,updated_at'), 'restore must return the committed snapshot without a second network read');
});

test('module restore reports a conflict if the live expected revision changed', async () => {
  const tenantId = 'tenant-module-restore-conflict', userId = 'owner-module-restore-conflict';
  const token = await testCloudToken(userId, tenantId, 'owner');
  const db = { prepare(sql) { return { sql, args: [], bind(...args) { this.args = args; return this; },
    async first() {
      if (sql.includes('SELECT tenant_id,role,is_active FROM users WHERE id=?')) return { tenant_id: tenantId, role: 'owner', is_active: 1 };
      if (sql.startsWith('UPDATE tenant_module_data')) return null;
      return null;
    } }; } };
  const response = await worker.fetch(new Request('https://cloud.example/api/modules/inventory/restore', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: 8, targetRevision: 2 })
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).conflict, true);
});

test('module cloud client lists module history and restores with the expected live revision', async () => {
  const calls = [];
  const client = createModuleCloudHarness(async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/versions')) return { ok: true, json: async () => ({ module: 'inventory', versions: [
      { revision: 2, updatedAt: '2026-12-20T00:00:00.000Z', archivedAt: '2026-12-20T00:01:00.000Z' }
    ] }) };
    return { ok: true, json: async () => ({ ok: true, module: 'inventory', revision: 5, restoredFrom: 2 }) };
  });
  const versions = await client.listVersions('inventory');
  assert.equal(versions.versions[0].revision, 2);
  const result = await client.restore('inventory', 4, 2);
  assert.equal(result.revision, 5);
  assert.equal(calls[0].url, 'https://cloud.example/api/modules/inventory/versions');
  assert.equal(calls[1].url, 'https://cloud.example/api/modules/inventory/restore');
  assert.equal(calls[1].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[1].options.body), { expectedRevision: 4, targetRevision: 2 });
  await assert.rejects(client.restore('inventory', 4, 0), /غير صالحة/);
  await assert.rejects(client.listVersions('unknown'), /غير معتمدة/);
});

test('module history UI compares all cloud modules and backs up locally before restoring', async () => {
  const source = read('module-history.mjs');
  const page = read('operations.html');
  assert.ok(source.includes("import { splitLegacyLedger, mergeLegacyLedger } from './module-data.mjs'"));
  assert.ok(source.includes('guard.hasInteracted()'));
  assert.ok(source.includes('Promise.all(WRITABLE.map(name => cloud.read(name)))'));
  assert.ok(source.indexOf('localStorage.setItem(backupKey') < source.indexOf('cloud.restore(module'));
  assert.ok(source.includes('mergeLegacyLedger({ ...localModules, [module]: result.payload })'));
  assert.ok(source.includes('localStorage.setItem(LEDGER_KEY, JSON.stringify(nextLedger))'));
  assert.ok(source.includes("dispatchEvent?.(new Event('hesabatak:cloud-snapshot-updated'))"));
  assert.ok(page.indexOf('module-history.mjs') > page.indexOf('ledger-cloud.mjs'));
  await assert.doesNotReject(() => import('./module-history.mjs'));
});

test('reports are read-only and cannot be restored even by the company owner', async () => {
  const tenantId = 'tenant-reports-restore-denied';
  const token = await testCloudToken('owner-reports-restore-denied', tenantId, 'owner');
  const db = {
    statements: [],
    prepare(sql) {
      const statement = { sql, args: [], bind(...args) { this.args = args; return this; },
        async first() { if (sql.includes('SELECT tenant_id,role,is_active FROM users WHERE id=?')) return { tenant_id: tenantId, role: 'owner', is_active: 1 }; return null; },
        async run() { throw new Error('read-only reports must never be updated'); }
      };
      this.statements.push(statement); return statement;
    }
  };
  const response = await worker.fetch(new Request('https://cloud.example/api/modules/reports/restore', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: 1, targetRevision: 1 })
  }), { DB: db, SESSION_SECRET: 'test-secret' });
  assert.equal(response.status, 403);
  assert.equal(db.statements.length, 2, 'owner and legacy-device authentication must be the only database queries');
});

test('module client refuses to restore the read-only reports module before network access', async () => {
  let calls = 0;
  const client = createModuleCloudHarness(async () => { calls++; return { ok: true, json: async () => ({}) }; });
  await assert.rejects(client.restore('reports', 4, 2), /للقراءة فقط/);
  assert.equal(calls, 0);
});

test('module history migration has an atomic archive trigger and bounded retention', () => {
  const migration = read('cloud/migrations/0006_module_data_versions.sql');
  assert.match(migration, /PRIMARY KEY \(tenant_id, module_key, revision\)/);
  assert.match(migration, /FOREIGN KEY \(tenant_id, module_key\)/);
  assert.match(migration, /AFTER UPDATE ON tenant_module_data/);
  assert.match(migration, /OLD\.revision <> NEW\.revision/);
  assert.match(migration, /ORDER BY revision DESC LIMIT 20/);
});

test('module history table distinguishes original update time from archive time', () => {
  const source = read('module-history.mjs');
  assert.ok(source.includes("['الإصدار', 'آخر تعديل على البيانات', 'تاريخ الأرشفة', 'إجراء']"));
  assert.ok(source.includes('dateLabel(version.updatedAt)'));
  assert.ok(source.includes('dateLabel(version.archivedAt)'));
});


function authRateLimitDb(options={}) {
 const buckets=new Map(),statements=[];
 return {
  buckets,statements,
  prepare(sql){
   const statement={sql,args:[],bind(...args){this.args=args;return this;},
    async first(){
     if(sql.includes("INSERT INTO auth_rate_limits")){
      const [key,nowMs,resetBefore]=this.args;
      const previous=buckets.get(key);
      const row=!previous||previous.window_started_at<=resetBefore
       ?{window_started_at:nowMs,attempts:1}
       :{window_started_at:previous.window_started_at,attempts:previous.attempts+1};
      buckets.set(key,row);
      return {...row};
     }
     if(sql.includes("SELECT id FROM users WHERE email=?"))return options.existingEmail?{id:"existing-user"}:null;
     if(sql.includes("SELECT u.id,u.tenant_id,u.password_salt"))return null;
     return null;
    },
    async run(){return {meta:{changes:1}};}
   };
   statements.push(statement);return statement;
  }
 };
}

test('HMAC authentication rate limits count attempts, reset expired windows, and keep raw identifiers out of D1', async () => {
 const db=authRateLimitDb(),env={DB:db,SESSION_SECRET:'test-secret'};
 const identity='owner@example.test|203.0.113.8';
 for(let attempt=1;attempt<=3;attempt++){
  const result=await consumeAuthRateLimit(env,'login-email',identity,3,1000,5000+(attempt-1)*100);
  assert.equal(result.allowed,true);
  assert.equal(result.attempts,attempt);
 }
 const blocked=await consumeAuthRateLimit(env,'login-email',identity,3,1000,5400);
 assert.equal(blocked.allowed,false);
 assert.equal(blocked.attempts,4);
 assert.equal(blocked.retryAfterMs,600);
 const reset=await consumeAuthRateLimit(env,'login-email',identity,3,1000,6000);
 assert.equal(reset.allowed,true);
 assert.equal(reset.attempts,1);
 const separate=await consumeAuthRateLimit(env,'register-ip','203.0.113.8',10,3600000,6000);
 assert.equal(separate.attempts,1);
 assert.equal(db.buckets.size,2);
 for(const key of db.buckets.keys()){
  assert.match(key,/^[A-Za-z0-9_-]{43}$/,'D1 must store a fixed-size HMAC digest, not the raw IP or email');
  assert.ok(!key.includes('owner')&&!key.includes('203.0.113.8'));
 }
});

test('registration endpoint throttles repeated account creation by Cloudflare client IP', async () => {
 const db=authRateLimitDb({existingEmail:true}),env={DB:db,SESSION_SECRET:'test-secret'};
 const makeRequest=()=>new Request('https://cloud.example/api/register',{
  method:'POST',
  headers:{'Content-Type':'application/json','CF-Connecting-IP':'198.51.100.20'},
  body:JSON.stringify({companyName:'شركة اختبار',email:'owner@example.test',password:'A-long-safe-password-2026',deviceId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',deviceName:'جهاز اختبار',devicePlatform:'Windows',userAgent:'test-agent'})
 });
 for(let i=0;i<10;i++){
  const response=await worker.fetch(makeRequest(),env);
  assert.equal(response.status,409,'the existing email should be checked during the allowed attempts');
 }
 const blocked=await worker.fetch(makeRequest(),env);
 assert.equal(blocked.status,429);
 assert.ok(Number(blocked.headers.get('Retry-After'))>0);
 assert.equal(db.statements.filter(s=>s.sql.includes('SELECT id FROM users WHERE email=?')).length,10,'the blocked request must stop before the duplicate-email query');
});

test('login endpoint checks IP and normalized-email buckets before user lookup and PBKDF2', () => {
 const source=read('cloud/src/worker.js');
 const start=source.indexOf('if(req.method==="POST"&&path==="/api/login")');
 const end=source.indexOf('const session=await auth',start);
 assert.ok(start>=0&&end>start);
 const handler=source.slice(start,end);
 const throttle=handler.indexOf('checkAuthRateLimits');
 const lookup=handler.indexOf('SELECT u.id,u.tenant_id,u.password_salt');
 const hash=handler.indexOf('verifyLoginPassword(password,row)');
 assert.ok(throttle>=0&&lookup>throttle&&hash>throttle,'rate limiting must happen before database lookup and expensive PBKDF2 work');
 assert.ok(handler.includes('scope:"login-ip"')&&handler.includes('scope:"login-email"'));
 assert.ok(handler.includes('await clearAuthRateLimit(env,"login-email",email)'), 'a successful password login should reset the email bucket');
});


test('module cloud adapter blocks all local writes when the current cloud tenant differs from the local data binding', async () => {
 let calls=0;
 const client=createModuleCloudHarness(async()=>{calls++;return {ok:true,json:async()=>({ok:true})}},tenantTestToken('tenant-b'),'https://cloud.example','tenant-a');
 assert.deepEqual(JSON.parse(JSON.stringify(client.tenantStatus())),{sessionTenant:'tenant-b',localTenant:'tenant-a',mismatch:true,unbound:false});
 await assert.rejects(client.write('sales',1,{documents:[]}),/مرتبطة بشركة أخرى/);
 await assert.rejects(client.transaction([{module:'sales',expectedRevision:1,payload:{documents:[]}}]),/مرتبطة بشركة أخرى/);
 await assert.rejects(client.restore('sales',2,1),/مرتبطة بشركة أخرى/);
 await assert.rejects(client.syncParties([{name:'عميل قديم',kind:'customer'}]),/مرتبطة بشركة أخرى/);
 assert.equal(calls,0,'a tenant mismatch must be rejected before any local data is sent');
});

test('module initialization requires a separate explicit import confirmation when local tenant is different or unknown', async () => {
 let captured;
 const client=createModuleCloudHarness(async(url,options)=>{
  captured={url,options};
  return {ok:true,json:async()=>({ok:true,revisions:{accounting:1,parties:1,sales:1,purchases:1,inventory:1,treasury:1,production:1,pos:1}})};
 },tenantTestToken('tenant-b'),'https://cloud.example','tenant-a');
 const modules=['accounting','parties','sales','purchases','inventory','treasury','production','pos'];
 const updates=modules.map(module=>({module,expectedRevision:0,payload:{rows:[]}}));
 await assert.rejects(client.initialize(updates),/استيراد منفصل/);
 assert.equal(captured,undefined);
 const result=await client.initialize(updates,{allowCrossTenantImport:true});
 assert.equal(result.ok,true);
 assert.equal(captured.url,'https://cloud.example/api/modules/initialize');
 assert.equal(client.tenantStatus().mismatch,false);
 assert.equal(client.tenantStatus().localTenant,'tenant-b');
});

test('first-use unbound local data is blocked from direct writes until an explicit import is confirmed', async () => {
 let calls=0;
 const client=createModuleCloudHarness(async()=>{calls++;return {ok:true,json:async()=>({ok:true})}},tenantTestToken('tenant-new'));
 assert.deepEqual(JSON.parse(JSON.stringify(client.tenantStatus())),{sessionTenant:'tenant-new',localTenant:null,mismatch:false,unbound:true});
 await assert.rejects(client.write('inventory',1,{items:[{sku:'A'}]}),/لم يتم ربط البيانات المحلية/);
 assert.equal(calls,0);
 client.markLocalTenant();
 assert.equal(client.tenantStatus().unbound,false);
 await client.write('inventory',1,{items:[{sku:'A'}]});
 assert.equal(calls,1);
});

test('ledger cloud mutation refuses tenant mismatch and binds unbound data only after exact pre-mutation matches', async () => {
 const source=read('ledger-cloud.mjs');
 assert.ok(source.includes("if(binding?.mismatch)return {synced:false,reason:'tenant-mismatch'}"));
 assert.ok(source.includes("if(binding?.unbound&&typeof cloud.markLocalTenant==='function')cloud.markLocalTenant()"));
 assert.ok(source.indexOf("if(binding?.unbound&&typeof cloud.markLocalTenant")>source.indexOf("if (!samePayload(snapshot.payload, before[module]))"), 'unbound local data must only be bound after remote pre-mutation data matches');
});

test('cloud sync reconciles the tenant marker on startup and blocks automatic or unconfirmed cross-company legacy uploads', () => {
 const cloud=read('cloud-sync.js');
 assert.ok(cloud.includes("const BASE='hesabatak_cloud_baseline_v1',REV='hesabatak_cloud_revision_v1',API='hesabatak_cloud_api_v1',TENANT='hesabatak_cloud_tenant_v1',LOCAL_TENANT='hesabatak_local_data_tenant_v1'"));
 assert.ok(cloud.includes('function reconcileSessionTenant()'));
 assert.ok(cloud.includes("localStorage.setItem(LOCAL_TENANT,previousTenant)"));
 assert.ok(cloud.includes('if(binding?.mismatch||binding?.unbound){conflict=true;'));
 assert.ok(cloud.includes("async function push(data,force=false){if(localStorage.getItem(MODULE_SOURCE)==='modules')return pushModuleBackedSimple(data,force);const binding=window.HesabatakModuleCloud?.tenantStatus?.();if(binding?.mismatch||binding?.unbound)"));
 assert.ok(cloud.includes('localStorage.setItem(LOCAL_TENANT,binding.sessionTenant)'));
});

test('owner module backfill imports only the signed-in company cloud snapshot and never overwrites initialized modules', () => {
 const init=read('module-initialize.mjs');
 const worker=read('cloud/src/worker.js');
 assert.ok(init.includes('cloud.backfillLegacy()'));
 assert.ok(worker.includes('FROM app_data WHERE tenant_id=?'));
 assert.ok(worker.includes('FROM tenant_module_data WHERE tenant_id=?'));
 assert.ok(worker.includes('NOT EXISTS(SELECT 1 FROM tenant_module_data WHERE tenant_id=?)'));
 assert.ok(worker.includes('legacySnapshotPreserved:true'));
 assert.ok(!init.includes('localStorage'));
});


test('all ledger screens explain when cloud sync is blocked by a different company binding', () => {
  for (const page of ['operations.html', 'accounting.html', 'pos.html', 'production.html']) {
    const html = read(page);
    assert.ok(html.includes("result.reason==='tenant-mismatch'"), page + ' must handle the tenant mismatch result');
    assert.ok(html.includes('جلسة السحابة تخص شركة مختلفة'), page + ' must explain why the cloud write was blocked');
  }
});


test('cloud README documents tenant binding as an accidental-transfer safeguard, not a server security boundary', () => {
 const readme=read('cloud/README.md');
 assert.ok(readme.includes('hesabatak_local_data_tenant_v1'));
 assert.ok(readme.includes('يرفض الكتابة والمزامنة المباشرة')||readme.includes('تُرفض الكتابة والمزامنة المباشرة'));
 assert.ok(readme.includes('علامة الشركة المحلية وسلوك التأكيد وسيلة لتجنب النقل العرضي فقط'));
 assert.ok(readme.includes('عزل الشركات الفعلي يظل مفروضًا في Worker وD1'));
});


test('an empty local workspace binds to the signed-in tenant only when the remote legacy package is empty', () => {
  const cloud=read('cloud-sync.js');
  const remoteEmpty=cloud.indexOf('if(remote.revision===0)');
  const localDataBlock=cloud.indexOf("if(!localEmpty(local)){conflict=true",remoteEmpty);
  const binding=cloud.indexOf("const emptyBinding=window.HesabatakModuleCloud?.tenantStatus?.();if(emptyBinding?.sessionTenant)localStorage.setItem(LOCAL_TENANT,emptyBinding.sessionTenant)",localDataBlock);
  const ready=cloud.indexOf("state('متصل — لا توجد بيانات بعد')",localDataBlock);
  assert.ok(remoteEmpty>=0&&localDataBlock>remoteEmpty&&binding>localDataBlock&&ready>binding,'tenant binding must happen after non-empty local data is blocked and only on an empty remote workspace');
});

test('module cloud client reads the owner-only legacy bundle without mutating local tenant binding', async () => {
  let captured;
  const client = createModuleCloudHarness(async (url, options) => {
    captured = { url, options };
    return { ok: true, json: async () => ({
      revision: 7,
      companyId: 'tenant-client-read',
      payload: { simple: { entries: [] }, ledger: { accounts: [] } }
    }) };
  }, tenantTestToken('tenant-client-read'));
  const result = await client.readLegacyCompany();
  assert.equal(result.revision, 7);
  assert.deepEqual(result.payload, { simple: { entries: [] }, ledger: { accounts: [] } });
  assert.equal(captured.url, 'https://cloud.example/api/data');
  assert.equal(captured.options.method, 'GET');
  assert.equal(client.tenantStatus().unbound, true, 'a read alone must not bind the local device');
});

test('module cloud client validates the legacy company package shape', async () => {
  const client = createModuleCloudHarness(async () => ({
    ok: true, json: async () => ({ revision: -1, payload: [] })
  }), tenantTestToken('tenant-client-invalid'));
  await assert.rejects(client.readLegacyCompany(), /غير صالحة/);
});

test('new-device download requires all modules or none, backs up before replacing local storage, and records the company baseline', () => {
  const source = read('module-history.mjs');
  assert.ok(source.includes('cloud.readLegacyCompany()'));
  assert.ok(source.includes('if (error?.status !== 404 && error?.status !== 403) throw error'), 'employee accounts must continue to filtered module reads when the owner-only legacy package is forbidden');
  assert.ok(source.includes('Promise.all(WRITABLE.map(module => cloud.read(module)))'));
  assert.ok(source.includes('الوحدات والفروع المصرح بها لهذا الحساب'), 'download feedback must state that the local snapshot is filtered by server permissions');
  assert.ok(source.includes('initializedCount !== 0 && initializedCount !== WRITABLE.length'));
  assert.ok(source.includes('mergeLegacyLedger(remoteModules)'));
  assert.ok(source.includes('legacy?.payload?.ledger'));
  assert.ok(source.indexOf('localStorage.setItem(backupKey') < source.indexOf('localStorage.setItem(SIMPLE_KEY'));
  assert.ok(source.includes('globalThis.localStorage.setItem(BASELINE_KEY, JSON.stringify(nextSnapshot))'));
  assert.ok(source.includes('globalThis.sessionStorage.setItem(REVISION_KEY, String(legacy?.revision ?? 0))'));
  assert.ok(source.includes('cloud.markLocalTenant()'));
  assert.ok(source.includes('localTenant: globalThis.localStorage.getItem(LOCAL_TENANT_KEY)'));
  assert.ok(source.includes('source: globalThis.localStorage.getItem(SOURCE_KEY)'));
});

test('branch cost migration documents the historical average-cost limitation and device download process', () => {
  const readme = read('README.md');
  const guide = read('guide.html');
  const cloud = read('cloud/README.md');
  assert.ok(readme.includes('لا تحتوي على تكلفة سابقة مستقلة لكل فرع'));
  assert.ok(guide.includes('يبدأ كل فرع قديم من متوسط التكلفة العام القديم'));
  assert.ok(cloud.includes('لا يمكن استنتاج تكلفة تاريخية مختلفة لكل فرع'));
  assert.ok(readme.includes('زر «تنزيل بيانات الشركة إلى هذا الجهاز»'));
  assert.ok(guide.includes('جهاز جديد أو جهاز يستخدمه أكثر من شخص'));
  assert.ok(cloud.includes('إذا أعاد الخادم 403 للموظف'));
});

// Accept versioned asset URLs so cache busting does not invalidate the functional contract.
test('POS and production pages expose the server-filtered employee download flow', () => {
  for (const page of ['pos.html', 'production.html']) {
    const html = read(page);
    assert.ok(
      html.includes('<script type="module" src="module-history.mjs"></script>') ||
      html.includes('<script type="module" src="module-history.mjs?v='),
      page + ' must expose the safe data download action'
    );
  }
  const history = read('module-history.mjs');
  assert.ok(history.includes('if (error?.status !== 404 && error?.status !== 403) throw error'));
  assert.ok(history.includes('const remoteModules = Object.fromEntries(snapshots.map(snapshot => [snapshot.module, snapshot.payload]))'));
  assert.ok(history.includes('downloadedLedger = mergeLegacyLedger(remoteModules)'));
  assert.ok(history.includes('globalThis.localStorage.setItem(backupKey, JSON.stringify(backup))'));
});

test('module-backed devices keep legacy sync from replacing the module ledger', () => {
  const sync = read('cloud-sync.js');
  const history = read('module-history.mjs');
  const client = read('module-cloud.js');
  assert.ok(sync.includes("localStorage.getItem(MODULE_SOURCE)==='modules'"));
  assert.ok(sync.includes('await syncModuleBackedSimple(remote,silent)'));
  assert.ok(sync.includes('const payload={simple:local.simple,ledger:data.payload?.ledger??null}'));
  assert.ok(sync.includes('if(localStorage.getItem(MODULE_SOURCE)===\'modules\')return pullModuleBackedSimple(data)'));
  assert.ok(sync.includes('لم يتم رفع أو استبدال دفتر الوحدات السحابية'));
  assert.ok(client.includes("localStorage.setItem('hesabatak_local_data_source_v1','modules')"));
  assert.ok(history.includes("setItem(SOURCE_KEY, 'modules')"));
  assert.ok(history.indexOf('localStorage.setItem(backupKey') < history.indexOf("setItem(SOURCE_KEY, 'modules')"));
});


test('all application pages load shared current-date defaults and plus markers', () => {
  const pages = ['index.html', 'accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html', 'guide.html'];
  for (const page of pages) {
    const html = read(page);
    assert.ok(html.includes('form-defaults.js?v=20261221-smart-inputs-1'), page + ' must load the shared form defaults');
  }
  const helper = read('form-defaults.js');
  for (const id of [
    'saveDoc', 'addProduct', 'saveTransfer', 'saveCount', 'saveVoucher',
    'addaccount', 'saveFixedAsset', 'saveHrAttendance', 'openShift',
    'checkout', 'saveRecipe', 'saveProduction', 'cloudStaffCreate',
    'cloudBranchCreate', 'addEmployee'
  ]) {
    assert.ok(helper.includes("'" + id + "'"), 'missing plus marker for create action: ' + id);
  }
  assert.ok(helper.includes("input.value = today"), 'blank date inputs must default to the local current day');
  assert.ok(helper.includes("input.value = currentMonth"), 'blank month inputs must default to the current month');
  assert.ok(helper.includes("element.insertBefore(mark, element.firstChild)"), 'create actions must display a leading plus mark');
  assert.ok(helper.includes("new MutationObserver"), 'dynamically rendered create actions must also get plus marks');
});

test('shared form defaults use the first saved event date for report start fields', () => {
  const helper = read('form-defaults.js');
  const storage = new Map([
    ['hesabatak_smart_v1', JSON.stringify({ entries: [{ date: '2026-12-20' }, { date: '2026-11-06' }] })],
    ['hesabatak_double_entry_v1', JSON.stringify({
      entries: [{ date: '2026-12-11' }, { date: '2026-10-01' }],
      documents: [{ date: '2026-09-28' }],
      vouchers: [{ date: '2026-10-02' }]
    })]
  ]);
  const window = { localStorage: { getItem: key => storage.get(key) || null } };
  const document = { readyState: 'loading', addEventListener() {} };
  runInNewContext(helper, { window, document, Date, Number, String, Array, Set, Object });
  const defaults = window.HesabatakFormDefaults;
  assert.equal(defaults.firstQuickEventDate, '2026-11-06');
  assert.equal(defaults.firstLedgerEventDate, '2026-10-01');
  assert.equal(defaults.firstBusinessEventDate, '2026-09-28');
  assert.equal(defaults.earliestDate([{ date: '2026-12-21' }, { date: '2026-09-01' }], ['date']), '2026-09-01');
  assert.equal(defaults.localISODate(new Date(2026, 11, 21, 12)), '2026-12-21');
});


test('contextual quick-add buttons are attached to entity selectors across the application', () => {
  const pages = ['index.html', 'operations.html', 'accounting.html', 'pos.html', 'production.html', 'team.html', 'modules.html', 'guide.html'];
  for (const page of pages) {
    const html = read(page);
    assert.ok(html.includes('quick-add.js?v=20261222-quick-add-nowrap-1'), page + ' must load contextual quick add');
  }
  const helper = read('quick-add.js');
  for (const id of [
    'party', 'voucherParty', 'quoteParty', 'purchaseQuoteSupplier',
    'purchaseOrderSupplier', 'serviceTicketCustomer', 'statementParty',
    'crmTaskRelated', 'crmInteractionRelated', 'customer',
    'product', 'transferSku', 'countSku', 'finished', 'productionProduct',
    'invoiceWarehouse', 'quoteWarehouse', 'purchaseReqWarehouse',
    'purchaseOrderWarehouse', 'transferFrom', 'transferTo', 'countWarehouse',
    'warehouse', 'productionWarehouse', 'voucherOffsetAccount',
    'statementAccount', 'assetPaymentAccount', 'assetDisposeAccount',
    'payrollPaymentAccount', 'hrAttendanceEmployee', 'voucherCash',
    'treasuryTransferFrom', 'treasuryTransferTo'
  ]) {
    assert.ok(new RegExp('\\b' + id + '\\s*:').test(helper), 'missing quick-add selector mapping: ' + id);
  }
  for (const title of [
    'إضافة عميل أو مورد', 'إضافة صنف جديد', 'إضافة مخزن جديد',
    'إضافة حساب جديد', 'إضافة موظف جديد', 'إضافة خزينة أو حساب بنكي'
  ]) assert.ok(helper.includes(title), 'missing quick-add form: ' + title);
  assert.ok(helper.includes('حفظ والاختيار'), 'the new record must be selected after save');
  assert.ok(helper.includes('guardApi.create(localStorage, LEDGER_KEY)'), 'quick-add must use guarded ledger persistence');
  assert.ok(helper.includes("new StorageEvent('storage'"), 'existing open page logic must receive the new record without losing its form state');
  assert.ok(helper.includes('enqueueMutation'), 'new records should use the normal cloud mutation bridge when signed in');
  assert.ok(helper.includes("select.classList.contains('acc')"), 'journal account rows need an add action too');
  assert.ok(helper.includes("select.classList.contains('component')"), 'production recipe ingredients need an add action too');
});


test('add product action validates, preserves the ledger on conflict, and reports failures', () => {
  const html = read('operations.html');
  assert.ok(html.includes('<button type="button" class="primary" id="addProduct">إضافة الصنف</button>'));
  assert.ok(html.includes('id="productSaveStatus"'), 'the product form must show save feedback');
  assert.ok(html.includes("button.disabled=true"), 'prevent duplicate submissions while saving');
  assert.ok(html.includes("if(branchCode==='ALL')"), 'prevent creating products in the all-branches read-only view');
  assert.ok(html.includes("normalizedSku"), 'normalize product codes before checking duplicates');
  assert.ok(html.includes('rollbackLocal(beforeState);'), 'restore the previous state or keep the newest one when saving fails');
  assert.ok(html.includes("status.textContent='تعذر إضافة الصنف: '+message"), 'show the reason when product creation fails');
  assert.ok(html.includes('button.disabled=false'), 're-enable the add product button after success or failure');
  assert.ok(html.includes("const cloudMessage=await syncCloudMutation(beforeState,db)"), 'retain the existing safe cloud sync path');
});


test('contextual quick-add reads the current entity type when the plus button is pressed', () => {
  const helper = read('quick-add.js');
  assert.ok(
    helper.includes('const currentConfig = getSelectConfig(select);'),
    'quick-add must recalculate the entity type at click time, not keep the page-load value'
  );
  assert.ok(
    helper.includes('openDialog(select, currentConfig);'),
    'the modal must use the freshly calculated selector configuration'
  );
  assert.ok(helper.includes("document.getElementById('kind')?.value === 'purchase'"));
  assert.ok(helper.includes("document.getElementById('voucherKind')?.value === 'payment'"));
  assert.ok(helper.includes("document.getElementById('statementKind')?.value === 'supplier'"));
});
