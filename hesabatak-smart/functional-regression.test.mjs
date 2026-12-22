import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext, Script } from 'node:vm';

const root=dirname(fileURLToPath(import.meta.url));
const read=name=>readFileSync(resolve(root,name),'utf8');

test('legacy customer and supplier records migrate into the shared accounting ledger once',()=>{
  const values=new Map([['hesabatak_smart_v1',JSON.stringify({entries:[],parties:[
    {name:'عميل قديم',type:'عميل',phone:'0100',note:'ملاحظة'},
    {name:'مورد قديم',type:'مورد',phone:'0200',note:''}
  ]})]]);
  const localStorage={
    getItem:key=>values.has(key)?values.get(key):null,
    setItem:(key,value)=>values.set(key,String(value))
  };
  const context={
    localStorage,
    HesabatakLocalLedgerGuard:{create(storage,key){
      let baseline=storage.getItem(key);
      return {save(value){
        if(storage.getItem(key)!==baseline)return {saved:false};
        baseline=JSON.stringify(value);storage.setItem(key,baseline);return {saved:true};
      }};
    }},
    HesabatakBranchContext:{
      getActiveCode:()=> 'MAIN',prepareSave:()=>{},recordSaved:()=>{},
      filter:rows=>[]
    }
  };
  runInNewContext(read('ledger-store.js'),context);
  const store=context.HesabatakLedgerStore;
  const db=store.bootstrap();
  assert.ok(Array.isArray(db.accounts));
  assert.ok(Array.isArray(db.entries));
  assert.ok(Array.isArray(db.products));
  assert.ok(Array.isArray(db.parties));
  assert.ok(Array.isArray(db.warehouses));
  assert.ok(db.warehouses.length>0);
  assert.equal(db.parties.length,2);
  assert.equal(db.parties[0].kind,'customer');
  assert.equal(db.parties[1].kind,'supplier');
  assert.equal(store.listParties({includeInactive:true}).length,2,'company-wide customers and suppliers remain visible regardless of active branch filter');
  store.bootstrap();
  assert.equal(JSON.parse(localStorage.getItem('hesabatak_double_entry_v1')).parties.length,2);
});

test('shared party records can be edited and soft-disabled without deletion',()=>{
  const values=new Map();
  const localStorage={
    getItem:key=>values.has(key)?values.get(key):null,
    setItem:(key,value)=>values.set(key,String(value))
  };
  const context={
    localStorage,
    HesabatakLocalLedgerGuard:{create(storage,key){
      let baseline=storage.getItem(key);
      return {save(value){
        if(storage.getItem(key)!==baseline)return {saved:false};
        baseline=JSON.stringify(value);storage.setItem(key,baseline);return {saved:true};
      }};
    }},
    HesabatakBranchContext:{getActiveCode:()=> 'MAIN',prepareSave:()=>{},recordSaved:()=>{},filter:rows=>rows}
  };
  runInNewContext(read('ledger-store.js'),context);
  const store=context.HesabatakLedgerStore;
  store.bootstrap();
  store.upsertParty({name:'شركة اختبار',kind:'عميل',phone:'0101'},'');
  store.upsertParty({name:'شركة اختبار معدلة',kind:'عميل ومورد',phone:'0102'},'شركة اختبار');
  store.setPartyActive('شركة اختبار معدلة',false);
  const rows=store.listParties({includeInactive:true});
  assert.equal(rows.length,1);
  assert.equal(rows[0].name,'شركة اختبار معدلة');
  assert.equal(rows[0].kind,'both');
  assert.equal(rows[0].active,false);
  assert.equal(store.listParties().length,0);
});

test('operations initializes the canonical ledger and declares account lookup as a hoisted function',()=>{
  const html=read('operations.html');
  assert.match(html,/const initialLedger=window\.HesabatakLedgerStore\.bootstrap\(\)/);
  assert.match(html,/function account\(code\)\{return db\.accounts\.find\(a=>a\.code===code\);\}/);
  assert.match(html,/function renderVoucherParties\(\)/);
  assert.match(html,/function renderStatementParties\(\)/);
  assert.match(html,/اختر الصنف/);
});

test('POS can start with an empty but valid shared ledger and local actions are not rolled back by sync absence',()=>{
  const html=read('pos.html');
  assert.match(html,/const initialLedger=window\.HesabatakLedgerStore\.bootstrap\(\)/);
  assert.match(html,/let db=initialLedger/);
  assert.match(html,/async function syncCloudMutation\(beforeSnapshot,afterSnapshot\)/);
  assert.doesNotMatch(html,/لا توجد بيانات الفتح سمارت صالحة\. افتح البرنامج الرئيسي أولًا/);
});

test('trial balance assigns natural credit balances to the credit column',()=>{
  const page=read('accounting.html');
  const core=read('accounting-core.mjs');
  assert.match(page,/netDebit:debitNormal\?Math\.max\(signed,0\):Math\.max\(-signed,0\)/);
  assert.match(page,/netCredit:debitNormal\?Math\.max\(-signed,0\):Math\.max\(signed,0\)/);
  assert.match(core,/debitMinor: debitNormal \? Math\.max\(balanceMinor, 0\) : Math\.max\(-balanceMinor, 0\)/);
  assert.match(core,/creditMinor: debitNormal \? Math\.max\(-balanceMinor, 0\) : Math\.max\(balanceMinor, 0\)/);
});

test('index renders canonical parties with edit and disable actions',()=>{
  const page=read('index.html');
  assert.match(page,/HesabatakLedgerStore\.upsertParty/);
  assert.match(page,/data-party-edit/);
  assert.match(page,/data-party-active/);
  assert.match(page,/HesabatakLedgerStore\.setPartyActive/);
  assert.match(page,/data-party-delete/);
  assert.match(page,/HesabatakLedgerStore\.deleteParty/);
  assert.match(page,/partyOriginalName/);
});

test('sync settings opens the existing home root tab and displays its modal',()=>{
  const shell=read('browser-shell-v2.js');
  assert.match(shell,/var opened=api\.open\(url\)\|\|api\.active\(\)/);
  assert.match(shell,/if\(opened\.root\)\{showCloudPanel\(document\);return;\}/);
});

test('embedded headers no longer cover child content and newly opened tabs show loading state',()=>{
  const css=read('interaction-fixes.css');
  const tabs=read('app-tabs.js');
  assert.match(css,/html\.afs-tab-embedded \.mizan-sticky-nav\{[\s\S]*?position:relative!important/);
  assert.match(css,/\.afs-tab-loading/);
  assert.match(tabs,/afs-tab-loading/);
  assert.match(tabs,/تعذر فتح الصفحة/);
  assert.match(read('module-history.mjs'),/font-size:16px;line-height:1\.5/);
  assert.match(read('module-history.mjs'),/doc\.querySelector\('\.erp-main'\)/);
});

test('primary buttons preserve readable foreground/background on hover and focus',()=>{
  const css=read('interaction-fixes.css');
  assert.match(css,/button\.primary:hover/);
  assert.match(css,/color:#fff!important/);
  assert.match(css,/button:not\(:disabled\):not\(\.primary\)/);
});

test('all main pages load the final interaction fixes and mark embedded mode before content paints',()=>{
  for(const page of ['index.html','operations.html','pos.html','accounting.html','production.html','team.html','modules.html','guide.html']){
    const html=read(page);
    assert.match(html,/interaction-fixes\.css\?v=20261222-interaction-1/);
    assert.match(html,/afs-embedded/);
    if (['index.html','operations.html','pos.html','accounting.html','production.html'].includes(page)) {
      assert.match(html,/ledger-store\.js\?v=20261221-ledger-store-4/);
    }
  }
});

test('floating Arabic button diagnostics remains valid JavaScript and uses the Arabic font stack',()=>{
  const source=read('button-lab.js');
  assert.doesNotThrow(()=>new Script(source));
  assert.match(source,/IBM Plex Sans Arabic/);
  assert.doesNotMatch(source,/🧪 فاحص الأزرار/);
});

test('party deletion is blocked when a historical document refers to the party',()=>{
  const values=new Map();
  const localStorage={getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value))};
  const context={
    localStorage,
    HesabatakLocalLedgerGuard:{create(storage,key){
      let baseline=storage.getItem(key);
      return {save(value){if(storage.getItem(key)!==baseline)return {saved:false};baseline=JSON.stringify(value);storage.setItem(key,baseline);return {saved:true};}};
    }},
    HesabatakBranchContext:{getActiveCode:()=> 'MAIN',prepareSave:()=>{},recordSaved:()=>{},filter:rows=>rows}
  };
  runInNewContext(read('ledger-store.js'),context);
  const store=context.HesabatakLedgerStore;
  store.bootstrap();
  store.upsertParty({name:'عميل له فاتورة',kind:'customer'},'');
  const snapshot=JSON.parse(localStorage.getItem('hesabatak_double_entry_v1'));
  snapshot.documents.push({ref:'INV-1',party:'عميل له فاتورة'});
  localStorage.setItem('hesabatak_double_entry_v1',JSON.stringify(snapshot));
  assert.throws(()=>store.deleteParty('عميل له فاتورة'),/مرتبط بمستندات أو حركات تاريخية/);
  assert.equal(store.listParties().length,1);
});

test('unused parties can be permanently deleted without leaving a stale master record',()=>{
  const values=new Map();
  const localStorage={getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value))};
  const context={
    localStorage,
    HesabatakLocalLedgerGuard:{create(storage,key){
      let baseline=storage.getItem(key);
      return {save(value){if(storage.getItem(key)!==baseline)return {saved:false};baseline=JSON.stringify(value);storage.setItem(key,baseline);return {saved:true};}};
    }},
    HesabatakBranchContext:{getActiveCode:()=> 'MAIN',prepareSave:()=>{},recordSaved:()=>{},filter:rows=>rows}
  };
  runInNewContext(read('ledger-store.js'),context);
  const store=context.HesabatakLedgerStore;
  store.bootstrap();
  store.upsertParty({name:'عميل غير مستخدم',kind:'customer'},'');
  assert.equal(store.deleteParty('عميل غير مستخدم'),true);
  assert.equal(store.listParties().length,0);
});

test('sales notebook review groups sales in insertion order by ten and checks the exact notebook total',()=>{
  const context={};
  runInNewContext(read('sales-review-core.js'),context);
  const api=context.HesabatakSalesReview;
  const documents=[];
  for(let i=1;i<=21;i++){
    documents.push({type:'بيع',ref:'SALE-'+String(i).padStart(2,'0'),date:'2026-12-'+String(22-i).padStart(2,'0'),totalMinor:i*100});
    if(i===4)documents.push({type:'شراء',ref:'PUR-1',totalMinor:90000});
  }
  const groups=api.buildGroups(documents,10,'MAIN');
  assert.deepEqual(Array.from(groups,group=>group.count),[10,10,1]);
  assert.equal(groups[0].rows[0].ref,'SALE-01','review must preserve insertion order, not date order');
  assert.equal(groups[0].rows[9].ref,'SALE-10');
  assert.equal(groups[1].rows[0].ref,'SALE-11');
  assert.equal(groups[0].totalMinor,5500);
  assert.equal(groups[0].complete,true);
  assert.equal(groups[2].complete,false);
  assert.equal(api.parseMoneyToMinor('١٬٢٣٤٫٥٠'),123450);
  assert.equal(api.parseMoneyToMinor('1,234.50'),123450);
  assert.equal(api.parseMoneyToMinor('1.234,50'),123450);
  assert.equal(api.parseMoneyToMinor('12.345'),1234500,'three digits after a separator are treated as a thousands group');
  assert.equal(api.parseMoneyToMinor('12.3456'),null,'more than three digits after a separator is not a valid amount');
  assert.equal(api.isMatched(groups[0]),false);
  groups[0].rows.forEach(row=>{
    row.salesNotebookReview={
      signature:groups[0].signature,programTotalMinor:groups[0].totalMinor,
      notebookTotalMinor:groups[0].totalMinor,branchCode:'MAIN',
      reviewedAt:'2026-12-21T10:00:00.000Z'
    };
  });
  assert.equal(api.isMatched(groups[0]),true);
  const altered=documents.map(row=>row.ref==='SALE-10'?{...row,totalMinor:999}:row);
  assert.equal(api.isMatched(api.buildGroups(altered,10,'MAIN')[0]),false,
    'editing an invoice must invalidate its earlier notebook match');
});

test('operations page exposes the ten-sale notebook review and saves its match through the guarded sync path',()=>{
  const html=read('operations.html');
  assert.match(html,/sales-review-core\.js\?v=20261221-sales-review-2/);
  assert.match(html,/المراجعة الذكية لدفتر المبيعات/);
  assert.match(html,/renderSalesNotebookReview\(branchDocuments\)/);
  assert.match(html,/buildGroups\(branchDocuments, 10, branchCode\)/);
  assert.match(html,/parseMoneyToMinor/);
  assert.match(html,/await syncCloudMutation\(before, db\)/);
});

test('legacy stock quantities are carried into the main warehouse when warehouseQty is empty',()=>{
  const values=new Map([['hesabatak_double_entry_v1',JSON.stringify({
    accounts:[],entries:[],next:1,
    warehouses:[{id:'WH-LEGACY',name:'المخزن الرئيسي',active:true}],
    products:[{sku:'OLD-1',name:'صنف قديم',qty:5,costMinor:100,warehouseQty:{}}]
  })]]);
  const localStorage={getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value))};
  const context={
    localStorage,
    HesabatakLocalLedgerGuard:{create(storage,key){
      let baseline=storage.getItem(key);
      return {save(value){if(storage.getItem(key)!==baseline)return {saved:false};baseline=JSON.stringify(value);storage.setItem(key,baseline);return {saved:true};}};
    }},
    HesabatakBranchContext:{getActiveCode:()=> 'MAIN',prepareSave:()=>{},recordSaved:()=>{},filter:rows=>rows}
  };
  runInNewContext(read('ledger-store.js'),context);
  const db=context.HesabatakLedgerStore.bootstrap();
  assert.equal(db.products[0].warehouseQty['WH-LEGACY'],5);
});
