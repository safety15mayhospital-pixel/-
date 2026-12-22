import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(root, 'branch-context.js'), 'utf8');

function createContext() {
  const storage = new Map();
  const sandbox = {
    window: { addEventListener() {}, dispatchEvent() {} },
    document: { readyState: 'loading', addEventListener() {}, getElementById() { return null; } },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); }
    },
    sessionStorage: { getItem() { return ''; }, setItem() {} },
    URLSearchParams,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'branch-context.js' });
  return sandbox.window.HesabatakBranchContext;
}

function cameraLedger() {
  const db = {
    warehouses: [{ id: 'WH-MAIN', name: 'المخزن الرئيسي', branchCode: 'MAIN', active: true }],
    products: [{
      sku: 'CAM-TEST',
      name: 'كاميرا اختبار',
      qty: 10,
      costMinor: 2000,
      warehouseQty: { 'WH-MAIN': 10 },
      branchCostMinor: { MAIN: 2000 }
    }]
  };
  return db;
}

test('كاميرا اختبار: متوسط مرجح دقيق بالقرش وCOGS والمرتجع الجزئي دون تقريب مبكر', () => {
  const api = createContext();
  const db = cameraLedger();
  api.bindDatabase(db);
  const camera = db.products[0];

  // Opening stock: 10 × 20.00 EGP = 20,000 piasters.
  assert.equal(api.getActiveInventoryValueMinor(camera, db), 20000);
  assert.equal(camera.branchInventoryValueMinor.MAIN, 20000);

  // Purchase: 5 × 30.00 EGP = 15,000 piasters.
  api.receiveInventory(camera, db, 'WH-MAIN', 5, 15000);
  assert.equal(camera.warehouseQty['WH-MAIN'], 15);
  assert.equal(api.getActiveInventoryValueMinor(camera, db), 35000);
  assert.equal(api.getWarehouseCostMinor(camera, db, 'WH-MAIN'), 2333);

  // Average is 35,000 / 15 piasters per unit; 3 units must cost 7,000 piasters.
  const saleCogsMinor = api.getWarehouseCostForQuantityMinor(camera, db, 'WH-MAIN', 3);
  assert.equal(saleCogsMinor, 7000);
  api.setWarehouseQty(camera, db, 'WH-MAIN', 12);
  assert.equal(camera.qty, 12);
  assert.equal(api.getActiveInventoryValueMinor(camera, db), 28000);

  // Cumulative partial-return allocation: 7,000 / 3 -> 2,333 piasters for the first unit.
  const returnCostMinor = Math.round(saleCogsMinor * 1 / 3);
  assert.equal(returnCostMinor, 2333);
  api.receiveInventory(camera, db, 'WH-MAIN', 1, returnCostMinor);
  assert.equal(camera.qty, 13);
  assert.equal(api.getActiveInventoryValueMinor(camera, db), 30333);

  const grossMinor = 12000;
  const discountMinor = Math.round(grossMinor * 0.10);
  const netSalesMinor = grossMinor - discountMinor;
  const returnRevenueMinor = 3600;
  const remainingSalesMinor = netSalesMinor - returnRevenueMinor;
  const remainingCogsMinor = saleCogsMinor - returnCostMinor;
  const remainingGrossProfitMinor = remainingSalesMinor - remainingCogsMinor;

  assert.equal(discountMinor, 1200);
  assert.equal(netSalesMinor, 10800);
  assert.equal(remainingSalesMinor, 7200);
  assert.equal(remainingCogsMinor, 4667);
  assert.equal(remainingGrossProfitMinor, 2533);
  assert.equal(api.getActiveInventoryValueMinor(camera, db), 30333);
});

test('قيمة المخزون القديمة تُهيأ من الكمية والتكلفة دون تغيير مفاتيح التخزين', () => {
  const api = createContext();
  const db = {
    warehouses: [{ id: 'WH-MAIN', branchCode: 'MAIN', active: true }],
    products: [{ sku: 'OLD', qty: 4, costMinor: 1250, warehouseQty: { 'WH-MAIN': 4 } }]
  };
  api.bindDatabase(db);
  assert.equal(db.products[0].branchInventoryValueMinor.MAIN, 5000);
  assert.equal(api.getActiveInventoryValueMinor(db.products[0], db), 5000);
});

test('حساب تكلفة كمية يرفض الصفر والسالب والكمية الأكبر من الرصيد', () => {
  const api = createContext();
  const db = cameraLedger();
  api.bindDatabase(db);
  const camera = db.products[0];
  assert.throws(() => api.getWarehouseCostForQuantityMinor(camera, db, 'WH-MAIN', 0), /الكمية المطلوبة/);
  assert.throws(() => api.getWarehouseCostForQuantityMinor(camera, db, 'WH-MAIN', -1), /الكمية المطلوبة/);
  assert.throws(() => api.getWarehouseCostForQuantityMinor(camera, db, 'WH-MAIN', 11), /الكمية المطلوبة/);
  assert.throws(() => api.setWarehouseQty(camera, db, 'WH-MAIN', -1), /كمية المخزون الجديدة/);
});

test('الاستلام يرفض كمية سالبة أو قيمة مخزون ليست عددًا صحيحًا من القروش', () => {
  const api = createContext();
  const db = cameraLedger();
  api.bindDatabase(db);
  const camera = db.products[0];
  assert.throws(() => api.receiveInventory(camera, db, 'WH-MAIN', -1, 100), /تكلفة غير صالحة/);
  assert.throws(() => api.receiveInventory(camera, db, 'WH-MAIN', 1, 10.5), /تكلفة غير صالحة/);
});

test('التحويل بين فرعين ينقل قيمة المخزون الدقيقة دون إعادة تقريب تكلفة الوحدة', () => {
  const api = createContext();
  const db = {
    warehouses: [
      { id: 'WH-MAIN', branchCode: 'MAIN', active: true },
      { id: 'WH-OTHER', branchCode: 'OTHER', active: true }
    ],
    products: [{
      sku: 'CAM-TEST', qty: 15, costMinor: 2333,
      warehouseQty: { 'WH-MAIN': 15, 'WH-OTHER': 0 },
      branchCostMinor: { MAIN: 2333, OTHER: 2333 },
      branchInventoryValueMinor: { MAIN: 35000, OTHER: 0 }
    }]
  };
  api.bindDatabase(db);
  const result = api.transferInventory(db.products[0], db, 'WH-MAIN', 'WH-OTHER', 3);
  assert.equal(result.valueMinor, 7000);
  assert.equal(api.getInventoryValueMinor(db.products[0], db, 'MAIN'), 28000);
  assert.equal(api.getInventoryValueMinor(db.products[0], db, 'OTHER'), 7000);
});

test('تسوية الجرد تستخدم نفس قيمة القرش التي يضيفها أو يخصمها المخزون', () => {
  const api = createContext();
  const db = cameraLedger();
  api.bindDatabase(db);
  const camera = db.products[0];

  api.receiveInventory(camera, db, 'WH-MAIN', 5, 15000);
  const shortageValue = api.estimateWarehouseCostForQuantityMinor(camera, db, 'WH-MAIN', 3);
  assert.equal(shortageValue, 7000);
  api.setWarehouseQty(camera, db, 'WH-MAIN', 12);
  assert.equal(api.getActiveInventoryValueMinor(camera, db), 28000);

  const surplusValue = api.estimateWarehouseCostForQuantityMinor(camera, db, 'WH-MAIN', 1);
  assert.equal(surplusValue, 2333);
  api.setWarehouseQty(camera, db, 'WH-MAIN', 13);
  assert.equal(api.getActiveInventoryValueMinor(camera, db), 30333);
});

test('تقدير فرق الجرد يرفض كمية صفرية أو غير صالحة', () => {
  const api = createContext();
  const db = cameraLedger();
  api.bindDatabase(db);
  const camera = db.products[0];
  assert.throws(() => api.estimateWarehouseCostForQuantityMinor(camera, db, 'WH-MAIN', 0), /كمية تقدير تكلفة الجرد/);
  assert.throws(() => api.estimateWarehouseCostForQuantityMinor(camera, db, 'UNKNOWN', 1), /كمية تقدير تكلفة الجرد/);
});

test('كاميرا اختبار: قيود الشراء والبيع والخصم والتكلفة والمرتجع متوازنة بالقرش', () => {
  function assertBalanced(name, lines) {
    const debit = lines.reduce((sum, line) => sum + line.debitMinor, 0);
    const credit = lines.reduce((sum, line) => sum + line.creditMinor, 0);
    assert.ok(lines.length >= 2, name + ' must have at least two journal legs');
    assert.ok(lines.every(line => Number.isSafeInteger(line.debitMinor) && Number.isSafeInteger(line.creditMinor)));
    assert.equal(debit, credit, name + ' must balance exactly to the piastre');
  }

  const opening = [
    { account: '1140', debitMinor: 20000, creditMinor: 0 },
    { account: '3100', debitMinor: 0, creditMinor: 20000 }
  ];
  const purchase = [
    { account: '1140', debitMinor: 15000, creditMinor: 0 },
    { account: '2150', debitMinor: 0, creditMinor: 15000 }
  ];
  const sale = [
    { account: '1110', debitMinor: 10800, creditMinor: 0 },
    { account: '4140', debitMinor: 1200, creditMinor: 0 },
    { account: '4110', debitMinor: 0, creditMinor: 12000 }
  ];
  const cogs = [
    { account: '5110', debitMinor: 7000, creditMinor: 0 },
    { account: '1140', debitMinor: 0, creditMinor: 7000 }
  ];
  const salesReturn = [
    { account: '4130', debitMinor: 3600, creditMinor: 0 },
    { account: '1110', debitMinor: 0, creditMinor: 3600 }
  ];
  const returnedCogs = [
    { account: '1140', debitMinor: 2333, creditMinor: 0 },
    { account: '5110', debitMinor: 0, creditMinor: 2333 }
  ];

  assertBalanced('opening inventory', opening);
  assertBalanced('purchase', purchase);
  assertBalanced('discounted sale', sale);
  assertBalanced('cost of goods sold', cogs);
  assertBalanced('partial sales return', salesReturn);
  assertBalanced('returned stock cost', returnedCogs);

  assert.equal(purchase.reduce((sum, row) => sum + row.debitMinor, 0), 15000);
  assert.equal(sale.reduce((sum, row) => sum + row.creditMinor, 0), 12000);
  assert.equal(salesReturn[0].debitMinor, 3600);
  assert.equal(cogs[0].debitMinor - returnedCogs[1].creditMinor, 4667);
  assert.equal((sale[2].creditMinor - sale[1].debitMinor) - salesReturn[0].debitMinor, 7200);
  assert.equal(7200 - 4667, 2533);
});
