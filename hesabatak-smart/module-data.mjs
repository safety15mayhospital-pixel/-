// Pure adapter between the legacy shared ledger and module-oriented storage.
// It performs no browser-storage or network operations.
const MODULE_NAMES=["accounting","parties","sales","purchases","inventory","treasury","production","pos","reports"];
const FIELD_OWNER={
 accounts:"accounting",entries:"accounting",next:"accounting",fixedAssets:"accounting",fixedAssetDepreciations:"accounting",hrEmployees:"accounting",hrAttendance:"accounting",payrollRuns:"accounting",fixedAssetDisposals:"accounting",
 parties:"parties",crmLeads:"parties",crmTasks:"parties",serviceTickets:"parties",crmInteractions:"parties",
 quotations:"sales",salesOrders:"sales",
 purchaseRequisitions:"purchases",supplierQuotes:"purchases",purchaseOrders:"purchases",purchaseReceipts:"purchases",
 products:"inventory",warehouses:"inventory",transfers:"inventory",stockCounts:"inventory",
 vouchers:"treasury",treasuryAccounts:"treasury",treasuryTransfers:"treasury",
 recipes:"production",productionOrders:"production",factoryCosts:"production",
 posSessions:"pos"
};
const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
const owns=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const isObject=value=>!!value&&typeof value==="object"&&!Array.isArray(value);
function purchaseDocument(value){
 const type=String(value?.type??value?.kind??"").trim().toLowerCase();
 return type.includes("شراء")||type.includes("purchase")||type.includes("supplier invoice");
}
function identity(value){
 if(!isObject(value))return null;
 for(const key of ["entryId","id","ref","originalEntryId","originalRef"]){
  if(value[key]!==undefined&&value[key]!==null&&String(value[key])!=="")return key+":"+String(value[key]);
 }
 return null;
}
function splitOrderedRows(rows){
 const sales=[],purchases=[],order=[];
 rows.forEach(row=>{
  const module=purchaseDocument(row)?"purchases":"sales",target=module==="purchases"?purchases:sales;
  const index=target.length;
  target.push(clone(row));
  order.push({module,index,identity:identity(row),fingerprint:JSON.stringify(row)});
 });
 return {sales,purchases,order};
}
function mergeOrderedRows(order,sales,purchases){
 const sources={sales:Array.isArray(sales)?sales:[],purchases:Array.isArray(purchases)?purchases:[]};
 const used={sales:new Set(),purchases:new Set()},result=[];
 for(const marker of Array.isArray(order)?order:[]){
  const source=sources[marker.module];if(!source)continue;
  let index=-1;
  if(marker.identity!==null&&marker.identity!==undefined)index=source.findIndex((item,i)=>!used[marker.module].has(i)&&identity(item)===marker.identity);
  if(index<0&&marker.fingerprint!==undefined)index=source.findIndex((item,i)=>!used[marker.module].has(i)&&JSON.stringify(item)===marker.fingerprint);
  if(index<0&&Number.isInteger(marker.index)&&marker.index>=0&&!used[marker.module].has(marker.index)&&marker.index<source.length)index=marker.index;
  if(index>=0){used[marker.module].add(index);result.push(clone(source[index]));}
 }
 for(const module of ["sales","purchases"])sources[module].forEach((item,index)=>{if(!used[module].has(index))result.push(clone(item));});
 return result;
}
export function splitLegacyLedger(ledger){
 if(ledger===null||ledger===undefined)return null;
 if(!isObject(ledger))throw new TypeError("Legacy ledger must be an object or null.");
 const modules=Object.fromEntries(MODULE_NAMES.map(name=>[name,{}])),presentKeys=Object.keys(ledger),extras={};
 for(const [field,owner] of Object.entries(FIELD_OWNER))if(owns(ledger,field))modules[owner][field]=clone(ledger[field]);
 for(const field of ["documents","returns"]){
  if(!owns(ledger,field))continue;
  if(!Array.isArray(ledger[field]))throw new TypeError("Legacy "+field+" must be an array.");
  const part=splitOrderedRows(ledger[field]),moduleField=field;
  modules.sales[moduleField]=part.sales;modules.purchases[moduleField]=part.purchases;
  if(field==="documents")modules.accounting.__legacyDocumentOrder=part.order;
  else modules.accounting.__legacyReturnOrder=part.order;
 }
 for(const [key,value] of Object.entries(ledger))if(!owns(FIELD_OWNER,key)&&key!=="documents"&&key!=="returns")extras[key]=clone(value);
 modules.accounting.__legacyMeta={
  version:1,wasNullLedger:false,presentKeys,extras,
  documentOrder:modules.accounting.__legacyDocumentOrder||[],
  returnOrder:modules.accounting.__legacyReturnOrder||[]
 };
 delete modules.accounting.__legacyDocumentOrder;delete modules.accounting.__legacyReturnOrder;
 return modules;
}
export function mergeLegacyLedger(moduleData){
 if(moduleData===null||moduleData===undefined)return null;
 if(!isObject(moduleData))throw new TypeError("Module data must be an object or null.");
 const accounting=isObject(moduleData.accounting)?moduleData.accounting:{},meta=isObject(accounting.__legacyMeta)?accounting.__legacyMeta:null;
 if(meta?.wasNullLedger===true)return null;
 const present=new Set(Array.isArray(meta?.presentKeys)?meta.presentKeys:[]),result=isObject(meta?.extras)?clone(meta.extras):{};
 for(const [field,owner] of Object.entries(FIELD_OWNER)){
  const module=isObject(moduleData[owner])?moduleData[owner]:{};
  if(owns(module,field)&&(present.has(field)||module[field]!==undefined))result[field]=clone(module[field]);
 }
 const sales=isObject(moduleData.sales)?moduleData.sales:{},purchases=isObject(moduleData.purchases)?moduleData.purchases:{};
 for(const field of ["documents","returns"]){
  const hadKey=present.has(field),hasNew=(Array.isArray(sales[field])&&sales[field].length)||(Array.isArray(purchases[field])&&purchases[field].length);
  if(hadKey||hasNew)result[field]=mergeOrderedRows(field==="documents"?meta?.documentOrder:meta?.returnOrder,sales[field],purchases[field]);
 }
 return result;
}
export function splitLegacyCompanyPayload(payload){
 if(payload===null||payload===undefined)return null;
 if(!isObject(payload))throw new TypeError("Legacy company payload must be an object or null.");
 const known=new Set(["simple","ledger"]),extras={};
 for(const [key,value] of Object.entries(payload))if(!known.has(key))extras[key]=clone(value);
 return {simple:owns(payload,"simple")?clone(payload.simple):undefined,modules:owns(payload,"ledger")?splitLegacyLedger(payload.ledger):null,__legacyCompanyMeta:{presentKeys:Object.keys(payload),extras}};
}
export function mergeLegacyCompanyPayload(split){
 if(split===null||split===undefined)return null;
 if(!isObject(split))throw new TypeError("Split company payload must be an object or null.");
 const meta=isObject(split.__legacyCompanyMeta)?split.__legacyCompanyMeta:{},present=new Set(Array.isArray(meta.presentKeys)?meta.presentKeys:[]);
 const result=isObject(meta.extras)?clone(meta.extras):{};
 if(present.has("simple")||split.simple!==undefined)result.simple=clone(split.simple);
 if(present.has("ledger")||split.modules!==null)result.ledger=mergeLegacyLedger(split.modules);
 return result;
}
