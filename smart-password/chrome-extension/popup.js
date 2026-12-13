const $ = id => document.getElementById(id);
let records = [];
let masterPassphrase = "";
let currentTabId = null;
let currentHost = "";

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
$("lock").addEventListener("click",()=>{
  records.forEach(item=>{item.password="";item.username="";});
  records=[]; masterPassphrase="";
  $("vault").hidden=true; $("locked").hidden=false;
  showStatus("");
});
init();
