(()=>{'use strict';
const KEYS={simple:'hesabatak_smart_v1',ledger:'hesabatak_double_entry_v1'};
const BASE='hesabatak_cloud_baseline_v1',REV='hesabatak_cloud_revision_v1',API='hesabatak_cloud_api_v1',TENANT='hesabatak_cloud_tenant_v1',LOCAL_TENANT='hesabatak_local_data_tenant_v1',MODULE_SOURCE='hesabatak_local_data_source_v1';
const DEFAULT_API='https://hesabatak-smart-db.safety15mayhospital.workers.dev';
function pageLocation(){return globalThis.location||{protocol:'https:',hostname:'',port:''}}
function isPrivateIPv4(host){const parts=String(host||'').split('.');if(parts.length!==4||parts.some(part=>!/^[0-9]{1,3}$/.test(part)||Number(part)>255))return false;const [a,b]=parts.map(Number);return a===10||(a===192&&b===168)||(a===172&&b>=16&&b<=31)}
function localServerApi(){const page=pageLocation(),host=page.hostname;if(page.protocol!=='http:'||page.port!=='8080'||!(['localhost','127.0.0.1','[::1]'].includes(host)||isPrivateIPv4(host)))return '';return page.protocol+'//'+host+':8787'}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const read=k=>{try{return JSON.parse(localStorage.getItem(k)||'null')}catch{return null}};
const snapshot=()=>({simple:read(KEYS.simple),ledger:read(KEYS.ledger)});
const serial=o=>JSON.stringify(o);
const hasRows=v=>Array.isArray(v)&&v.length>0;
function localEmpty(s){const a=s.simple||{},b=s.ledger||{};const dataArrays=['entries','products','parties','documents','returns','vouchers','warehouses','productionOrders','recipes','posSessions'];if(hasRows(a.entries)||hasRows(a.parties))return false;for(const k of dataArrays)if(hasRows(b[k]))return false;if(Array.isArray(b.accounts)&&b.accounts.length>14)return false;return true}
function setSnapshot(s){const previous={simple:localStorage.getItem(KEYS.simple),ledger:localStorage.getItem(KEYS.ledger)},stamp=new Date().toISOString().replace(/[:.]/g,'-'),backupKey='hesabatak_cloud_backup_'+stamp;try{localStorage.setItem(backupKey,serial(snapshot()))}catch(e){throw Error('تعذر إنشاء نسخة أمان محلية قبل الاستبدال؛ لم تتغير البيانات.')};try{for(const [k,v] of Object.entries(KEYS)){if(s[v]===null||s[v]===undefined)localStorage.removeItem(k);else localStorage.setItem(k,serial(s[v]))}}catch(error){try{localStorage.removeItem(backupKey);for(const [k,v] of Object.entries(KEYS)){if(previous[k]===null)localStorage.removeItem(k);else localStorage.setItem(k,previous[k])}}catch(restoreError){throw Error('فشل تحميل السحابة وتعذر استرجاع إحدى النسخ المحلية تلقائيًا؛ لا تغلق المتصفح، واحتفظ بنسخة الأمان hesabatak_cloud_backup إن كانت موجودة.')};throw Error('فشل تحميل بيانات السحابة؛ تمت إعادة البيانات المحلية السابقة ولم يتم اعتماد الاستبدال.')}}
function base(){return read(BASE)}
const detectedLocalApi=localServerApi();if(detectedLocalApi){try{localStorage.setItem(API,detectedLocalApi)}catch{}}
let token=sessionStorage.getItem('hesabatak_cloud_token_v1')||'',revision=Number(sessionStorage.getItem(REV)||0),busy=false,conflict=false,accountChanged=false,api=localStorage.getItem(API)||DEFAULT_API,pollTimer=null;
function startPolling(){if(token&&!pollTimer)pollTimer=setInterval(()=>{if(!document.hidden)sync(true)},15000)}
function stopPolling(){if(pollTimer){clearInterval(pollTimer);pollTimer=null}}
const box=document.createElement('section');box.id='hesabatakCloudPanel';box.style.cssText='max-width:1100px;margin:14px auto;padding:0 15px;font-family:Tahoma,Arial';
box.innerHTML='<div style="background:#fff;border:1px solid #dce5ed;border-radius:13px;padding:15px"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center"><div><b style="font-size:17px">سمارت كلاود</b><div id="hscState" style="font-size:12px;color:#65788a;margin-top:5px">المزامنة السحابية غير متصلة</div></div><div style="display:flex;gap:7px;flex-wrap:wrap"><button id="hscShow" type="button">إعداد وربط</button><button id="hscSync" type="button" hidden>مزامنة الآن</button><button id="hscInitModules" type="button" hidden>ترحيل بيانات الشركة القديمة</button><button id="hscVersions" type="button" hidden>النسخ الاحتياطية</button><button id="hscOut" type="button" hidden>خروج</button></div></div><div id="hscBody" hidden style="margin-top:14px;border-top:1px solid #edf1f5;padding-top:13px"><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:9px"><label style="font-size:12px">رابط خدمة Worker<input id="hscApi" placeholder="https://your-worker.workers.dev" style="display:block;width:100%;padding:10px;margin-top:5px;border:1px solid #ccd7e2;border-radius:8px"></label><label style="font-size:12px">اسم الشركة<input id="hscCompany" placeholder="اسم شركتك" style="display:block;width:100%;padding:10px;margin-top:5px;border:1px solid #ccd7e2;border-radius:8px"></label><label style="font-size:12px">البريد الإلكتروني<input id="hscEmail" type="email" autocomplete="username" placeholder="name@example.com" style="display:block;width:100%;padding:10px;margin-top:5px;border:1px solid #ccd7e2;border-radius:8px"></label><label style="font-size:12px">كلمة المرور (10 أحرف على الأقل)<input id="hscPass" type="password" autocomplete="current-password" style="display:block;width:100%;padding:10px;margin-top:5px;border:1px solid #ccd7e2;border-radius:8px"></label></div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button id="hscRegister" type="button">إنشاء حساب شركة</button><button id="hscLogin" type="button">تسجيل الدخول</button></div><div id="hscConflict" hidden style="margin-top:12px;padding:12px;border-radius:9px;background:#fff4dc;color:#705316"><b>تعارض بيانات</b><p style="margin:7px 0;font-size:13px">توجد بيانات محلية وبيانات أحدث/مختلفة في السحابة. لم يتم استبدال أي بيانات تلقائيًا. اختر إجراءً بعد مراجعة الموقف.</p><button id="hscPull" type="button">تحميل بيانات السحابة (مع نسخة محلية احتياطية)</button> <button id="hscPush" type="button">رفع بيانات هذا الجهاز واستبدال نسخة السحابة</button></div><div id="hscVersionsBox" hidden style="margin-top:12px;padding:12px;border:1px solid #dce5ed;border-radius:9px"><b>نسخ الشركة السابقة</b><p style="font-size:12px;color:#65788a">اختر إصدارًا سابقًا لاستعادته. سيتم حفظ بيانات هذا الجهاز محليًا قبل التحميل، وسيتم الاحتفاظ بالإصدار الحالي على الخادم.</p><div id="hscVersionList" style="display:flex;gap:7px;flex-wrap:wrap"></div></div><div id="hscMsg" role="status" style="font-size:13px;margin-top:10px;color:#536779"></div><p style="font-size:11px;color:#778797;margin:10px 0 0">تُزامن بيانات الحسابات والمخزون والمبيعات بين الأجهزة التابعة للشركة. لا تُرفع بيانات تسجيل دخول الموظفين المحلية. استخدم رابط HTTPS، ولا تشارك كلمة مرور الشركة.</p></div></div>';
const style=document.createElement('style');style.textContent='#hesabatakCloudPanel button{border:0;border-radius:8px;padding:9px 12px;background:#e8eff5;color:#16324b;font-weight:bold;cursor:pointer}#hesabatakCloudPanel button:disabled{opacity:.5;cursor:wait}#hesabatakCloudPanel #hscRegister,#hesabatakCloudPanel #hscLogin,#hesabatakCloudPanel #hscSync,#hesabatakCloudPanel #hscInitModules{background:#1769aa;color:#fff}';document.head.appendChild(style);
const header=document.querySelector('header');if(header)header.insertAdjacentElement('afterend',box);else document.body.insertBefore(box,document.body.firstChild);
const $=id=>document.getElementById(id),msg=t=>$('hscMsg').textContent=t,state=t=>$('hscState').textContent=t;
$('hscApi').value=api;
$('hscShow').onclick=()=>{$('hscBody').hidden=!$('hscBody').hidden};
function apiBase(){if(!api)throw Error('أدخل رابط خدمة Worker أولًا.');let parsed;try{parsed=new URL(api)}catch{throw Error('رابط خدمة Worker غير صالح.')}const page=globalThis.location||{protocol:'https:',hostname:'',port:''},parts=String(parsed.hostname||'').split('.'),privateIPv4=parts.length===4&&!parts.some(part=>!/^[0-9]{1,3}$/.test(part)||Number(part)>255)&&((Number(parts[0])===10)||(Number(parts[0])===192&&Number(parts[1])===168)||(Number(parts[0])===172&&Number(parts[1])>=16&&Number(parts[1])<=31)),localHost=['localhost','127.0.0.1','[::1]'].includes(parsed.hostname),sameLanServer=parsed.protocol==='http:'&&page.protocol==='http:'&&parsed.hostname===page.hostname&&privateIPv4&&parsed.port==='8787'&&page.port==='8080';if(parsed.protocol!=='https:'&&!(parsed.protocol==='http:'&&(localHost||sameLanServer)))throw Error('اتصال السحابة يتطلب HTTPS أو رابط السيرفر المحلي على الشبكة الداخلية.');if(parsed.username||parsed.password||parsed.search||parsed.hash)throw Error('رابط خدمة السحابة لا يجب أن يحتوي بيانات دخول أو معاملات URL.');return parsed.origin+parsed.pathname.replace(/\/+$/,'')}
async function request(path,method='GET',body){const base=apiBase();const res=await fetch(base+path,{method,credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});const data=await res.json().catch(()=>({error:'استجابة غير مفهومة من الخادم.'}));if(!res.ok){const e=Error(data.error||'تعذر الاتصال بالخدمة.');e.status=res.status;e.conflict=!!data.conflict;throw e}return data}
function deviceCredentials(){const identity=globalThis.HesabatakDeviceIdentity?.get?.();if(!identity)throw Error('تعذر تجهيز تعريف الجهاز. حدّث الصفحة وأعد المحاولة.');return identity}
function connected(){ $('hscSync').hidden=!token;$('hscInitModules').hidden=!token||!document.getElementById('saveDoc');$('hscVersions').hidden=!token;$('hscOut').hidden=!token;$('hscShow').textContent=token?'إعدادات':'إعداد وربط';if(!token)$('hscVersionsBox').hidden=true;}
function loginDone(data){const previousTenant=localStorage.getItem(TENANT),localTenant=localStorage.getItem(LOCAL_TENANT);if(!localTenant&&previousTenant)localStorage.setItem(LOCAL_TENANT,previousTenant);accountChanged=!!((localTenant||previousTenant)&&(localTenant||previousTenant)!==data.company.id);localStorage.setItem(TENANT,data.company.id);if(accountChanged)localStorage.removeItem(BASE);token=data.token;sessionStorage.setItem('hesabatak_cloud_token_v1',token);revision=0;sessionStorage.setItem(REV,'0');connected();$('hscBody').hidden=false;state('متصل بحساب الشركة: '+data.company.name);msg('تم تسجيل الدخول. جارٍ فحص البيانات قبل المزامنة.');sync(true);startPolling()}
async function register(){try{api=$('hscApi').value.trim().replace(/\/$/,'');localStorage.setItem(API,api);const data=await request('/api/register','POST',{companyName:$('hscCompany').value.trim(),email:$('hscEmail').value.trim(),password:$('hscPass').value,...deviceCredentials()});loginDone(data)}catch(e){msg(e.message)}}
async function login(){try{api=$('hscApi').value.trim().replace(/\/$/,'');localStorage.setItem(API,api);const data=await request('/api/login','POST',{email:$('hscEmail').value.trim(),password:$('hscPass').value,...deviceCredentials()});loginDone(data)}catch(e){msg(e.message)}}
async function pull(data){if(localStorage.getItem(MODULE_SOURCE)==='modules')return pullModuleBackedSimple(data);setSnapshot(data.payload);const binding=window.HesabatakModuleCloud?.tenantStatus?.();if(binding?.sessionTenant){localStorage.setItem(LOCAL_TENANT,binding.sessionTenant);localStorage.setItem(TENANT,binding.sessionTenant)}window.dispatchEvent(new Event('hesabatak:cloud-snapshot-updated'));revision=data.revision;sessionStorage.setItem(REV,String(revision));localStorage.setItem(BASE,serial(data.payload));conflict=false;accountChanged=false;$('hscConflict').hidden=true;state('تم تحميل نسخة السحابة — الإصدار '+revision);msg('تم حفظ نسخة احتياطية محلية قبل تحميل بيانات الشركة. إذا كان لديك إدخال غير محفوظ في هذه الصفحة، انسخ تفاصيله خارجها قبل التحديث؛ والصفحات الأخرى المفتوحة ستقرأ النسخة الجديدة.')}
async function push(data,force=false){if(localStorage.getItem(MODULE_SOURCE)==='modules')return pushModuleBackedSimple(data,force);const binding=window.HesabatakModuleCloud?.tenantStatus?.();if(binding?.mismatch||binding?.unbound){if(!force)throw Error('تم إيقاف الرفع لأن البيانات المحلية غير مرتبطة بهذه الشركة أو مرتبطة بشركة أخرى. استخدم تحميل بيانات الشركة أو أكّد الاستيراد اليدوي بعد مراجعة النسخة الاحتياطية.');const confirmed=confirm('تحذير مهم: البيانات المحلية مرتبطة بشركة أخرى أو لم يتم ربطها بشركة. هذا الإجراء سيرفع الحزمة المحلية كاملة إلى الشركة الحالية. هل راجعت نسخة الأمان وتتأكد أن هذه البيانات تخص الشركة الحالية؟');if(!confirmed)return}const local=snapshot();const result=await request('/api/data','PUT',{expectedRevision:data.revision,payload:local});const currentBinding=window.HesabatakModuleCloud?.tenantStatus?.();if(currentBinding?.sessionTenant){localStorage.setItem(LOCAL_TENANT,currentBinding.sessionTenant);localStorage.setItem(TENANT,currentBinding.sessionTenant)}revision=result.revision;sessionStorage.setItem(REV,String(revision));localStorage.setItem(BASE,serial(local));conflict=false;accountChanged=false;$('hscConflict').hidden=true;state('تمت المزامنة — الإصدار '+revision);msg(force?'تم رفع بيانات هذا الجهاز بعد تأكيد الاستبدال.':'تم حفظ التغييرات في السحابة.')}
async function pullModuleBackedSimple(data){
 const local=snapshot(),previous=localStorage.getItem(KEYS.simple),stamp=new Date().toISOString().replace(/[:.]/g,'-'),backupKey='hesabatak_cloud_simple_backup_'+stamp;
 try{localStorage.setItem(backupKey,serial(local))}catch{throw Error('تعذر حفظ نسخة أمان محلية قبل تنزيل الدفتر المبسّط. لم يتم تغيير البيانات.')};
 try{
  if(data.payload?.simple===null||data.payload?.simple===undefined)localStorage.removeItem(KEYS.simple);
  else localStorage.setItem(KEYS.simple,serial(data.payload.simple));
 }catch(error){
  try{if(previous===null)localStorage.removeItem(KEYS.simple);else localStorage.setItem(KEYS.simple,previous)}catch{}
  throw Error('تعذر تحديث الدفتر المبسّط؛ بقي دفتر الوحدات دون تغيير. احتفظ بنسخة الأمان '+backupKey+'. '+(error?.message||''));
 }
 const next=snapshot();
 revision=data.revision;sessionStorage.setItem(REV,String(revision));localStorage.setItem(BASE,serial(next));
 const binding=window.HesabatakModuleCloud?.tenantStatus?.();
 if(binding?.sessionTenant){localStorage.setItem(LOCAL_TENANT,binding.sessionTenant);localStorage.setItem(TENANT,binding.sessionTenant)}
 conflict=false;accountChanged=false;$('hscConflict').hidden=true;
 window.dispatchEvent(new Event('hesabatak:cloud-snapshot-updated'));
 state('تم تحديث الدفتر المبسّط فقط — وحدات الشركة محفوظة كما هي');
 msg('تم تنزيل الدفتر المبسّط. لم يتم استبدال دفتر القيود أو بيانات الوحدات السحابية.');
}
async function pushModuleBackedSimple(data,force=false){
 const binding=window.HesabatakModuleCloud?.tenantStatus?.();
 if(binding?.mismatch||binding?.unbound||accountChanged)throw Error('تم إيقاف رفع الدفتر المبسّط لأن هذا الجهاز غير مرتبط بالشركة الحالية. نزّل بيانات الشركة أولًا.');
 const local=snapshot();
 const payload={simple:local.simple,ledger:data.payload?.ledger??null};
 const result=await request('/api/data','PUT',{expectedRevision:data.revision,payload});
 revision=result.revision;sessionStorage.setItem(REV,String(revision));localStorage.setItem(BASE,serial(local));
 conflict=false;accountChanged=false;$('hscConflict').hidden=true;state('تمت مزامنة الدفتر المبسّط — الإصدار '+revision);
 msg('تم حفظ الدفتر المبسّط فقط؛ لم يتم رفع أو استبدال دفتر الوحدات السحابية.');
}
async function syncModuleBackedSimple(remote,silent=false){
 const local=snapshot(),baseline=base();
 if(baseline===null){
  conflict=true;$('hscConflict').hidden=false;state('يلزم تنزيل بيانات الشركة على هذا الجهاز');
  msg('لا يوجد خط أساس محلي موثوق. استخدم تنزيل بيانات الشركة قبل استئناف المزامنة.');
  return;
 }
 const baseSimple=baseline.simple??null,localSimple=local.simple??null,remoteSimple=remote.payload?.simple??null;
 const localSimpleChanged=serial(localSimple)!==serial(baseSimple);
 const remoteSimpleChanged=serial(remoteSimple)!==serial(baseSimple);
 const remoteChanged=remote.revision!==revision;
 if(remote.revision===0){
  if(localSimpleChanged){await pushModuleBackedSimple(remote);return;}
  revision=0;sessionStorage.setItem(REV,'0');localStorage.setItem(BASE,serial(local));
  state('متصل — دفتر الوحدات محفوظ محليًا وسحابيًا');if(!silent)msg('لا توجد تعديلات على الدفتر المبسّط.');
  return;
 }
 if(remoteChanged&&localSimpleChanged&&remoteSimpleChanged){
  conflict=true;$('hscConflict').hidden=false;state('تعارض في الدفتر المبسّط');
  msg('توجد تعديلات على الدفتر المبسّط على هذا الجهاز وفي السحابة. راجع التعارض؛ دفتر الوحدات لم يتغير.');
  return;
 }
 if(remoteChanged&&remoteSimpleChanged){await pullModuleBackedSimple(remote);return;}
 if(localSimpleChanged){await pushModuleBackedSimple(remote);return;}
 if(remoteChanged){
  revision=remote.revision;sessionStorage.setItem(REV,String(revision));localStorage.setItem(BASE,serial(local));
 }
 state('متصل — مزامنة الدفتر المبسّط مستقلة عن وحدات الشركة');
 if(!silent)msg('الدفتر المبسّط متزامن. لم يتم استبدال بيانات الوحدات.');
}
async function sync(silent=false){if(!token||busy||conflict)return;busy=true;$('hscSync').disabled=true;try{
 if(localStorage.getItem(MODULE_SOURCE)==='modules'){
  const binding=window.HesabatakModuleCloud?.tenantStatus?.();
  if(binding?.mismatch||binding?.unbound||accountChanged){
   conflict=true;$('hscConflict').hidden=false;state('هذا الجهاز مرتبط بشركة أخرى أو يحتاج تنزيل بيانات الشركة الحالية');
   msg('تم إيقاف المزامنة لحماية دفتر الوحدات. استخدم زر تنزيل بيانات الشركة الحالية بعد حفظ نسخة محلية.');
   return;
  }
  const remote=await request('/api/data');
  await syncModuleBackedSimple(remote,silent);
  return;
 }
 const remote=await request('/api/data'),local=snapshot(),baseline=base(),localText=serial(local),baseText=baseline===null?null:serial(baseline),localChanged=baseText!==null&&localText!==baseText,remoteChanged=baseline!==null&&remote.revision!==revision;
 if(remote.revision===0){if(accountChanged&&!localEmpty(local)){conflict=true;$('hscConflict').hidden=false;state('حساب شركة مختلف — يلزم اختيار يدوي');msg('هذا المتصفح كان متصلًا بشركة أخرى. اختر رفع بيانات هذا الجهاز أو تحميل نسخة الشركة الجديدة.');return}if(!localEmpty(local)){conflict=true;$('hscConflict').hidden=false;state('يلزم تأكيد أول رفع للبيانات');msg('السحابة فارغة لكن هذا الجهاز يحتوي على بيانات. لن نرفعها تلقائيًا؛ راجع البيانات ثم اختر رفع بيانات هذا الجهاز أو تحميل نسخة الشركة.');return}const emptyBinding=window.HesabatakModuleCloud?.tenantStatus?.();if(emptyBinding?.sessionTenant)localStorage.setItem(LOCAL_TENANT,emptyBinding.sessionTenant);state('متصل — لا توجد بيانات بعد');msg('يمكنك بدء العمل؛ أول بيانات ستُحفظ تلقائيًا.');localStorage.setItem(BASE,localText);revision=0;sessionStorage.setItem(REV,'0');return}
 if(baseline===null){if(localEmpty(local)){await pull(remote);return}conflict=true;$('hscConflict').hidden=false;state('مطلوب اختيار آمن لأول مزامنة');msg('وجدنا بيانات على الجهاز والسحابة. اختر التحميل أو الرفع يدويًا؛ لم نستبدل شيئًا.');return}
 if(remoteChanged&&localChanged){conflict=true;$('hscConflict').hidden=false;state('تعارض بين تعديلات الأجهزة');msg('توجد تعديلات على هذا الجهاز وعلى جهاز آخر. اختر النسخة التي تريد اعتمادها.');return}
 if(remoteChanged&&!localChanged){await pull(remote);return}
 if(localChanged){const binding=window.HesabatakModuleCloud?.tenantStatus?.();if(binding?.mismatch||binding?.unbound){conflict=true;$('hscConflict').hidden=false;state('يلزم تأكيد هوية الشركة قبل رفع البيانات');msg('أوقفنا الرفع التلقائي لأن البيانات المحلية غير مرتبطة بالشركة الحالية أو مرتبطة بشركة أخرى. حمّل بيانات الشركة الحالية، أو استخدم الرفع اليدوي بعد مراجعة نسخة الأمان والتأكد من ملكية البيانات.');return}await push(remote);return}
 revision=remote.revision;sessionStorage.setItem(REV,String(revision));state('متصل ومتزامن — الإصدار '+revision);if(!silent)msg('البيانات متزامنة بالفعل.');
 }catch(e){if(e.status===401){token='';sessionStorage.removeItem('hesabatak_cloud_token_v1');stopPolling();connected();state('انتهت الجلسة؛ سجّل الدخول مجددًا.')}else if(e.status===403){stopPolling();$('hscSync').hidden=true;$('hscVersions').hidden=true;state('تم تسجيل الدخول؛ المزامنة الموحدة غير متاحة لهذا الحساب');msg('حسابك لا يملك صلاحية قراءة نسخة الشركة الكاملة. تم إيقاف المحاولات التلقائية لحماية بيانات الوحدات؛ يلزم استخدام واجهات الوحدات بصلاحياتها المحددة.')}else if(e.conflict){conflict=true;$('hscConflict').hidden=false;state('تعارض مزامنة');msg(e.message)}else{state('تعذر الاتصال بالسحابة');if(!silent)msg(e.message)}}finally{busy=false;$('hscSync').disabled=false}}
async function loadVersions(){try{const data=await request('/api/versions');const list=$('hscVersionList');list.replaceChildren();if(!data.versions.length){list.textContent='لا توجد نسخ سابقة محفوظة بعد.';return}$('hscVersionsBox').hidden=false;for(const item of data.versions){const b=document.createElement('button');b.type='button';b.textContent='الإصدار '+item.revision+' — '+new Date(item.updated_at).toLocaleString('ar-EG');b.onclick=()=>restoreVersion(item.revision);list.appendChild(b)}}catch(e){msg(e.message)}}
async function restoreVersion(targetRevision){if(!confirm('سيتم استعادة الإصدار '+targetRevision+' على مستوى الشركة، وسيتم الاحتفاظ بالإصدار الحالي. هل تريد المتابعة؟'))return;try{const result=await request('/api/restore','POST',{expectedRevision:revision,targetRevision});const latest=await request('/api/data');await pull(latest);state('تمت استعادة الإصدار '+targetRevision+' — الإصدار الحالي '+result.revision);msg('اكتملت الاستعادة. تم حفظ نسخة محلية من بيانات هذا الجهاز قبل التحميل.')}catch(e){msg(e.message);if(e.conflict)await loadVersions()}}
$('hscVersions').onclick=()=>{const box=$('hscVersionsBox');box.hidden=!box.hidden;if(!box.hidden)loadVersions()};
$('hscRegister').onclick=register;$('hscLogin').onclick=login;$('hscSync').onclick=()=>sync(false);
$('hscPull').onclick=async()=>{if(!confirm('سيتم استبدال البيانات المحلية بنسخة الشركة بعد إنشاء نسخة احتياطية محلية. هل تريد المتابعة؟'))return;try{await pull(await request('/api/data'))}catch(e){msg(e.message)}};
$('hscPush').onclick=async()=>{if(!confirm('تحذير: سترفع بيانات هذا الجهاز وتستبدل نسخة الشركة الحالية لكل أجهزة الشركة. سيحتفظ الخادم بالإصدار السابق. هل أنت متأكد؟'))return;try{await push(await request('/api/data'),true)}catch(e){msg(e.message)}};
$('hscOut').onclick=()=>{token='';sessionStorage.removeItem('hesabatak_cloud_token_v1');sessionStorage.removeItem(REV);stopPolling();connected();state('تم تسجيل الخروج من السحابة.');msg('البيانات المحلية لم تتغير.')};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&token)sync(true)});function reconcileSessionTenant(){const binding=window.HesabatakModuleCloud?.tenantStatus?.();if(!binding?.sessionTenant)return;const previousTenant=localStorage.getItem(TENANT),localTenant=localStorage.getItem(LOCAL_TENANT);if(!localTenant&&previousTenant)localStorage.setItem(LOCAL_TENANT,previousTenant);const boundTenant=localStorage.getItem(LOCAL_TENANT);accountChanged=Boolean(boundTenant&&boundTenant!==binding.sessionTenant);if(previousTenant&&previousTenant!==binding.sessionTenant)accountChanged=true;if(accountChanged)localStorage.removeItem(BASE);localStorage.setItem(TENANT,binding.sessionTenant);if(!boundTenant&&previousTenant===binding.sessionTenant)localStorage.setItem(LOCAL_TENANT,binding.sessionTenant)}reconcileSessionTenant();connected();if(token){$('hscBody').hidden=true;sync(true);startPolling()}
})();