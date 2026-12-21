(()=>{'use strict';
const TOKEN_KEY='hesabatak_cloud_token_v1';
const API_KEY='hesabatak_cloud_api_v1';
const LOCAL_TENANT_KEY='hesabatak_local_data_tenant_v1';
const DEFAULT_API='https://hesabatak-smart-db.safety15mayhospital.workers.dev';
const MODULES=Object.freeze(['accounting','parties','sales','purchases','inventory','treasury','production','pos','reports']);
const INITIALIZABLE_MODULES=Object.freeze(['accounting','parties','sales','purchases','inventory','treasury','production','pos']);
const encoder=new TextEncoder();
function pageLocation(){return globalThis.location||{protocol:'https:',hostname:'',port:''}}
function isPrivateIPv4(host){
 const parts=String(host||'').split('.');
 if(parts.length!==4||parts.some(part=>!/^[0-9]{1,3}$/.test(part)||Number(part)>255))return false;
 const [a,b]=parts.map(Number);
 return a===10||(a===192&&b===168)||(a===172&&b>=16&&b<=31);
}
function localServerApi(){
 const page=pageLocation(),host=page.hostname;
 if(page.protocol!=='http:'||page.port!=='8080'||!(['localhost','127.0.0.1','[::1]'].includes(host)||isPrivateIPv4(host)))return '';
 return page.protocol+'//'+host+':8787';
}
function assertModule(module){if(typeof module!=='string'||!MODULES.includes(module))throw new TypeError('وحدة غير معتمدة.');return module}
function assertPayload(payload){if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new TypeError('بيانات الوحدة يجب أن تكون كائنًا.');return payload}
function apiBase(){
 const configured=String(localServerApi()||localStorage.getItem(API_KEY)||DEFAULT_API).trim();
 let parsed;try{parsed=new URL(configured)}catch{throw new TypeError('رابط خدمة السحابة غير صالح.')}
 const page=pageLocation(),localHost=['localhost','127.0.0.1','[::1]'].includes(parsed.hostname);
 const sameLanServer=parsed.protocol==='http:'&&page.protocol==='http:'&&parsed.hostname===page.hostname&&isPrivateIPv4(parsed.hostname)&&parsed.port==='8787'&&page.port==='8080';
 if(parsed.protocol!=='https:'&&!(parsed.protocol==='http:'&&(localHost||sameLanServer)))throw new Error('اتصال السيرفر المحلي مسموح فقط من رابط البرنامج على نفس الجهاز أو الشبكة الداخلية.');
 if(parsed.username||parsed.password||parsed.search||parsed.hash)throw new Error('رابط خدمة السحابة لا يجب أن يحتوي بيانات دخول أو معاملات URL.');
 return parsed.origin+parsed.pathname.replace(/\/+$/,'');
}
function sessionToken(){const value=sessionStorage.getItem(TOKEN_KEY);if(!value)throw new Error('سجّل الدخول إلى حساب الشركة أولًا.');return value}

function tenantStatus(){
 const token=sessionToken();
 let sessionTenant=null;
 try{
  const parts=token.split('.');
  if(parts.length===3){
   let encoded=parts[1].replace(/-/g,'+').replace(/_/g,'/');
   encoded+='='.repeat((4-encoded.length%4)%4);
   const bytes=Uint8Array.from(atob(encoded),character=>character.charCodeAt(0));
   const claims=JSON.parse(new TextDecoder().decode(bytes));
   if(typeof claims.tenant==='string'&&claims.tenant)sessionTenant=claims.tenant;
  }
 }catch{}
 const localTenant=localStorage.getItem(LOCAL_TENANT_KEY)||null;
 return {sessionTenant,localTenant,mismatch:Boolean(sessionTenant&&localTenant&&sessionTenant!==localTenant),unbound:Boolean(sessionTenant&&!localTenant)};
}
function assertTenantBinding(options={}){
 const status=tenantStatus();
 if(status.mismatch&&!options.allowMismatch)throw new Error('البيانات المحلية مرتبطة بشركة أخرى. أوقفنا المزامنة حتى لا تنتقل بياناتها إلى الشركة الحالية. حمّل بيانات الشركة الحالية أو نفّذ استيرادًا صريحًا بعد المراجعة.');
 if(status.unbound&&!options.allowUnbound)throw new Error('لم يتم ربط البيانات المحلية بهذه الشركة بعد. راجع بيانات السحابة ثم استخدم تهيئة/استيرادًا صريحًا قبل رفع أي بيانات.');
 return status;
}
function markLocalTenant(){
 const status=tenantStatus();
 if(status.sessionTenant){
  localStorage.setItem(LOCAL_TENANT_KEY,status.sessionTenant);
  localStorage.setItem('hesabatak_local_data_source_v1','modules');
 }
 return status.sessionTenant;
}
async function request(path,method='GET',body){
 const headers={Authorization:'Bearer '+sessionToken()};
 const options={method,headers,credentials:'omit',cache:'no-store'};
 if(body!==undefined){headers['Content-Type']='application/json';options.body=JSON.stringify(body)}
 let response;
 try{response=await fetch(apiBase()+path,options)}catch(error){throw new Error('تعذر الاتصال بخدمة حساباتك سمارت: '+(error?.message||'خطأ شبكة'))}
 let data={};try{data=await response.json()}catch{throw new Error('استجابة غير مفهومة من خدمة حساباتك سمارت.')}
 if(!response.ok){const error=new Error(data.error||'فشل طلب الوحدة.');error.status=response.status;error.conflict=response.status===409||data.conflict===true;throw error}
 return data
}
async function listVersions(module){
 assertModule(module);
 const result=await request('/api/modules/'+module+'/versions');
 if(result.module!==module||!Array.isArray(result.versions))throw new Error('استجابة سجل إصدارات الوحدة غير صالحة.');
 for(const item of result.versions)if(!Number.isSafeInteger(item.revision)||item.revision<1||typeof item.updatedAt!=='string'||typeof item.archivedAt!=='string')throw new Error('أحد إصدارات الوحدة غير صالح.');
 return result;
}
async function restore(module,expectedRevision,targetRevision){
 assertModule(module);
 if(!INITIALIZABLE_MODULES.includes(module))throw new TypeError('لا يمكن استعادة وحدة التقارير لأنها للقراءة فقط.');
 assertTenantBinding();
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(targetRevision)||targetRevision<1||targetRevision===expectedRevision)throw new TypeError('إصدارات استعادة الوحدة غير صالحة.');
 const result=await request('/api/modules/'+module+'/restore','POST',{expectedRevision,targetRevision});
 markLocalTenant();
 return result;
}
async function backfillLegacy(){
 const result=await request('/api/modules/backfill','POST',{});
 if(result?.ok!==true||result.legacySnapshotPreserved!==true||!result.modules||typeof result.modules!=='object')throw new Error('استجابة الترحيل غير مكتملة؛ راجع حالة الوحدات قبل أي إجراء آخر.');
 return result;
}
async function readLegacyCompany(){
 const result=await request('/api/data');
 if(!Number.isSafeInteger(result.revision)||result.revision<0||!result.payload||typeof result.payload!=='object'||Array.isArray(result.payload))throw new Error('استجابة حزمة الشركة القديمة غير صالحة.');
 for(const key of ['simple','ledger']){
  const value=result.payload[key];
  if(value!==undefined&&value!==null&&(typeof value!=='object'||Array.isArray(value)))throw new Error('بنية '+key+' في حزمة الشركة غير صالحة.');
 }
 return result;
}
async function read(module){assertModule(module);const result=await request('/api/modules/'+module+'/data');if(result.module!==module||!Number.isSafeInteger(result.revision)||result.revision<0)throw new Error('استجابة الوحدة غير صالحة.');assertPayload(result.payload);return result}
async function write(module,expectedRevision,payload){
 assertModule(module);assertPayload(payload);const binding=assertTenantBinding();
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw new TypeError('رقم إصدار الوحدة غير صالح.');
 if(encoder.encode(JSON.stringify(payload)).length>1500000)throw new RangeError('حجم بيانات الوحدة أكبر من الحد المسموح.');
 const result=await request('/api/modules/'+module+'/data','PUT',{expectedRevision,payload});
 if(binding.sessionTenant)markLocalTenant();
 return result;
}
async function transaction(updates){
 if(!Array.isArray(updates)||updates.length<1||updates.length>8)throw new TypeError('يجب تحديد وحدة إلى ثماني وحدات.');const seen=new Set();
 const normalized=updates.map(item=>{const module=assertModule(item?.module);if(seen.has(module))throw new TypeError('لا تكرر الوحدة داخل المعاملة.');seen.add(module);if(!Number.isSafeInteger(item.expectedRevision)||item.expectedRevision<0)throw new TypeError('رقم إصدار إحدى الوحدات غير صالح.');const payload=assertPayload(item.payload);if(encoder.encode(JSON.stringify(payload)).length>1500000)throw new RangeError('حجم بيانات إحدى الوحدات أكبر من الحد المسموح.');return {module,expectedRevision:item.expectedRevision,payload}});
 if(encoder.encode(JSON.stringify({updates:normalized})).length>4500000)throw new RangeError('حجم المعاملة أكبر من الحد المسموح.');
 const binding=assertTenantBinding();
 const result=await request('/api/modules/transaction','POST',{updates:normalized});
 if(binding.sessionTenant)markLocalTenant();
 return result;
}
function canonical(value){
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==='object'){
  const result={};for(const key of Object.keys(value).sort())result[key]=canonical(value[key]);return result;
 }
 return value;
}
function partyKey(party){
 if(!party||typeof party!=='object'||Array.isArray(party)||typeof party.name!=='string'||!party.name.trim())throw new TypeError('يوجد سجل عميل أو مورد بلا اسم صالح.');
 return party.name.normalize('NFKC').trim().toLowerCase();
}
function mergeAppendOnlyParties(localParties,remoteParties){
 if(!Array.isArray(localParties)||!Array.isArray(remoteParties))throw new TypeError('بيانات العملاء والموردين يجب أن تكون قوائم.');
 const localByKey=new Map(),remoteByKey=new Map();
 const add=(map,party)=>{const key=partyKey(party),serialized=JSON.stringify(canonical(party)),old=map.get(key);if(old&&old.serialized!==serialized)throw new Error('يوجد تعارض في سجل الطرف «'+party.name+'». لم يتم تغيير أي نسخة.');if(!old)map.set(key,{party:JSON.parse(JSON.stringify(party)),serialized})};
 for(const party of localParties)add(localByKey,party);
 for(const party of remoteParties)add(remoteByKey,party);
 for(const [key,local] of localByKey){
  const remote=remoteByKey.get(key);
  if(remote&&remote.serialized!==local.serialized)throw new Error('يوجد تعارض في سجل الطرف «'+local.party.name+'». لم يتم استبدال أي بيانات.');
 }
 const merged=[],seen=new Set();
 for(const [key,item] of localByKey){merged.push(item.party);seen.add(key)}
 for(const [key,item] of remoteByKey)if(!seen.has(key)){merged.push(item.party);seen.add(key)}
 const localAdded=[...remoteByKey.keys()].filter(key=>!localByKey.has(key)).length;
 const cloudAdded=[...localByKey.keys()].filter(key=>!remoteByKey.has(key)).length;
 return {parties:merged,localAdded,cloudAdded};
}
async function initialize(updates,options={}){
 if(!Array.isArray(updates)||updates.length!==INITIALIZABLE_MODULES.length)throw new TypeError('يجب إرسال الوحدات الثماني القابلة للكتابة كاملة.');
 const seen=new Set(),normalized=updates.map(item=>{
  const module=assertModule(item?.module);
  if(!INITIALIZABLE_MODULES.includes(module)||seen.has(module))throw new TypeError('وحدة التهيئة غير معتمدة أو مكررة.');
  seen.add(module);
  if(!Number.isSafeInteger(item.expectedRevision)||item.expectedRevision<0)throw new TypeError('إصدار إحدى وحدات التهيئة غير صالح.');
  const payload=assertPayload(item.payload);
  if(encoder.encode(JSON.stringify(payload)).length>1_500_000)throw new RangeError('حجم بيانات إحدى الوحدات أكبر من الحد المسموح.');
  return {module,expectedRevision:item.expectedRevision,payload};
 });
 if(INITIALIZABLE_MODULES.some(module=>!seen.has(module)))throw new TypeError('قائمة التهيئة لا تشمل كل وحدات الشركة القابلة للكتابة.');
 if(encoder.encode(JSON.stringify({updates:normalized})).length>4_500_000)throw new RangeError('حجم التهيئة أكبر من الحد المسموح.');
 const binding=tenantStatus();
 if((binding.mismatch||binding.unbound)&&options.allowCrossTenantImport!==true)throw new Error('يلزم تأكيد استيراد منفصل لأن البيانات المحلية غير مرتبطة بالشركة الحالية أو مرتبطة بشركة أخرى.');
 const result=await request('/api/modules/initialize','POST',{updates:normalized});
 if(binding.sessionTenant)markLocalTenant();
 return result;
}
async function syncParties(localParties){
 assertTenantBinding();
 const remote=await read('parties'),remoteParties=remote.payload.parties===undefined?[]:remote.payload.parties;
 const merged=mergeAppendOnlyParties(localParties,remoteParties);
 let revision=remote.revision,uploaded=0;
 if(merged.cloudAdded>0){
  const result=await write('parties',remote.revision,{...remote.payload,parties:merged.parties});
  revision=result.revision;uploaded=merged.cloudAdded;
 }
 return {parties:merged.parties,revision,uploaded,downloaded:merged.localAdded};
}
globalThis.HesabatakModuleCloud=Object.freeze({modules:MODULES,read,readLegacyCompany,backfillLegacy,write,transaction,initialize,listVersions,restore,mergeAppendOnlyParties,syncParties,tenantStatus,markLocalTenant});
})();