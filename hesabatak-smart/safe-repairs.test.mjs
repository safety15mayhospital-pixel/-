import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const root=dirname(fileURLToPath(import.meta.url));
const read=name=>readFileSync(resolve(root,name),'utf8');
const context={};
runInNewContext(read('sales-review-core.js'),context);
const api=context.HesabatakSalesReview;

test('sales ledger keeps original ten-row boundaries for 0, 1, 9, 10, 11, 20 and 21 sales',()=>{
 for(const count of [0,1,9,10,11,20,21]){
  const rows=Array.from({length:count},(_,index)=>({
   type:'بيع',ref:'SALE-'+String(index+1).padStart(2,'0'),
   date:'2026-12-'+String(21-index).padStart(2,'0'),
   party:'عميل '+(index+1),productName:'صنف '+(index+1),
   totalMinor:(index+1)*125
  }));
  const groups=api.buildGroups(rows,10,'MAIN');
  assert.deepEqual(Array.from(groups,group=>group.count),
   count===0?[]:Array.from({length:Math.ceil(count/10)},(_,index)=>Math.min(10,count-index*10)));
  assert.deepEqual(Array.from(groups.flatMap(group=>group.rows.map(row=>row.ref))),rows.map(row=>row.ref),
   'grouping must retain insertion order, not displayed date order');
  const groupSum=groups.reduce((sum,group)=>sum+(group.totalMinor||0),0);
  const expected=rows.reduce((sum,row)=>sum+row.totalMinor,0);
  assert.equal(groupSum,expected);
 }
});

test('sales filtering preserves original group totals and calculates matching subtotals separately',()=>{
 const rows=Array.from({length:21},(_,index)=>({
  type:'بيع',ref:'SALE-'+String(index+1).padStart(2,'0'),
  date:'2026-12-'+String(21-index).padStart(2,'0'),
  party:index===10?'شركة النور':'عميل '+(index+1),
  productName:index===10?'كاميرا IP':'صنف '+(index+1),
  totalMinor:(index+1)*100
 }));
 const groups=api.buildGroups(rows,10,'MAIN');
 const filtered=api.filterGroups(groups,{query:'كاميرا'});
 assert.deepEqual(Array.from(filtered,group=>group.number),[1,2,3]);
 assert.deepEqual(Array.from(filtered,group=>group.matchedCount),[0,1,0]);
 assert.deepEqual(Array.from(filtered,group=>group.totalMinor),Array.from(groups,group=>group.totalMinor),
  'search must not change any original group subtotal');
 assert.equal(filtered[1].matchedTotalMinor,1100);
 assert.equal(filtered.reduce((sum,group)=>sum+group.matchedTotalMinor,0),1100);
 const dateFiltered=api.filterGroups(groups,{fromDate:'2026-12-11',toDate:'2026-12-11'});
 assert.equal(dateFiltered.reduce((sum,group)=>sum+group.matchedCount,0),1);
 assert.equal(dateFiltered[1].matchedRows[0].ref,'SALE-11');
});

test('operations page retains the smart review while exposing barcode and separate sales ledger controls',()=>{
 const page=read('operations.html');
 assert.match(page,/id="pbarcode"/);
 assert.match(page,/normalizedBarcode/);
 assert.match(page,/normalizeCode\(x\.sku\)===normalizedSku\|\|normalizeCode\(x\.barcode\)===normalizedSku/);
 assert.match(page,/previousParty/);
 assert.match(page,/productSaveStatus/);
 assert.match(page,/renderSalesNotebookReview\(branchDocuments\)/);
 assert.match(page,/renderSalesNotebookLedger\(branchDocuments\)/);
 assert.match(page,/salesLedgerSearch/);
 assert.match(page,/salesLedgerPrint/);
 assert.match(page,/oldSku=sel\.value[\s\S]*?if\(oldSku&&\[\.\.\.sel\.options\]\.some\(option=>option\.value===oldSku\)\)sel\.value=oldSku/);
});

test('offline branch initialization dispatches a change event so branch controls refill',()=>{
 const branch=read('branch-context.js');
 assert.match(branch,/if\(!token\)\{[\s\S]*?paintSelector\(\);\s*emitChange\(\);[\s\S]*?reason:'offline'/);
 assert.match(read('operations.html'),/addEventListener\('afs-branch-change',\(\)=>render\(\)\)/);
 assert.match(read('pos.html'),/addEventListener\('afs-branch-change',\(\)=>fill\(\)\)/);
});

test('POS searches by SKU or barcode, stores canonical SKU and refreshes stock hint after checkout',()=>{
 const page=read('pos.html');
 assert.match(page,/p\.sku,p\.barcode/);
 assert.match(page,/const inputCode=.*p=product\(inputCode\),sku=p\?\.sku\|\|inputCode/);
 assert.match(page,/render\(\);selectProduct\(\);\s*const cloudMessage/);
});

test('quick movements are searchable and editable in place without generating a new ID',()=>{
 const page=read('index.html');
 assert.match(page,/entriesSearch/);
 assert.match(page,/data-edit-entry/);
 assert.match(page,/Object\.assign\(existing,payload\)/);
 assert.match(page,/state\.entries\.unshift\(\{id:crypto\.randomUUID\(\),\.\.\.payload\}\)/);
 assert.match(page,/entriesSearch.*addEventListener\('input',render\)/);
});

test('inventory exact-value engine is used by sales, cashier and stock-count journals',()=>{
 const branch=read('branch-context.js');
 const operations=read('operations.html');
 const pos=read('pos.html');
 assert.match(branch,/function getWarehouseCostForQuantityMinor\(/);
 assert.match(branch,/function estimateWarehouseCostForQuantityMinor\(/);
 assert.match(branch,/function setWarehouseQty\(/);
 assert.match(operations,/getWarehouseCostForQuantityMinor\(x\.product,db,warehouseId,x\.qty\)/);
 assert.match(operations,/estimateWarehouseCostForQuantityMinor\(p,db,warehouseId,Math\.abs\(diff\)\)/);
 assert.match(pos,/getWarehouseCostForQuantityMinor\(p,db,warehouseId,qty\)/);
 assert.match(pos,/line\.cogsMinor=nextCost-cost\.allocatedMinor/);
});

test('sidebar navigation uses semantic SVG icons instead of repeated first letters',()=>{
 const shell=read('browser-shell-v2.js');
 assert.match(shell,/function sidebarSvgIcon\(label\)/);
 assert.match(shell,/icon\.innerHTML=sidebarSvgIcon\(group\.title\)/);
 assert.match(shell,/itemIcon\.innerHTML=sidebarSvgIcon\(item\[0\]\)/);
 assert.doesNotMatch(shell,/group\.title\.trim\(\)\.charAt\(0\)|item\[0\]\.trim\(\)\.charAt\(0\)/);
 assert.match(shell,/section\.classList\.remove\('is-open'\)/);
});

test('button tester is in normal document flow and detects aria-expanded menu toggles',()=>{
 const lab=read('button-lab.js');
 assert.match(lab,/position:relative;display:block;width:fit-content/);
 assert.match(lab,/\.panel\{position:static/);
 assert.match(lab,/beforeExpanded: control\.getAttribute\('aria-expanded'\)/);
 assert.match(lab,/control\.getAttribute\('aria-expanded'\) !== item\.beforeExpanded/);
 assert.match(lab,/close\.innerHTML = '<svg/);
});

test('RTL selectors and cloud-history controls stay aligned without overlapping',()=>{
 const quick=read('quick-add.js');
 const history=read('module-history.mjs');
 const layout=read('layout-compact-v4.css');
 const interaction=read('interaction-fixes.css');
 assert.match(quick,/flex-flow:row nowrap!important/);
 assert.match(quick,/flex:0 0 40px!important/);
 assert.match(history,/hsmModuleHistoryStatus/);
 assert.match(history,/white-space:normal;overflow-wrap:anywhere/);
 assert.match(layout,/flex-wrap:nowrap!important/);
 assert.match(layout,/border-inline-start:0!important/);
 assert.match(interaction,/\.report-filters>\.field\{margin-bottom:0!important/);
 assert.match(interaction,/@media\(prefers-reduced-motion:reduce\)/);
});

test('dashboard dates and counts use consistent Arabic locale formatting',()=>{
 const page=read('index.html');
 assert.match(page,/function formatArabicCount\(value\)/);
 assert.match(page,/function displayArabicDate\(value\)/);
 assert.match(page,/formatArabicCount\(entries\.length\)/);
 assert.match(page,/displayArabicDate\(from\)/);
 assert.match(page,/displayArabicDate\(entry\.date\)/);
 assert.match(page,/formatArabicCount\(state\.entries\.length\)/);
});

test('production valuation consumes unique raw materials using exact branch inventory cents',()=>{
 const page=read('production.html');
 assert.match(page,/const required=new Map\(\)/);
 assert.match(page,/current\.qty\+=need/);
 assert.match(page,/getWarehouseCostForQuantityMinor\(p,db,warehouseId,need\)/);
 assert.match(page,/setWhQty\(p,x\.warehouseId,whQty\(p,x\.warehouseId\)-l\.qty\)/);
 assert.match(page,/validProductionDate\(productionDate\)/);
 assert.match(page,/setWhQty=\(p,id,n\)=>window\.HesabatakBranchContext\.setWarehouseQty\(p,db,id,n\)/);
});

test('quick navigation toolbars use SVG icons instead of font-dependent glyphs on all main pages',()=>{
 for(const file of ['index.html','operations.html','pos.html','accounting.html','production.html','team.html','modules.html','guide.html']){
  const page=read(file);
  const start=page.indexOf('<div class="mizan-toolbar" aria-label="شريط الأدوات السريع">');
  assert.notEqual(start,-1,file+' must contain the quick toolbar');
  const end=page.indexOf('</div>',start);
  assert.notEqual(end,-1,file+' quick toolbar must close');
  const toolbar=page.slice(start,end);
  assert.match(toolbar,/class="afs-toolbar-icon"/,file+' quick toolbar must use SVG icon containers');
  assert.doesNotMatch(toolbar,/<span>[⌂▦▤▣⇄▥؟]<\/span>/,file+' quick toolbar must not rely on unsupported glyph fonts');
 }
 const css=read('layout-compact-v4.css');
 assert.match(css,/\.mizan-toolbar a \.afs-toolbar-icon svg\{/);
});

test('cloud staff permissions expose role presets and keep custom server-enforced access',()=>{
 const ui=read('cloud-permissions.js');
 const worker=read('cloud/src/worker.js');
 for(const role of ['admin','accountant','inventory','sales','cashier','viewer']){
  assert.match(ui,new RegExp('\\\\b'+role+'\\\\s*:'),role+' preset must exist');
 }
 assert.match(ui,/modulePermissionPreset/);
 assert.match(ui,/modulePermissionApply/);
 assert.match(ui,/تطبيق النموذج على الشاشة فقط/);
 assert.match(ui,/حفظ الصلاحيات/);
 assert.match(ui,/can_read,can_write/);
 assert.match(worker,/async function hasModuleAccess/);
 assert.match(worker,/tenant_module_permissions WHERE tenant_id=\\? AND user_id=\\? AND module_key=\\?/);
 assert.match(worker,/employeePermissionsMatch/);
 assert.match(worker,/can_write=1/);
 assert.match(worker,/const allowedRoles=\\["admin","accountant","inventory","sales","cashier","viewer"\\]/);
});
