(function(){
'use strict';
const TOKEN_KEY='hesabatak_cloud_token_v1';
const API_KEY='hesabatak_cloud_api_v1';
const CACHE_PREFIX='afs_branch_cache_v1:';
const ACTIVE_PREFIX='afs_active_branch_v1:';
const DEFAULT_API='https://hesabatak-smart-db.safety15mayhospital.workers.dev';
const COLLECTIONS=[
 'entries','warehouses','fixedAssets','fixedAssetDepreciations','fixedAssetDisposals',
 'hrEmployees','hrAttendance','payrollRuns',
 'documents','quotations','salesOrders','purchaseRequisitions','supplierQuotes',
 'purchaseOrders','purchaseReceipts','transfers','stockCounts','crmLeads',
 'crmTasks','serviceTickets','crmInteractions','vouchers','returns',
 'treasuryTransfers','productionOrders','factoryCosts','posSessions'
];
let tenantId='offline',userId='offline',isOwner=false,branches=[{id:'LOCAL-MAIN',code:'MAIN',name:'الفرع الرئيسي',is_main:true,is_active:true}],activeCode='MAIN',baseline=null,refreshPromise=null;
const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
function decodeTokenIdentity(){
 try{
  const token=sessionStorage.getItem(TOKEN_KEY)||'',part=token.split('.')[1];
  if(!part)return null;
  const value=part.replace(/-/g,'+').replace(/_/g,'/');
  const padded=value+'='.repeat((4-value.length%4)%4);
  const payload=JSON.parse(atob(padded));
  if(typeof payload.tenant!=='string'||!payload.tenant||typeof payload.sub!=='string'||!payload.sub)return null;
  return {tenant:payload.tenant,user:payload.sub};
 }catch{return null}
}
function storageTenant(){
 const identity=decodeTokenIdentity();
 if(identity){tenantId=identity.tenant;userId=identity.user;try{localStorage.setItem('afs_last_tenant_v1',tenantId)}catch{}}
 else{userId='offline';try{tenantId=localStorage.getItem('afs_last_tenant_v1')||'offline'}catch{tenantId='offline'}}
 return tenantId;
}
function cacheKey(){return CACHE_PREFIX+tenantId+':'+userId}
function activeKey(){return ACTIVE_PREFIX+tenantId+':'+userId}
function ownerKey(){return 'afs_branch_owner_v1:'+tenantId+':'+userId}
function activeBranch(){if(activeCode==='ALL')return null;return branches.find(x=>x.code===activeCode&&x.is_active!==false)||branches.find(x=>x.code==='MAIN'&&x.is_active!==false)||branches.find(x=>x.is_active!==false)||null}
function emitChange(){
 const branch=activeBranch(),all=activeCode==='ALL';
 const detail={code:all?'ALL':(branch?.code||'MAIN'),name:all?'كل الفروع — عرض إجمالي للقراءة فقط':(branch?.name||'الفرع الرئيسي')};
 window.dispatchEvent(new CustomEvent('afs-branch-change',{detail}));
 const status=document.getElementById('afsBranchStatus');
 if(status&&all)status.textContent='عرض إجمالي لكل الفروع — القراءة فقط. اختر فرعًا محددًا لإضافة أو تعديل حركة.';
}
function setActive(code){
 if(String(code)==='ALL'){
  if(!isOwner)return false;
  activeCode='ALL';
  try{localStorage.setItem(activeKey(),activeCode)}catch{}
  paintSelector();emitChange();return true;
 }
 const target=branches.find(x=>x.code===String(code)&&x.is_active!==false);
 if(!target)return false;
 activeCode=target.code;
 try{localStorage.setItem(activeKey(),activeCode)}catch{}
 paintSelector();emitChange();return true;
}
function paintSelector(){
 const select=document.getElementById('afsBranchSelect');if(!select)return;
 const old=activeCode;select.replaceChildren();
 if(isOwner){
  const option=document.createElement('option');option.value='ALL';option.textContent='كل الفروع — عرض إجمالي (للقراءة فقط)';select.appendChild(option);
 }
 branches.filter(x=>x.is_active!==false).forEach(branch=>{
  const option=document.createElement('option');option.value=branch.code;option.textContent=branch.name+' ('+branch.code+')';select.appendChild(option);
 });
 if(isOwner&&old==='ALL'){activeCode='ALL';select.value='ALL';}
 else if(branches.some(x=>x.code===old&&x.is_active!==false))select.value=old;
 else{activeCode=branches.find(x=>x.is_active!==false)?.code||'';select.value=activeCode;try{localStorage.setItem(activeKey(),activeCode)}catch{}}
}
function mountSelector(){
 if(document.getElementById('afsBranchSwitcher'))return;
 const host=document.querySelector('.mizan-toolbar')||document.querySelector('.top')||document.querySelector('header');
 if(!host)return;
 const wrap=document.createElement('div');wrap.id='afsBranchSwitcher';wrap.className='afs-branch-switcher';
 wrap.innerHTML='<label for="afsBranchSelect">الفرع النشط</label><select id="afsBranchSelect" aria-label="اختر الفرع النشط"></select><span id="afsBranchStatus" role="status">بيانات الفرع تُحفظ محليًا أولًا.</span>';
 host.appendChild(wrap);
 const select=wrap.querySelector('select');select.addEventListener('change',()=>setActive(select.value));
 paintSelector();
}
function loadCache(){
 let cached=null;
 try{cached=JSON.parse(localStorage.getItem(cacheKey())||'null')}catch{}
 if(Array.isArray(cached))branches=cached.filter(x=>x&&typeof x.code==='string'&&typeof x.name==='string');
 else if(userId==='offline')branches=[{id:'LOCAL-MAIN',code:'MAIN',name:'الفرع الرئيسي',is_main:true,is_active:true}];
 else branches=[];
 try{isOwner=localStorage.getItem(ownerKey())==='1'}catch{isOwner=false}
 try{activeCode=localStorage.getItem(activeKey())||branches.find(x=>x.is_active!==false)?.code||''}catch{activeCode=branches.find(x=>x.is_active!==false)?.code||''}
 if(activeCode==='ALL'&&!isOwner)activeCode=branches.find(x=>x.is_active!==false)?.code||'';
 if(activeCode!=='ALL'&&!branches.some(x=>x.code===activeCode&&x.is_active!==false))activeCode=branches.find(x=>x.is_active!==false)?.code||'';
}
function normalizeApi(){
 let value=DEFAULT_API;
 try{value=localStorage.getItem(API_KEY)||DEFAULT_API}catch{}
 if(window.HesabatakCloudApiBase?.normalize){try{return window.HesabatakCloudApiBase.normalize(value)}catch{}}
 try{const url=new URL(value);if(url.protocol==='https:')return url.origin.replace(/\/$/,'')}catch{}
 return DEFAULT_API;
}
async function refresh(){
 if(refreshPromise)return refreshPromise;
 refreshPromise=Promise.resolve().then(async()=>{
  storageTenant();loadCache();mountSelector();
  const token=sessionStorage.getItem(TOKEN_KEY)||'';
  if(!token){
   const status=document.getElementById('afsBranchStatus');
   if(status)status.textContent='وضع محلي؛ الفرع النشط محفوظ على هذا الجهاز.';
   paintSelector();
   refreshPromise=null;
   return {ok:false,reason:'offline'};
  }
  try{
   const response=await fetch(normalizeApi()+'/api/branches',{method:'GET',credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+token}});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw Object.assign(new Error(data.error||'تعذر تحميل الفروع.'),{status:response.status});
   if(!Array.isArray(data.branches)||!data.branches.length)throw new Error('لم يتم تعيين أي فرع نشط لهذا الحساب.');
   isOwner=data.isOwner===true;
   branches=data.branches.map(x=>({...x,is_main:x.is_main===true||Number(x.is_main)===1,is_active:x.is_active!==false&&Number(x.is_active)!==0}));
   try{localStorage.setItem(cacheKey(),JSON.stringify(branches));localStorage.setItem(ownerKey(),isOwner?'1':'0')}catch{}
   try{activeCode=localStorage.getItem(activeKey())||branches.find(x=>x.is_active)?.code||''}catch{activeCode=branches.find(x=>x.is_active)?.code||''}
   if(activeCode==='ALL'&&!isOwner)activeCode=branches.find(x=>x.is_active)?.code||'';
   if(activeCode!=='ALL'&&!branches.some(x=>x.code===activeCode&&x.is_active))activeCode=branches.find(x=>x.is_active)?.code||'';
   paintSelector();emitChange();
   const status=document.getElementById('afsBranchStatus');
   if(status)status.textContent='تم تحميل '+branches.filter(x=>x.is_active).length+' فرع. الحركات الجديدة تُربط بالفرع المختار.';
   return {ok:true,branches:clone(branches),activeCode};
  }catch(error){
   paintSelector();
   const status=document.getElementById('afsBranchStatus');
   if(status)status.textContent=error.status===404?'إدارة الفروع غير مفعّلة على الخادم بعد؛ استخدم الفروع المحفوظة على هذا الجهاز.':'تعذر تحديث الفروع؛ تم استخدام آخر قائمة محفوظة.';
   return {ok:false,reason:'unavailable',error};
  }finally{refreshPromise=null;}
 });
 return refreshPromise;
}
function recordKey(item,index){
 if(!item||typeof item!=='object')return 'index:'+index;
 for(const field of ['id','entryId','ref','code'])if(item[field]!==undefined&&item[field]!==null&&String(item[field])!=='')return field+':'+String(item[field]);
 return 'index:'+index;
}
function bindDatabase(db){baseline=clone(db||{});}
function prepareSave(db){
 if(!db||typeof db!=='object')return;
 if(!baseline)baseline=clone(db);
 if(userId!=='offline'&&!activeBranch()&&activeCode!=='ALL')throw new Error('لا يمكن الحفظ قبل تحميل فرع مصرح به لهذا الحساب. تواصل مع مالك الشركة لتعيين فرع.');
 if(activeCode==='ALL'){
  const branchCollectionsChanged=COLLECTIONS.some(name=>JSON.stringify(Array.isArray(db[name])?db[name]:[])!==JSON.stringify(Array.isArray(baseline?.[name])?baseline[name]:[]));
  const stockShape=rows=>(Array.isArray(rows)?rows:[]).map(row=>({key:String(row?.sku??row?.id??''),qty:row?.qty,warehouseQty:row?.warehouseQty}));
  const stockChanged=JSON.stringify(stockShape(db.products))!==JSON.stringify(stockShape(baseline?.products));
  if(branchCollectionsChanged||stockChanged)throw new Error('عرض كل الفروع مخصص للقراءة فقط. اختر فرعًا محددًا قبل إضافة أو تعديل حركة أو رصيد مخزون.');
  return;
 }
 for(const name of COLLECTIONS){
  if(!Array.isArray(db[name]))continue;
  const oldRows=Array.isArray(baseline?.[name])?baseline[name]:[];
  const oldByKey=new Map(oldRows.map((row,index)=>[recordKey(row,index),row]));
  db[name].forEach((row,index)=>{
   if(!row||typeof row!=='object'||Array.isArray(row))return;
   const old=oldByKey.get(recordKey(row,index))||oldRows[index];
   if(old){row.branchCode=typeof old.branchCode==='string'&&old.branchCode?old.branchCode:(row.branchCode||'MAIN');}
   else if(typeof row.branchCode!=='string'||!row.branchCode)row.branchCode=activeCode||'MAIN';
  });
 }
}
function recordSaved(db){baseline=clone(db||{});}
function rollbackDatabase(db){baseline=clone(db||{});}
function isCurrent(record){
 if(activeCode==='ALL'&&isOwner)return true;
 const code=record&&typeof record.branchCode==='string'&&record.branchCode?record.branchCode:'MAIN';
 return code===activeCode;
}
function filter(records){return Array.isArray(records)?records.filter(isCurrent):[];}
function codeForWarehouse(db,warehouseId){
 const warehouse=Array.isArray(db?.warehouses)?db.warehouses.find(x=>x.id===warehouseId):null;
 return warehouse?.branchCode||'MAIN';
}
function isWarehouseCurrent(db,warehouse){return isCurrent(warehouse);}
function visibleWarehouseList(db){return (Array.isArray(db?.warehouses)?db.warehouses:[]).filter(x=>x.active!==false&&isWarehouseCurrent(db,x));}
function branchQty(product,db){
 const warehouses=visibleWarehouseList(db);
 if(!warehouses.length)return 0;
 const source=product?.warehouseQty||{};
 return warehouses.reduce((sum,warehouse)=>sum+Number(source[warehouse.id]||0),0);
}
function summarizeBranches(db,from='',to=''){
 const accounts=new Map((Array.isArray(db?.accounts)?db.accounts:[]).map(account=>[String(account.code),account]));
 const activeBranches=branches.filter(branch=>branch.is_active!==false);
 const summaries=activeBranches.map(branch=>({
  id:branch.id,code:branch.code,name:branch.name,entries:0,
  revenueMinor:0,expenseMinor:0,profitMinor:0,
  assetsMinor:0,liabilitiesMinor:0,equityMinor:0,
  accumulatedProfitMinor:0,balanceDifferenceMinor:0
 }));
 const byCode=new Map(summaries.map(row=>[row.code,row]));
 for(const entry of Array.isArray(db?.entries)?db.entries:[]){
  if(entry?.status!=='posted'||(to&&String(entry.date||'')>to))continue;
  const code=typeof entry.branchCode==='string'&&entry.branchCode?entry.branchCode:'MAIN';
  const summary=byCode.get(code);if(!summary)continue;
  const inPeriod=(!from||String(entry.date||'')>=from)&&(!to||String(entry.date||'')<=to);
  if(inPeriod)summary.entries++;
  for(const line of Array.isArray(entry.lines)?entry.lines:[]){
   const account=accounts.get(String(line.accountCode));if(!account)continue;
   const debit=Number(line.debitMinor)||0,credit=Number(line.creditMinor)||0;
   const normal=['asset','expense'].includes(account.type)?1:-1;
   const balance=(debit-credit)*normal;
   if(account.type==='asset')summary.assetsMinor+=balance;
   else if(account.type==='liability')summary.liabilitiesMinor+=balance;
   else if(account.type==='equity')summary.equityMinor+=balance;
   else if(account.type==='revenue'){
    summary.accumulatedProfitMinor+=balance;
    if(inPeriod)summary.revenueMinor+=balance;
   }else if(account.type==='expense'){
    summary.accumulatedProfitMinor-=balance;
    if(inPeriod)summary.expenseMinor+=balance;
   }
  }
 }
 for(const summary of summaries){
  summary.profitMinor=summary.revenueMinor-summary.expenseMinor;
  summary.balanceDifferenceMinor=summary.assetsMinor-(summary.liabilitiesMinor+summary.equityMinor+summary.accumulatedProfitMinor);
 }
 const fields=['entries','revenueMinor','expenseMinor','profitMinor','assetsMinor','liabilitiesMinor','equityMinor','accumulatedProfitMinor','balanceDifferenceMinor'];
 const totals=summaries.reduce((total,row)=>{
  for(const field of fields)total[field]+=row[field];
  return total;
 },Object.fromEntries(fields.map(field=>[field,0])));
 return {branches:summaries,totals};
}

function style(){
 if(document.getElementById('afs-branch-style'))return;
 const node=document.createElement('style');node.id='afs-branch-style';node.textContent='#afsBranchSwitcher{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin:4px 8px;padding:5px 9px;border:1px solid rgba(255,255,255,.24);border-radius:9px;color:inherit;font-size:13px}#afsBranchSwitcher label{color:inherit;font-weight:600}#afsBranchSwitcher select{width:auto;min-width:145px;max-width:230px;padding:6px 9px;border-radius:7px;font:inherit}#afsBranchStatus{font-size:11px;opacity:.85;max-width:310px}';
 document.head.appendChild(node);
}
function init(){
 style();storageTenant();loadCache();mountSelector();paintSelector();
 refresh();
}
window.HesabatakBranchContext={
 refresh,getActiveCode:()=>activeCode==='ALL'?'ALL':(activeBranch()?.code||''),getActive:activeBranch,setActive,isOwner:()=>isOwner,getBranches:()=>clone(branches),summarizeBranches,
 bindDatabase,prepareSave,recordSaved,rollbackDatabase,
 isCurrent,filter,codeForWarehouse,isWarehouseCurrent,visibleWarehouseList,branchQty
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
