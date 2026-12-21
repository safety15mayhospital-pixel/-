
(function(){
'use strict';
if(new URLSearchParams(location.search).has('afs-embedded'))return;
var api=window.AfsTabs;
var nav=document.querySelector('.mizan-sticky-nav');
if(!api||!nav)return;
var header=nav.querySelector('.afs-app-header')||nav.querySelector('header.top');
var strip=nav.querySelector('.afs-tabs-strip');
if(!header||!strip)return;

var ROUTES=[
 {title:'الرئيسية',href:'index.html',icon:'⌂',words:'الرئيسية الصفحة الرئيسية البداية لوحة التحكم dashboard home'},
 {title:'كل أقسام البرنامج',href:'modules.html',icon:'▦',words:'كل الاقسام الاقسام القوائم الوحدات modules'},
 {title:'العملاء والموردون',href:'operations.html#parties',icon:'♙',words:'العملاء عميل عميل جديد الموردون مورد موردين الاطراف العملاء والموردين crm'},
 {title:'الأصناف والأسعار والمخزون',href:'operations.html#products',icon:'▣',words:'الاصناف صنف مخزون المخزون اسعار باركود كميات رصيد صنف جديد'},
 {title:'فواتير البيع والشراء',href:'operations.html#doc',icon:'▤',words:'فاتورة الفواتير فاتورة بيع فواتير بيع مبيعات مشتريات شراء'},
 {title:'المرتجعات وسجل الفواتير',href:'operations.html#returns',icon:'↶',words:'مرتجعات المرتجع مرتجع سجل الفواتير المستندات'},
 {title:'عروض الأسعار وأوامر البيع',href:'operations.html#quotations',icon:'▧',words:'عرض سعر عروض اسعار عرض سعر امر بيع اوامر البيع'},
 {title:'أوامر الشراء والاستلام',href:'operations.html#purchases',icon:'🛒',words:'اوامر الشراء طلب شراء الاستلام الموردين شراء'},
 {title:'سندات القبض والصرف',href:'operations.html#vouchers',icon:'⇄',words:'سند قبض قبض صرف سندات مدفوعات تحصيل دفع'},
 {title:'الخزائن والحسابات البنكية',href:'operations.html#treasury',icon:'▤',words:'الخزينة خزينة الصندوق البنوك البنك حساب بنكي'},
 {title:'قيود اليومية',href:'accounting.html#journal',icon:'≡',words:'القيود قيد يومية اليومية قيد محاسبي'},
 {title:'ميزان المراجعة',href:'accounting.html#balance',icon:'▥',words:'ميزان المراجعة ميزان مراجعة التقارير المالية'},
 {title:'الأستاذ العام',href:'accounting.html#ledger',icon:'▤',words:'الاستاذ العام دفتر الاستاذ الحسابات'},
 {title:'كشف الحساب',href:'accounting.html#statement',icon:'▧',words:'كشف الحساب كشف حساب رصيد العميل رصيد المورد'},
 {title:'قائمة الدخل والأرباح',href:'accounting.html#income',icon:'▨',words:'قائمة الدخل الارباح الربح الخسارة الايرادات المصروفات'},
 {title:'المركز المالي',href:'accounting.html#position',icon:'◫',words:'المركز المالي الاصول الخصوم حقوق الملكية'},
 {title:'الأصول الثابتة والإهلاك',href:'accounting.html#assets',icon:'▦',words:'الاصول الثابتة الاهلاك اصل ثابت'},
 {title:'الكاشير ونقاط البيع',href:'pos.html',icon:'▣',words:'الكاشير كاشير نقاط البيع pos وردية'},
 {title:'التصنيع وأوامر الإنتاج',href:'production.html',icon:'⚙',words:'التصنيع تصنيع الانتاج انتاج وصفات خامات'},
 {title:'الموظفون والصلاحيات والفروع',href:'team.html',icon:'♙',words:'الموظفين الموظفون الموظف الصلاحيات المستخدمين المستخدم فروع الشركة فرع'},
 {title:'سمارت CRM وخدمة العملاء',href:'operations.html#crm',icon:'✧',words:'crm خدمة العملاء المتابعة فرص البيع الصيانة الضمان الشكاوى'},
 {title:'دليل التشغيل والمساعدة',href:'guide.html',icon:'?',words:'المساعدة مساعدة الدليل دليل التشغيل شرح تعليمات'}
];
function cleanUrl(value){
 try{var u=new URL(value,location.href);u.searchParams.delete('afs-embedded');return u.href}catch(_){return String(value||'')}
}
function norm(value){
 return String(value||'').normalize('NFKC').toLowerCase()
  .replace(/[\u064B-\u065F\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه')
  .replace(/[ـ\u200f\u200e]/g,'').replace(/[.,،؛:!?؟()[\]{}]/g,' ').replace(/\s+/g,' ').trim();
}
function routeUrl(route){return new URL(route.href,location.href).href}
function matchRoutes(query){
 var q=norm(query);
 if(!q)return ROUTES.slice(0,8);
 var tokens=q.split(' ').filter(function(x){return x.length>1});
 return ROUTES.map(function(route){
  var title=norm(route.title),hay=norm(route.title+' '+route.words),score=0;
  if(title===q)score+=20;
  if(title.indexOf(q)===0)score+=9;
  if(hay.indexOf(q)>=0)score+=7;
  tokens.forEach(function(token){if(hay.indexOf(token)>=0)score+=2});
  return {route:route,score:score};
 }).filter(function(item){return item.score>0})
  .sort(function(a,b){return b.score-a.score}).slice(0,7).map(function(item){return item.route});
}
function pageTitle(url){
 var target;
 try{target=new URL(url,location.href)}catch(_){return 'صفحة'}
 var found=ROUTES.find(function(route){
  var r=new URL(route.href,location.href);
  return r.pathname===target.pathname&&r.hash===target.hash;
 })||ROUTES.find(function(route){return new URL(route.href,location.href).pathname===target.pathname});
 return found?found.title:(target.pathname.split('/').pop()||'الرئيسية');
}
var bar=document.createElement('div');
bar.className='afs-browser-controls';
bar.setAttribute('aria-label','شريط التصفح الذكي');
bar.innerHTML=
 '<div class="afs-browser-navigation">'+
  '<button class="afs-browser-control" type="button" data-afs-action="back" title="رجوع" aria-label="رجوع">‹</button>'+
  '<button class="afs-browser-control" type="button" data-afs-action="forward" title="تقدم" aria-label="تقدم">›</button>'+
  '<button class="afs-browser-control" type="button" data-afs-action="reload" title="تحديث الصفحة" aria-label="تحديث">↻</button>'+
  '<button class="afs-browser-control" type="button" data-afs-action="home" title="الرئيسية" aria-label="الرئيسية">⌂</button>'+
 '</div>'+
 '<form class="afs-smart-omnibox" role="search" autocomplete="off">'+
  '<span class="afs-omnibox-lock" aria-hidden="true">◆</span>'+
  '<input type="text" aria-label="البحث الذكي داخل الفتح سمارت" placeholder="ابحث عن عميل أو فاتورة أو مخزون أو تقرير..." spellcheck="false">'+
  '<button class="afs-omnibox-submit" type="submit" aria-label="بحث">⌕</button>'+
  '<div class="afs-smart-suggestions" role="listbox" hidden></div>'+
 '</form>'+
 '<div class="afs-browser-tools">'+
  '<button class="afs-browser-control" type="button" data-afs-action="bookmark" title="إضافة أو إزالة من المفضلة" aria-label="إضافة للمفضلة">☆</button>'+
  '<button class="afs-browser-control" type="button" data-afs-action="bookmarks" title="المفضلة" aria-label="المفضلة">★</button>'+
  '<button class="afs-browser-control" type="button" data-afs-action="history" title="آخر الصفحات" aria-label="آخر الصفحات">◷</button>'+
  '<button class="afs-browser-control" type="button" data-afs-action="fullscreen" title="ملء الشاشة" aria-label="ملء الشاشة">⛶</button>'+
 '</div>';
nav.insertBefore(strip,header.nextSibling);
nav.insertBefore(bar,strip.nextSibling);
var input=bar.querySelector('input');
var suggestions=bar.querySelector('.afs-smart-suggestions');
var panel=document.createElement('div');
panel.className='afs-browser-popover';
panel.hidden=true;
bar.appendChild(panel);
var status=document.createElement('div');
status.className='afs-browser-status';
document.body.appendChild(status);
var statusTimer=null;
function showStatus(message){
 status.textContent=message;status.classList.add('show');
 if(statusTimer)clearTimeout(statusTimer);
 statusTimer=setTimeout(function(){status.classList.remove('show')},2600);
}
function readStore(key,fallback){
 try{var value=JSON.parse(localStorage.getItem(key)||'null');return value==null?fallback:value}catch(_){return fallback}
}
function writeStore(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch(_){showStatus('تعذر حفظ التفضيلات على هذا الجهاز')}}
var BOOKMARK_KEY='afs.browser.bookmarks.v1';
var HISTORY_KEY='afs.browser.history.v1';
var WORKSPACE_KEY='afs.browser.workspace.v1';
var bookmarks=readStore(BOOKMARK_KEY,[]);
var historyItems=readStore(HISTORY_KEY,[]);
if(!Array.isArray(bookmarks))bookmarks=[];
if(!Array.isArray(historyItems))historyItems=[];
function currentTab(){return api.active()}
function recordHistory(url,title){
 url=cleanUrl(url);
 historyItems=historyItems.filter(function(item){return cleanUrl(item.url)!==url});
 historyItems.unshift({url:url,title:title||pageTitle(url),at:new Date().toISOString()});
 historyItems=historyItems.slice(0,40);
 writeStore(HISTORY_KEY,historyItems);
}
function saveWorkspace(){
 var list=api.list().filter(function(tab){return !tab.root}).map(function(tab){return cleanUrl(tab.url)});
 var seen=[];
 list=list.filter(function(url){if(seen.indexOf(url)>=0)return false;seen.push(url);return true}).slice(-12);
 var active=currentTab();
 writeStore(WORKSPACE_KEY,{tabs:list,active:active?cleanUrl(active.url):''});
}
function updateAddress(){
 var tab=currentTab();
 if(!tab)return;
 var url=cleanUrl(tab.url);
 if(document.activeElement!==input)input.value='';
 var found=bookmarks.some(function(item){return cleanUrl(item.url)===url});
 var star=bar.querySelector('[data-afs-action="bookmark"]');
 star.textContent=found?'★':'☆';
 star.setAttribute('aria-pressed',found?'true':'false');
}
function hideSuggestions(){suggestions.hidden=true}
function hidePanel(){panel.hidden=true;panel.innerHTML=''}
function openUrl(url){
 var cleaned=cleanUrl(url);
 api.open(cleaned);
 hideSuggestions();hidePanel();
}
function renderSuggestions(query){
 suggestions.innerHTML='';
 var matches=matchRoutes(query);
 if(!matches.length){
  var empty=document.createElement('div');empty.className='afs-popover-empty';
  empty.textContent='لم أجد قسمًا مطابقًا داخل البرنامج. جرّب اسم العميل أو الفاتورة أو التقرير.';
  suggestions.appendChild(empty);
 }else{
  matches.forEach(function(route){
   var button=document.createElement('button');button.type='button';button.className='afs-suggestion';
   button.setAttribute('role','option');button.dataset.url=routeUrl(route);
   var icon=document.createElement('span');icon.className='afs-suggestion-icon';icon.textContent=route.icon;
   var copy=document.createElement('span');copy.className='afs-suggestion-copy';
   var title=document.createElement('span');title.className='afs-suggestion-title';title.textContent=route.title;
   var note=document.createElement('span');note.className='afs-suggestion-note';note.textContent='فتح داخل تبويب جديد أو التبويب المفتوح';
   copy.appendChild(title);copy.appendChild(note);button.appendChild(icon);button.appendChild(copy);suggestions.appendChild(button);
  });
 }
 suggestions.hidden=false;
}
function renderPanel(mode){
 panel.innerHTML='';
 var heading=document.createElement('div');heading.className='afs-popover-heading';
 var title=document.createElement('span');title.textContent=mode==='history'?'آخر الصفحات':'المفضلة';
 heading.appendChild(title);
 var items=mode==='history'?historyItems:bookmarks;
 if(items.length){
  var clear=document.createElement('button');clear.type='button';clear.className='afs-popover-clear';
  clear.textContent=mode==='history'?'مسح السجل':'مسح المفضلة';clear.dataset.clear=mode;heading.appendChild(clear);
 }
 panel.appendChild(heading);
 if(!items.length){
  var empty=document.createElement('div');empty.className='afs-popover-empty';
  empty.textContent=mode==='history'?'ستظهر هنا الصفحات التي تفتحها.':'احفظ الصفحات المهمة بزر النجمة لتظهر هنا.';
  panel.appendChild(empty);
 }else{
  items.slice(0,30).forEach(function(item){
   var row=document.createElement('div');row.className='afs-browser-row';
   var open=document.createElement('button');open.type='button';open.className='afs-browser-open-item';open.dataset.url=cleanUrl(item.url);
   var name=document.createElement('span');name.className='afs-browser-open-title';name.textContent=item.title||pageTitle(item.url);
   var url=document.createElement('span');url.className='afs-browser-open-url';url.textContent=cleanUrl(item.url).replace(location.origin,'');
   open.appendChild(name);open.appendChild(url);row.appendChild(open);
   if(mode==='bookmarks'){
    var remove=document.createElement('button');remove.type='button';remove.className='afs-browser-remove';remove.textContent='×';
    remove.title='إزالة من المفضلة';remove.dataset.removeUrl=cleanUrl(item.url);row.appendChild(remove);
   }
   panel.appendChild(row);
  });
 }
 panel.hidden=false;
 hideSuggestions();
}
function toggleBookmark(){
 var tab=currentTab();if(!tab)return;
 var url=cleanUrl(tab.url);
 var index=bookmarks.findIndex(function(item){return cleanUrl(item.url)===url});
 if(index>=0){bookmarks.splice(index,1);showStatus('تمت إزالة الصفحة من المفضلة')}
 else{bookmarks.unshift({url:url,title:tab.title||pageTitle(url)});bookmarks=bookmarks.slice(0,30);showStatus('تم حفظ الصفحة في المفضلة')}
 writeStore(BOOKMARK_KEY,bookmarks);updateAddress();
}
function goBack(forward){
 var tab=currentTab();if(!tab)return;
 try{
  if(tab.frame){
   if(forward)tab.frame.contentWindow.history.forward();else tab.frame.contentWindow.history.back();
  }else{
   if(forward)history.forward();else history.back();
  }
 }catch(_){showStatus('لا توجد صفحة أخرى في سجل التنقل')}
}
function doReload(){
 var tab=currentTab();if(!tab)return;
 try{if(tab.frame)tab.frame.contentWindow.location.reload();else location.reload()}
 catch(_){if(tab.frame)tab.frame.src=cleanUrl(tab.url)}
}
function submitSearch(value){
 var q=String(value||'').trim();if(!q){renderSuggestions('');input.focus();return}
 if(/^https?:\/\//i.test(q)||/^[\w-]+\.html(?:#.*)?$/i.test(q)){
  try{
   var u=new URL(q,location.href);
   if(u.origin===location.origin&&/\.html?$/i.test(u.pathname)){openUrl(u.href);return}
   showStatus('البحث والتنقل هنا مخصصان لصفحات الفتح سمارت الداخلية');
   return;
  }catch(_){}
 }
 var matches=matchRoutes(q);
 if(matches.length){openUrl(routeUrl(matches[0]));return}
 renderSuggestions(q);
}
bar.addEventListener('click',function(event){
 var button=event.target.closest('[data-afs-action]');
 if(!button)return;
 var action=button.dataset.afsAction;
 if(action==='back')goBack(false);
 else if(action==='forward')goBack(true);
 else if(action==='reload')doReload();
 else if(action==='home')openUrl(new URL('index.html',location.href).href);
 else if(action==='bookmark')toggleBookmark();
 else if(action==='bookmarks')renderPanel('bookmarks');
 else if(action==='history')renderPanel('history');
 else if(action==='fullscreen'){
  if(document.fullscreenElement){document.exitFullscreen().catch(function(){})}
  else if(document.documentElement.requestFullscreen){document.documentElement.requestFullscreen().catch(function(){showStatus('تعذر تفعيل ملء الشاشة في هذا المتصفح')})}
 }
});
bar.querySelector('form').addEventListener('submit',function(event){event.preventDefault();submitSearch(input.value)});
input.addEventListener('focus',function(){renderSuggestions(input.value)});
input.addEventListener('input',function(){renderSuggestions(input.value)});
suggestions.addEventListener('click',function(event){
 var button=event.target.closest('[data-url]');if(button)openUrl(button.dataset.url);
});
panel.addEventListener('click',function(event){
 var clear=event.target.closest('[data-clear]');
 if(clear){
  if(clear.dataset.clear==='history'){historyItems=[];writeStore(HISTORY_KEY,historyItems);renderPanel('history')}
  else{bookmarks=[];writeStore(BOOKMARK_KEY,bookmarks);renderPanel('bookmarks');updateAddress()}
  return;
 }
 var remove=event.target.closest('[data-remove-url]');
 if(remove){bookmarks=bookmarks.filter(function(item){return cleanUrl(item.url)!==remove.dataset.removeUrl});writeStore(BOOKMARK_KEY,bookmarks);renderPanel('bookmarks');updateAddress();return}
 var open=event.target.closest('[data-url]');if(open)openUrl(open.dataset.url);
});
document.addEventListener('click',function(event){
 if(!bar.contains(event.target)){hideSuggestions();hidePanel()}
});
var addTab=document.createElement('button');
addTab.type='button';addTab.className='afs-tab-new';addTab.title='فتح تبويب جديد';addTab.setAttribute('aria-label','فتح تبويب جديد');addTab.textContent='+';
addTab.addEventListener('click',function(){openUrl(new URL('modules.html',location.href).href)});
strip.insertBefore(addTab,strip.querySelector('.afs-tabs-hint')||null);
window.addEventListener('afs-tabs-change',function(event){
 updateAddress();saveWorkspace();
 var detail=event.detail||{};
 if(detail.tab&&(detail.action==='open'||detail.action==='navigate'))recordHistory(detail.tab.url,detail.tab.title);
});
window.addEventListener('hashchange',function(){
 var tab=currentTab();if(tab&&!tab.frame){tab.url=location.href;updateAddress();saveWorkspace();recordHistory(tab.url,tab.title)}
});
window.addEventListener('keydown',function(event){
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='l'){
  event.preventDefault();input.focus();input.select();renderSuggestions(input.value);
 }
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='t'){
  event.preventDefault();openUrl(new URL('modules.html',location.href).href);
 }
 if(event.key==='Escape'){hideSuggestions();hidePanel()}
});
window.addEventListener('beforeunload',saveWorkspace);
updateAddress();
recordHistory(location.href,pageTitle(location.href));
var saved=readStore(WORKSPACE_KEY,{tabs:[],active:''});
if(saved&&Array.isArray(saved.tabs)&&saved.tabs.length){
 requestAnimationFrame(function(){
  var currentUrl=cleanUrl(location.href);
  var queue=saved.tabs.map(cleanUrl).filter(function(url,index,list){
   return url&&url!==currentUrl&&list.indexOf(url)===index;
  });
  var activeUrl=cleanUrl(saved.active||'');
  if(activeUrl){
   var activeIndex=queue.indexOf(activeUrl);
   if(activeIndex>0)queue.unshift(queue.splice(activeIndex,1)[0]);
  }
  function finishRestore(){
   if(activeUrl){
    var activeTab=api.list().find(function(item){return cleanUrl(item.url)===activeUrl});
    if(activeTab)api.activate(activeTab.id);
   }
   saveWorkspace();updateAddress();
  }
  function restoreNext(){
   if(!queue.length){finishRestore();return}
   var url=queue.shift();
   var tab=api.list().find(function(item){return cleanUrl(item.url)===url})||api.open(url);
   if(!tab||tab.root||tab.loaded||!tab.frame){setTimeout(restoreNext,0);return}
   var frame=tab.frame,finished=false,timer;
   function done(){
    if(finished)return;
    finished=true;
    if(timer)clearTimeout(timer);
    frame.removeEventListener('load',done);
    frame.removeEventListener('error',done);
    setTimeout(restoreNext,80);
   }
   frame.addEventListener('load',done);
   frame.addEventListener('error',done);
   /* A stalled page must not block the remaining saved tabs. */
   timer=setTimeout(done,10000);
  }
  restoreNext();
 });
}
})();
