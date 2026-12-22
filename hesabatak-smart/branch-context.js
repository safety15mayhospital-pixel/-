(function(){
'use strict';
const TOKEN_KEY='hesabatak_cloud_token_v1';
const API_KEY='hesabatak_cloud_api_v1';
const CACHE_PREFIX='afs_branch_cache_v1:';
const ACTIVE_PREFIX='afs_active_branch_v1:';
const DEFAULT_API='https://hesabatak-smart-db.safety15mayhospital.workers.dev';
function pageLocation(){return globalThis.location||{protocol:'https:',hostname:'',port:''}}
function isPrivateIPv4(host){const parts=String(host||'').split('.');if(parts.length!==4||parts.some(part=>!/^[0-9]{1,3}$/.test(part)||Number(part)>255))return false;const [a,b]=parts.map(Number);return a===10||(a===192&&b===168)||(a===172&&b>=16&&b<=31)}
function localServerApi(){const page=pageLocation(),host=page.hostname;if(page.protocol!=='http:'||page.port!=='8080'||!(['localhost','127.0.0.1','[::1]'].includes(host)||isPrivateIPv4(host)))return '';return page.protocol+'//'+host+':8787'}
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
function nextScopedRecordId(prefix,rows,width=6){
 if(activeCode==='ALL')throw new Error('اختر فرعًا محددًا لإنشاء رقم مستند.');
 const branch=activeBranch(),rawCode=String(branch?.code||activeCode||'MAIN');
 const safeCode=rawCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g,'_')||'MAIN';
 const safePrefix=String(prefix||'').trim().toUpperCase().replace(/[^A-Z0-9_-]/g,'_');
 if(!safePrefix)throw new Error('بادئة رقم المستند غير صالحة.');
 const digits=Number.isInteger(width)?Math.min(10,Math.max(1,width)):6;
 const marker=safePrefix+'-'+safeCode+'-';
 const list=Array.isArray(rows)?rows:[];
 let sequence=1;
 for(const row of list){
  const value=String(row?.id??'');
  if(!value.startsWith(marker))continue;
  const suffix=value.slice(marker.length);
  if(!/^\d+$/.test(suffix))continue;
  const used=Number(suffix);
  if(Number.isSafeInteger(used))sequence=Math.max(sequence,used+1);
 }
 let candidate='';
 do{
  if(!Number.isSafeInteger(sequence)||sequence<=0)throw new Error('تسلسل أرقام المستندات تجاوز الحد الآمن.');
  candidate=marker+String(sequence).padStart(digits,'0');
  sequence++;
 }while(list.some(row=>String(row?.id??'')===candidate));
 return candidate;
}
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
 let value=localServerApi()||DEFAULT_API;
 try{if(!localServerApi())value=localStorage.getItem(API_KEY)||DEFAULT_API}catch{}
 if(window.HesabatakCloudApiBase?.normalize){try{return window.HesabatakCloudApiBase.normalize(value)}catch{}}
 try{
  const page=pageLocation(),url=new URL(value),sameLanServer=url.protocol==='http:'&&page.protocol==='http:'&&url.hostname===page.hostname&&isPrivateIPv4(url.hostname)&&url.port==='8787'&&page.port==='8080';
  if(url.protocol==='https:'||(['localhost','127.0.0.1','[::1]'].includes(url.hostname))||sameLanServer)return url.origin.replace(/\/$/,'');
 }catch{}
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
   emitChange();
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
   emitChange();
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
function safeMinor(value,fallback=0){
 const number=Number(value);
 return Number.isSafeInteger(number)&&number>=0?number:fallback;
}
function warehousesFor(db){return Array.isArray(db?.warehouses)?db.warehouses:[];}
function warehouseBranch(warehouse){return typeof warehouse?.branchCode==="string"&&warehouse.branchCode.trim()?warehouse.branchCode.trim():"MAIN";}
function totalWarehouseQty(product){
 const map=product?.warehouseQty&&typeof product.warehouseQty==="object"?product.warehouseQty:{};
 return Object.values(map).reduce((sum,value)=>sum+(Number.isFinite(Number(value))?Number(value):0),0);
}
function branchQtyForCode(product,db,code){
 const source=product?.warehouseQty||{};
 return warehousesFor(db).reduce((sum,warehouse)=>warehouseBranch(warehouse)===String(code)?sum+Number(source[warehouse.id]||0):sum,0);
}
function branchCostValue(product,code){
 const costs=product?.branchCostMinor&&typeof product.branchCostMinor==="object"?product.branchCostMinor:{};
 return safeMinor(costs[String(code)],safeMinor(product?.costMinor,0));
}
function branchInventoryValue(product,code){
 const values=product?.branchInventoryValueMinor&&typeof product.branchInventoryValueMinor==="object"?product.branchInventoryValueMinor:{};
 return safeMinor(values[String(code)],0);
}
function recalculateCompanyCost(product,db){
 if(!product||typeof product!=="object")return 0;
 const warehouses=warehousesFor(db);
 const costs=product.branchCostMinor&&typeof product.branchCostMinor==="object"?product.branchCostMinor:{};
 const values=product.branchInventoryValueMinor&&typeof product.branchInventoryValueMinor==="object"?product.branchInventoryValueMinor:{};
 const qtyByBranch=new Map();
 for(const warehouse of warehouses){
  const code=warehouseBranch(warehouse);
  const qty=Number(product.warehouseQty?.[warehouse.id]||0);
  if(Number.isFinite(qty)&&qty>0)qtyByBranch.set(code,(qtyByBranch.get(code)||0)+qty);
 }
 let quantity=0,totalValue=0;
 for(const [code,qty] of qtyByBranch){
  const branchValue=branchInventoryValue({...product,branchInventoryValueMinor:values},code);
  quantity+=qty;
  totalValue+=branchValue;
  const average=Math.round(branchValue/qty);
  if(Number.isSafeInteger(average)&&average>=0)costs[code]=average;
 }
 for(const code of Object.keys(values)){
  if(!qtyByBranch.has(code))values[code]=0;
 }
 if(quantity>0){
  const average=Math.round(totalValue/quantity);
  if(Number.isSafeInteger(average)&&average>=0)product.costMinor=average;
 }
 product.branchCostMinor=costs;
 product.branchInventoryValueMinor=values;
 product.qty=totalWarehouseQty(product);
 return safeMinor(product.costMinor,0);
}
function prepareInventoryCosts(db){
 if(!db||typeof db!=="object"||!Array.isArray(db.products))return;
 for(const warehouse of warehousesFor(db))if(!warehouse.branchCode)warehouse.branchCode="MAIN";
 const codes=new Set(warehousesFor(db).map(warehouseBranch));
 if(!codes.size)codes.add("MAIN");
 for(const product of db.products){
  if(!product||typeof product!=="object")continue;
  const fallback=safeMinor(product.costMinor,0);
  if(!product.branchCostMinor||typeof product.branchCostMinor!=="object"||Array.isArray(product.branchCostMinor))product.branchCostMinor={};
  if(!product.branchInventoryValueMinor||typeof product.branchInventoryValueMinor!=="object"||Array.isArray(product.branchInventoryValueMinor))product.branchInventoryValueMinor={};
  for(const code of codes){
   if(!Number.isSafeInteger(product.branchCostMinor[code])||product.branchCostMinor[code]<0)product.branchCostMinor[code]=fallback;
   if(!Number.isSafeInteger(product.branchInventoryValueMinor[code])||product.branchInventoryValueMinor[code]<0){
    const quantity=branchQtyForCode(product,db,code);
    const legacyValue=Math.round(quantity*branchCostValue(product,code));
    product.branchInventoryValueMinor[code]=Number.isSafeInteger(legacyValue)&&legacyValue>=0?legacyValue:0;
   }
  }
  for(const [code,value] of Object.entries(product.branchCostMinor)){
   if(!Number.isSafeInteger(value)||value<0)product.branchCostMinor[code]=fallback;
  }
  for(const [code,value] of Object.entries(product.branchInventoryValueMinor)){
   if(!Number.isSafeInteger(value)||value<0)product.branchInventoryValueMinor[code]=Math.round(branchQtyForCode(product,db,code)*branchCostValue(product,code));
  }
  recalculateCompanyCost(product,db);
 } 
}
function bindDatabase(db){prepareInventoryCosts(db);baseline=clone(db||{});}
function prepareSave(db){
 if(!db||typeof db!=='object')return;
 if(!baseline){prepareInventoryCosts(db);baseline=clone(db);}
 if(userId!=='offline'&&!activeBranch()&&activeCode!=='ALL')throw new Error('لا يمكن الحفظ قبل تحميل فرع مصرح به لهذا الحساب. تواصل مع مالك الشركة لتعيين فرع.');
 if(activeCode==='ALL'){
  const branchCollectionsChanged=COLLECTIONS.some(name=>JSON.stringify(Array.isArray(db[name])?db[name]:[])!==JSON.stringify(Array.isArray(baseline?.[name])?baseline[name]:[]));
  const stockShape=rows=>(Array.isArray(rows)?rows:[]).map(row=>({key:String(row?.sku??row?.id??''),qty:row?.qty,warehouseQty:row?.warehouseQty,branchCostMinor:row?.branchCostMinor,branchInventoryValueMinor:row?.branchInventoryValueMinor}));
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
 prepareInventoryCosts(db);
}
function recordSaved(db){prepareInventoryCosts(db);baseline=clone(db||{});}
function rollbackDatabase(db){prepareInventoryCosts(db);baseline=clone(db||{});}
function isCurrent(record){
 if(activeCode==='ALL'&&isOwner)return true;
 const code=record&&typeof record.branchCode==='string'&&record.branchCode?record.branchCode:'MAIN';
 return code===activeCode;
}
function filter(records){return Array.isArray(records)?records.filter(isCurrent):[];}
function codeForWarehouse(db,warehouseId){
 const warehouse=warehousesFor(db).find(x=>x.id===warehouseId);
 return warehouseBranch(warehouse);
}
function isWarehouseCurrent(db,warehouse){return isCurrent(warehouse);}
function visibleWarehouseList(db){return warehousesFor(db).filter(x=>x.active!==false&&isWarehouseCurrent(db,x));}
function branchQty(product,db){
 const warehouses=visibleWarehouseList(db);
 if(!warehouses.length)return 0;
 const source=product?.warehouseQty||{};
 return warehouses.reduce((sum,warehouse)=>sum+Number(source[warehouse.id]||0),0);
}
function getWarehouseCostMinor(product,db,warehouseId){
 return branchCostValue(product,codeForWarehouse(db,warehouseId));
}
function getInventoryValueMinor(product,db,code){
 return branchInventoryValue(product,String(code||activeCode||"MAIN"));
}
function getActiveInventoryValueMinor(product,db){
 if(activeCode==="ALL"){
  const values=product?.branchInventoryValueMinor&&typeof product.branchInventoryValueMinor==="object"?product.branchInventoryValueMinor:{};
  return Object.values(values).reduce((sum,value)=>sum+safeMinor(value,0),0);
 }
 return getInventoryValueMinor(product,db,activeCode||"MAIN");
}
function getWarehouseCostForQuantityMinor(product,db,warehouseId,qty){
 const quantity=Number(qty),code=codeForWarehouse(db,warehouseId),available=branchQtyForCode(product,db,code);
 if(!warehousesFor(db).some(row=>row.id===warehouseId)||!Number.isFinite(quantity)||quantity<=0||quantity>available+1e-8)
  throw new Error("الكمية المطلوبة لحساب تكلفة المخزون غير صالحة أو تتجاوز رصيد الفرع.");
 const value=branchInventoryValue(product,code);
 const result=Math.abs(quantity-available)<1e-8?value:Math.round(value*quantity/available);
 if(!Number.isSafeInteger(result)||result<0)throw new Error("تعذر حساب قيمة تكلفة المخزون بالقرش.");
 return result;
}
function estimateWarehouseCostForQuantityMinor(product,db,warehouseId,qty){
 const quantity=Number(qty),code=codeForWarehouse(db,warehouseId),available=branchQtyForCode(product,db,code);
 if(!warehousesFor(db).some(row=>row.id===warehouseId)||!Number.isFinite(quantity)||quantity<=0)
  throw new Error("كمية تقدير تكلفة الجرد غير صالحة.");
 const value=branchInventoryValue(product,code);
 const average=available>0?value/available:branchCostValue(product,code);
 const result=Math.round(quantity*average);
 if(!Number.isSafeInteger(result)||result<0)throw new Error("تعذر تقدير قيمة الجرد بالقرش.");
 return result;
}
function getActiveCostMinor(product,db){
 return activeCode==="ALL"?safeMinor(product?.costMinor,0):branchCostValue(product,activeCode||"MAIN");
}
function setBranchCostMinor(product,db,code,costMinor){
 if(!product||typeof product!=="object"||activeCode==="ALL")throw new Error("اختر فرعًا محددًا لتعديل تكلفة الصنف.");
 const value=Number(costMinor),branch=String(code||"MAIN"),quantity=branchQtyForCode(product,db,branch),inventoryValue=Math.round(quantity*value);
 if(!Number.isSafeInteger(value)||value<0||!Number.isSafeInteger(inventoryValue)||inventoryValue<0)throw new Error("تكلفة الفرع يجب أن تكون مبلغًا صحيحًا غير سالب.");
 product.branchCostMinor=product.branchCostMinor&&typeof product.branchCostMinor==="object"?product.branchCostMinor:{};
 product.branchInventoryValueMinor=product.branchInventoryValueMinor&&typeof product.branchInventoryValueMinor==="object"?product.branchInventoryValueMinor:{};
 product.branchCostMinor[branch]=value;
 product.branchInventoryValueMinor[branch]=inventoryValue;
 recalculateCompanyCost(product,db);
 return value;
}
function setWarehouseQty(product,db,warehouseId,nextQty){
 const warehouse=warehousesFor(db).find(row=>row.id===warehouseId),quantity=Number(nextQty);
 if(!warehouse||!Number.isFinite(quantity)||quantity<0)throw new Error("كمية المخزون الجديدة غير صالحة.");
 const code=warehouseBranch(warehouse),current=Number(product?.warehouseQty?.[warehouseId]||0),branchQty=branchQtyForCode(product,db,code),branchValue=branchInventoryValue(product,code);
 const delta=current-quantity;
 let nextValue=branchValue;
 if(delta>1e-9){
  const removed=Math.abs(delta-branchQty)<1e-8?branchValue:Math.round(branchValue*delta/branchQty);
  nextValue=branchValue-removed;
 }else if(delta< -1e-9){
  const addedQty=-delta,added=branchQty>0?Math.round(branchValue*addedQty/branchQty):Math.round(addedQty*branchCostValue(product,code));
  nextValue=branchValue+added;
 }
 if(!Number.isSafeInteger(nextValue)||nextValue<0)throw new Error("تعذر تحديث قيمة المخزون بالقرش.");
 product.warehouseQty=product.warehouseQty&&typeof product.warehouseQty==="object"?product.warehouseQty:{};
 product.branchInventoryValueMinor=product.branchInventoryValueMinor&&typeof product.branchInventoryValueMinor==="object"?product.branchInventoryValueMinor:{};
 product.warehouseQty[warehouseId]=quantity;
 product.branchInventoryValueMinor[code]=nextValue;
 product.qty=totalWarehouseQty(product);
 recalculateCompanyCost(product,db);
 return nextValue;
}
function receiveInventory(product,db,warehouseId,qty,valueMinor){
 const warehouse=warehousesFor(db).find(row=>row.id===warehouseId);
 const quantity=Number(qty),value=Number(valueMinor);
 if(!warehouse||!Number.isFinite(quantity)||quantity<=0||!Number.isSafeInteger(value)||value<0)throw new Error("تعذر تسجيل استلام مخزون أو تكلفة غير صالحة.");
 const code=warehouseBranch(warehouse),oldQty=branchQtyForCode(product,db,code),oldValue=branchInventoryValue(product,code),newQty=oldQty+quantity,newValue=oldValue+value;
 if(!Number.isFinite(newQty)||newQty<=0||!Number.isSafeInteger(newValue)||newValue<0)throw new Error("كمية أو قيمة المخزون بعد الاستلام غير صالحة.");
 product.branchCostMinor=product.branchCostMinor&&typeof product.branchCostMinor==="object"?product.branchCostMinor:{};
 product.branchInventoryValueMinor=product.branchInventoryValueMinor&&typeof product.branchInventoryValueMinor==="object"?product.branchInventoryValueMinor:{};
 product.warehouseQty=product.warehouseQty&&typeof product.warehouseQty==="object"?product.warehouseQty:{};
 product.branchInventoryValueMinor[code]=newValue;
 product.warehouseQty[warehouseId]=Number(product.warehouseQty[warehouseId]||0)+quantity;
 recalculateCompanyCost(product,db);
 return branchCostValue(product,code);
}
function addBranchCostValue(product,db,code,valueMinor){
 const quantity=branchQtyForCode(product,db,code),value=Number(valueMinor),oldValue=branchInventoryValue(product,code),newValue=oldValue+value;
 if(!(quantity>0)||!Number.isSafeInteger(value)||value<0||!Number.isSafeInteger(newValue))throw new Error("لا يمكن تحميل تكلفة إضافية على فرع دون رصيد موجب أو بقيمة غير صالحة.");
 product.branchInventoryValueMinor=product.branchInventoryValueMinor&&typeof product.branchInventoryValueMinor==="object"?product.branchInventoryValueMinor:{};
 product.branchInventoryValueMinor[String(code)]=newValue;
 recalculateCompanyCost(product,db);
 return branchCostValue(product,code);
}
function refreshCompanyCost(product,db){return recalculateCompanyCost(product,db);}
function transferInventory(product,db,fromWarehouseId,toWarehouseId,qty){
 const from=warehousesFor(db).find(row=>row.id===fromWarehouseId),to=warehousesFor(db).find(row=>row.id===toWarehouseId);
 const quantity=Number(qty);
 if(!from||!to||fromWarehouseId===toWarehouseId||!Number.isFinite(quantity)||quantity<=0)throw new Error("بيانات تحويل المخزون غير صالحة.");
 if(Number(product?.warehouseQty?.[fromWarehouseId]||0)+1e-9<quantity)throw new Error("الكمية أكبر من رصيد المخزن المصدر.");
 const sourceCode=warehouseBranch(from),targetCode=warehouseBranch(to);
 const valueMinor=getWarehouseCostForQuantityMinor(product,db,fromWarehouseId,quantity);
 const unitCostMinor=getWarehouseCostMinor(product,db,fromWarehouseId);
 if(sourceCode!==targetCode){
  setWarehouseQty(product,db,fromWarehouseId,Number(product.warehouseQty[fromWarehouseId]||0)-quantity);
  receiveInventory(product,db,toWarehouseId,quantity,valueMinor);
 }else{
  product.warehouseQty=product.warehouseQty&&typeof product.warehouseQty==="object"?product.warehouseQty:{};
  product.warehouseQty[fromWarehouseId]=Number(product.warehouseQty[fromWarehouseId]||0)-quantity;
  product.warehouseQty[toWarehouseId]=Number(product.warehouseQty[toWarehouseId]||0)+quantity;
  recalculateCompanyCost(product,db);
 }
 return {unitCostMinor,sourceBranchCode:sourceCode,targetBranchCode:targetCode,valueMinor};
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
 refresh,getActiveCode:()=>activeCode==='ALL'?'ALL':(activeBranch()?.code||''),getActive:activeBranch,setActive,isOwner:()=>isOwner,getBranches:()=>clone(branches),nextScopedRecordId,summarizeBranches,
 bindDatabase,prepareSave,recordSaved,rollbackDatabase,
 isCurrent,filter,codeForWarehouse,isWarehouseCurrent,visibleWarehouseList,branchQty,
 branchQtyForCode,branchCostMinor:branchCostValue,getWarehouseCostMinor,getWarehouseCostForQuantityMinor,estimateWarehouseCostForQuantityMinor,getInventoryValueMinor,getActiveInventoryValueMinor,getActiveCostMinor,setBranchCostMinor,setWarehouseQty,receiveInventory,addBranchCostValue,refreshCompanyCost,transferInventory,prepareInventoryCosts
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
