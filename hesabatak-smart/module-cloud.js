(()=>{'use strict';
const TOKEN_KEY='hesabatak_cloud_token_v1';
const API_KEY='hesabatak_cloud_api_v1';
const DEFAULT_API='https://hesabatak-smart-db.safety15mayhospital.workers.dev';
const MODULES=Object.freeze(['accounting','parties','sales','purchases','inventory','treasury','production','pos','reports']);
const encoder=new TextEncoder();
function assertModule(module){if(typeof module!=='string'||!MODULES.includes(module))throw new TypeError('وحدة غير معتمدة.');return module}
function assertPayload(payload){if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new TypeError('بيانات الوحدة يجب أن تكون كائنًا.');return payload}
function apiBase(){
 const configured=String(localStorage.getItem(API_KEY)||DEFAULT_API).trim();
 let parsed;try{parsed=new URL(configured)}catch{throw new TypeError('رابط خدمة السحابة غير صالح.')}
 const localHost=['localhost','127.0.0.1','[::1]'].includes(parsed.hostname);
 if(parsed.protocol!=='https:'&&!(parsed.protocol==='http:'&&localHost))throw new Error('اتصال السحابة يتطلب HTTPS؛ يسمح بـ HTTP على localhost للتطوير فقط.');
 if(parsed.username||parsed.password||parsed.search||parsed.hash)throw new Error('رابط خدمة السحابة لا يجب أن يحتوي بيانات دخول أو معاملات URL.');
 return parsed.origin+parsed.pathname.replace(/\/+$/,'');
}
function sessionToken(){const value=sessionStorage.getItem(TOKEN_KEY);if(!value)throw new Error('سجّل الدخول إلى حساب الشركة أولًا.');return value}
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
async function read(module){assertModule(module);const result=await request('/api/modules/'+module+'/data');if(result.module!==module||!Number.isSafeInteger(result.revision)||result.revision<0)throw new Error('استجابة الوحدة غير صالحة.');assertPayload(result.payload);return result}
async function write(module,expectedRevision,payload){assertModule(module);assertPayload(payload);if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw new TypeError('رقم إصدار الوحدة غير صالح.');if(encoder.encode(JSON.stringify(payload)).length>1500000)throw new RangeError('حجم بيانات الوحدة أكبر من الحد المسموح.');return request('/api/modules/'+module+'/data','PUT',{expectedRevision,payload})}
async function transaction(updates){
 if(!Array.isArray(updates)||updates.length<1||updates.length>8)throw new TypeError('يجب تحديد وحدة إلى ثماني وحدات.');const seen=new Set();
 const normalized=updates.map(item=>{const module=assertModule(item?.module);if(seen.has(module))throw new TypeError('لا تكرر الوحدة داخل المعاملة.');seen.add(module);if(!Number.isSafeInteger(item.expectedRevision)||item.expectedRevision<0)throw new TypeError('رقم إصدار إحدى الوحدات غير صالح.');const payload=assertPayload(item.payload);if(encoder.encode(JSON.stringify(payload)).length>1500000)throw new RangeError('حجم بيانات إحدى الوحدات أكبر من الحد المسموح.');return {module,expectedRevision:item.expectedRevision,payload}});
 if(encoder.encode(JSON.stringify({updates:normalized})).length>4500000)throw new RangeError('حجم المعاملة أكبر من الحد المسموح.');return request('/api/modules/transaction','POST',{updates:normalized})
}
globalThis.HesabatakModuleCloud=Object.freeze({modules:MODULES,read,write,transaction});
})();