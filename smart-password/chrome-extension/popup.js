const $ = id => document.getElementById(id);
let records = [];
let masterPassphrase = "";
let currentTabId = null;
let currentHost = "";
let pendingRemoteEnvelope = null;
let pendingRemoteRevision = null;

function syncStatus(message) {
  $("sync-status").textContent = message;
}
function syncConfigReady() {
  return $("supabase-key").value.trim().length > 0;
}
async function showSyncSession() {
  const session = await SmartPasswordSupabase.getSession();
  syncStatus(session ? "تم تسجيل الدخول. يمكنك فحص النسخة السحابية." : "الجلسة السحابية غير مفعّلة؛ أرسل رمز SMS وسجّل الدخول.");
}

function showStatus(message, isError=true) {
  $("status").textContent = message;
  $("status").style.color = isError ? "#9a3412" : "#166534";
}
async function activeTab() {
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
  return tab;
}
async function getFormInfo(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId,{type:"SMART_PASSWORD_GET_FORM"});
  } catch (_) {
    return {ok:false,hasLoginForm:false,hostname:currentHost};
  }
}
async function persist() {
  const envelope=await SmartCrypto.encrypt(masterPassphrase,records);
  await chrome.storage.local.set({smartPasswordVault:envelope});
}
function renderEntries() {
  const host=currentHost.toLowerCase();
  const matches=records.filter(item => {
    try { return new URL(item.url).hostname.toLowerCase()===host; } catch (_) { return false; }
  });
  const root=$("entries");
  root.replaceChildren();
  if (!matches.length) {
    const empty=document.createElement("p");
    empty.className="empty";
    empty.textContent="لا توجد بيانات محفوظة لهذا الموقع بعد.";
    root.append(empty);
    return;
  }
  matches.forEach((item,index)=>{
    const row=document.createElement("div"); row.className="entry";
    const info=document.createElement("div");
    const title=document.createElement("strong"); title.textContent=item.title || item.url;
    const username=document.createElement("small"); username.textContent=item.username;
    info.append(title,username);
    const fill=document.createElement("button"); fill.textContent="ملء";
    fill.addEventListener("click",async()=>{
      fill.disabled=true;
      try {
        const response=await chrome.tabs.sendMessage(currentTabId,{
          type:"SMART_PASSWORD_FILL",username:item.username,password:item.password
        });
        showStatus(response?.ok ? "تم ملء الحقول. راجعها ثم سجّل الدخول بنفسك." : (response?.error || "تعذر ملء الحقول."),!response?.ok);
      } catch (_) { showStatus("تعذر الاتصال بالصفحة. حدّث الصفحة وحاول مرة أخرى."); }
      finally { fill.disabled=false; }
    });
    row.append(info,fill); root.append(row);
  });
}
async function unlock() {
  const pass=$("master").value;
  if (pass.length<12) { alert("كلمة المرور الرئيسية يجب أن تكون 12 حرفًا على الأقل."); return; }
  $("unlock").disabled=true;
  try {
    const stored=await chrome.storage.local.get("smartPasswordVault");
    if (stored.smartPasswordVault) {
      const legacyEnvelope = stored.smartPasswordVault;
      records=await SmartCrypto.decrypt(pass,legacyEnvelope);
      masterPassphrase=pass;
      if (legacyEnvelope.kdf === "PBKDF2-SHA256") {
        await persist(); // Replace the old browser-only format only after new encryption succeeds.
      }
    } else {
      records=[];
      const envelope=await SmartCrypto.encrypt(pass,records);
      await chrome.storage.local.set({smartPasswordVault:envelope});
    }
    masterPassphrase=pass;
    $("master").value="";
    $("locked").hidden=true;
    $("vault").hidden=false;
    $("hostname").textContent=currentHost || "غير متاح";
    renderEntries();
    showStatus("تم فتح الخزنة. البيانات مشفرة محليًا.",false);
  } catch (error) { alert(error.message || "تعذر فتح الخزنة."); }
  finally { $("unlock").disabled=false; }
}
async function saveEntry() {
  const title=$("title").value.trim();
  const username=$("username").value.trim();
  const password=$("password").value;
  if (!currentHost || !password) { showStatus("أدخل الموقع وكلمة المرور أولًا."); return; }
  const url="https://"+currentHost+"/";
  const existing=records.findIndex(x=>{try{return new URL(x.url).hostname===currentHost;}catch(_){return false;}});
  const item={title:title || currentHost,url,username,password};
  if (existing>=0) {
    if (!confirm("يوجد سجل لهذا الموقع. هل تريد استبداله؟")) return;
    records[existing]=item;
  } else records.push(item);
  try {
    await persist();
    $("title").value=""; $("username").value=""; $("password").value="";
    renderEntries(); showStatus("تم حفظ بيانات الموقع مشفرة.",false);
  } catch (_) { showStatus("تعذر حفظ الخزنة المشفرة."); }
}
async function init() {
  const savedConfig = await chrome.storage.local.get("smartPasswordSupabaseConfig");
  $("supabase-url").value = savedConfig.smartPasswordSupabaseConfig?.url || SmartPasswordSupabase.DEFAULT_URL;
  $("supabase-key").value = savedConfig.smartPasswordSupabaseConfig?.anonKey || "";
  await showSyncSession();
  const tab=await activeTab();
  currentTabId=tab?.id ?? null;
  try { currentHost=new URL(tab.url).hostname; } catch (_) { currentHost=""; }
  $("hostname").textContent=currentHost || "هذه الصفحة لا تدعم الإضافة";
  if (currentTabId!==null) {
    const info=await getFormInfo(currentTabId);
    if (info?.hasLoginForm) showStatus("تم اكتشاف نموذج تسجيل دخول. اختر ملء بعد فتح الخزنة.",false);
  }
}
$("unlock").addEventListener("click",unlock);
$("master").addEventListener("keydown",e=>{if(e.key==="Enter")unlock();});
$("save").addEventListener("click",saveEntry);
$("lock").addEventListener("click",async()=>{
  records.forEach(item=>{item.password="";item.username="";});
  records=[]; masterPassphrase="";
  pendingRemoteEnvelope=null; pendingRemoteRevision=null;
  await chrome.storage.session.remove("smartPasswordSupabaseSession");
  $("vault").hidden=true; $("locked").hidden=false;
  showStatus("");
});

async function saveSupabaseConfig() {
  await chrome.storage.local.set({ smartPasswordSupabaseConfig: {
    url: $("supabase-url").value.trim(),
    anonKey: $("supabase-key").value.trim()
  }});
}
$("supabase-url").addEventListener("change",saveSupabaseConfig);
$("supabase-key").addEventListener("change",saveSupabaseConfig);
$("send-otp").addEventListener("click",async()=>{
  const button=$("send-otp"); button.disabled=true;
  try {
    await SmartPasswordSupabase.sendOtp($("sync-phone").value.trim());
    syncStatus("تم إرسال رمز التحقق. راجع رسائل الهاتف.");
  } catch(error) { syncStatus(error.message || "تعذر إرسال رمز SMS."); }
  finally { button.disabled=false; }
});
$("verify-otp").addEventListener("click",async()=>{
  const button=$("verify-otp"); button.disabled=true;
  try {
    await SmartPasswordSupabase.verifyOtp($("sync-phone").value.trim(),$("sync-otp").value.trim());
    $("sync-otp").value="";
    await showSyncSession();
  } catch(error) { syncStatus(error.message || "تعذر التحقق من الرمز."); }
  finally { button.disabled=false; }
});
$("sync-now").addEventListener("click",async()=>{
  const button=$("sync-now"); button.disabled=true;
  try {
    if (!syncConfigReady()) throw new Error("أدخل مفتاح Supabase publishable/anon أولًا.");
    const session=await SmartPasswordSupabase.getSession();
    if (!session) throw new Error("سجّل الدخول برقم الهاتف أولًا.");
    const remote=await SmartPasswordSupabase.fetchVault(session);
    if (!remote) {
      const stored=await chrome.storage.local.get("smartPasswordVault");
      if (!stored.smartPasswordVault) throw new Error("لا توجد خزنة محلية لرفعها.");
      const saved=await SmartPasswordSupabase.saveVault(session,null,stored.smartPasswordVault);
      syncStatus("تم رفع أول نسخة مشفّرة. المراجعة: "+saved.revision);
      $("sync-choices").hidden=true;
    } else {
      pendingRemoteEnvelope=remote.envelope;
      pendingRemoteRevision=remote.revision;
      $("sync-choices").hidden=false;
      syncStatus("توجد نسخة سحابية بالمراجعة "+remote.revision+". اختر التنزيل أو رفع هذه النسخة المحلية.");
    }
  } catch(error) { syncStatus(error.message || "تعذرت المزامنة."); }
  finally { button.disabled=false; }
});
$("download-remote").addEventListener("click",async()=>{
  const button=$("download-remote"); button.disabled=true;
  try {
    if (!pendingRemoteEnvelope) throw new Error("أعد فحص النسخة السحابية.");
    const restored=await SmartCrypto.decrypt(masterPassphrase,pendingRemoteEnvelope);
    await chrome.storage.local.set({smartPasswordVault:pendingRemoteEnvelope});
    records=restored;
    renderEntries();
    pendingRemoteEnvelope=null; pendingRemoteRevision=null;
    $("sync-choices").hidden=true;
    syncStatus("تم تنزيل الخزنة السحابية وفك تشفيرها بنجاح.");
  } catch(error) { syncStatus(error.message || "تعذر تنزيل النسخة. تأكد من كلمة المرور الرئيسية."); }
  finally { button.disabled=false; }
});
$("upload-local").addEventListener("click",async()=>{
  const button=$("upload-local"); button.disabled=true;
  try {
    const session=await SmartPasswordSupabase.getSession();
    if (!session || pendingRemoteRevision===null) throw new Error("انتهت الجلسة أو لم يتم فحص النسخة السحابية.");
    const stored=await chrome.storage.local.get("smartPasswordVault");
    const saved=await SmartPasswordSupabase.saveVault(session,pendingRemoteRevision,stored.smartPasswordVault);
    pendingRemoteEnvelope=null; pendingRemoteRevision=null;
    $("sync-choices").hidden=true;
    syncStatus("تم رفع النسخة المحلية بأمان. المراجعة الجديدة: "+saved.revision);
  } catch(error) { syncStatus(error.message || "تعذر رفع النسخة المحلية."); }
  finally { button.disabled=false; }
});
init();
