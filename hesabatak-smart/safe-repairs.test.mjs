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
 assert.match(page,/render\(\);selectProduct\(\);const cloudMessage/);
});

test('quick movements are searchable and editable in place without generating a new ID',()=>{
 const page=read('index.html');
 assert.match(page,/entriesSearch/);
 assert.match(page,/data-edit-entry/);
 assert.match(page,/Object\.assign\(existing,payload\)/);
 assert.match(page,/state\.entries\.unshift\(\{id:crypto\.randomUUID\(\),\.\.\.payload\}\)/);
 assert.match(page,/entriesSearch.*addEventListener\('input',render\)/);
});
