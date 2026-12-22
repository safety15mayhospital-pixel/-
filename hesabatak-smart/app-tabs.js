(function(){
'use strict';
var EMBED_PARAM='afs-embedded';
var isEmbedded=new URLSearchParams(location.search).has(EMBED_PARAM);
var PAGE_NAMES={
 'index.html':'الرئيسية',
 'accounting.html':'الحسابات',
 'operations.html':'المبيعات والمخازن',
 'pos.html':'الكاشير',
 'production.html':'التصنيع',
 'team.html':'الموظفون',
 'modules.html':'كل الأقسام',
 'guide.html':'دليل التشغيل'
};
function pageName(path){
 var file=(path.split('/').pop()||'index.html').toLowerCase();
 return PAGE_NAMES[file]||file.replace(/\.html?$/i,'');
}
function normalize(url){
 var p=url.pathname;
 if(p.endsWith('/'))p+='index.html';
 return p+url.search.replace(/([?&])afs-embedded=1(&|$)/,'$1').replace(/[?&]$/,'');
}
function pageUrl(url){
 return url.origin===location.origin && /\.html?$/i.test(url.pathname);
}
function embeddedLinkHandler(event){
 var a=event.target&&event.target.closest?event.target.closest('a[href]'):null;
 if(!a||a.target==='_blank'||a.hasAttribute('download')||event.defaultPrevented)return;
 if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 var url;
 try{url=new URL(a.href,location.href)}catch(_){return}
 if(!pageUrl(url))return;
 if(normalize(url)===normalize(new URL(location.href)) && url.hash)return;
 event.preventDefault();
 event.stopImmediatePropagation();
 window.parent.postMessage({type:'afs-open-tab',href:url.href},location.origin);
}
if(isEmbedded){
 document.documentElement.classList.add('afs-tab-embedded');
 document.addEventListener('click',embeddedLinkHandler,true);
 function notifyParentLocation(){
  window.parent.postMessage({type:'afs-page-location',href:location.href,title:document.title},location.origin);
 }
 window.addEventListener('hashchange',notifyParentLocation);
 window.addEventListener('popstate',notifyParentLocation);
 window.addEventListener('load',notifyParentLocation);
 window.addEventListener('keydown',function(event){
  if(event.key==='Escape')window.parent.postMessage({type:'afs-escape-tab'},location.origin);
 });
 return;
}
var nav=document.querySelector('.mizan-sticky-nav');
if(!nav)return;
function syncChromeHeight(){
 var height=Math.ceil(nav.getBoundingClientRect().height||0);
 if(height>0)document.documentElement.style.setProperty('--afs-header-height',height+'px');
}
syncChromeHeight();
if(typeof ResizeObserver==='function'){
 var chromeObserver=new ResizeObserver(syncChromeHeight);
 chromeObserver.observe(nav);
}else window.addEventListener('resize',syncChromeHeight);
var toolbar=nav.querySelector('.mizan-toolbar');
var strip=document.createElement('div');
strip.className='afs-tabs-strip';
strip.setAttribute('role','tablist');
strip.setAttribute('aria-label','التبويبات المفتوحة');
strip.innerHTML='<div class="afs-tabs-list"></div><span class="afs-tabs-hint">شاشاتك المفتوحة</span>';
nav.appendChild(strip);
var list=strip.querySelector('.afs-tabs-list');
var stage=document.createElement('div');
stage.className='afs-tabs-stage';
var rootPane=document.createElement('section');
rootPane.className='afs-tab-pane afs-tab-pane-root';
rootPane.setAttribute('role','tabpanel');
var rootSurface=document.createElement('div');
rootSurface.className='afs-tab-root-content';
rootPane.appendChild(rootSurface);
stage.appendChild(rootPane);
var bodyChildren=Array.from(document.body.children);
bodyChildren.forEach(function(node){
 if(node===nav||node.tagName==='SCRIPT')return;
 rootSurface.appendChild(node);
});
document.body.appendChild(stage);
var tabs=[];
var activeId=null;
var nextId=1;
function notifyTabs(action,tab){
 var detail={action:action,tab:tab?{id:tab.id,key:tab.key,url:tab.url,title:tab.title,root:tab.root}:null};
 window.dispatchEvent(new CustomEvent('afs-tabs-change',{detail:detail}));
}
var rootUrl=new URL(location.href);
var rootKey=normalize(rootUrl);
tabs.push({id:nextId++,key:rootKey,url:rootUrl.href,title:pageName(rootUrl.pathname),root:true,pane:rootPane,frame:null});
function makeTabButton(tab){
 var button=document.createElement('button');
 button.type='button';
 button.className='afs-tab';
 button.setAttribute('role','tab');
 button.setAttribute('aria-selected','false');
 button.dataset.tabId=String(tab.id);
 var label=document.createElement('span');
 label.className='afs-tab-label';
 label.textContent=tab.title;
 button.appendChild(label);
 if(!tab.root){
  var close=document.createElement('span');
  close.className='afs-tab-close';
  close.setAttribute('role','button');
  close.setAttribute('aria-label','إغلاق '+tab.title);
  close.textContent='×';
  button.appendChild(close);
 }
 tab.button=button;
 list.appendChild(button);
}
function activate(tab){
 if(!tab)return;
 activeId=tab.id;
 tabs.forEach(function(item){
  var selected=item.id===activeId;
  item.pane.hidden=!selected;
  item.button.classList.toggle('active',selected);
  item.button.setAttribute('aria-selected',selected?'true':'false');
 });
 tab.button.scrollIntoView({block:'nearest',inline:'nearest'});
 notifyTabs('activate',tab);
}
function applyFrameHash(tab,hash){
 if(!tab||!tab.frame||!hash)return;
 if(!tab.loaded){tab.pendingHash=hash;return;}
 try{
  var frameUrl=new URL(tab.frame.contentWindow.location.href);
  if(frameUrl.protocol==='about:'){tab.pendingHash=hash;return;}
  if(frameUrl.hash!==hash)tab.frame.contentWindow.location.hash=hash;
 }catch(_){tab.pendingHash=hash}
}
function openTab(href){
 var url;
 try{url=new URL(href,location.href)}catch(_){return null}
 if(!pageUrl(url))return null;
 var key=normalize(url);
 var current=normalize(new URL(location.href));
 if(key===current){
  if(url.hash)location.hash=url.hash;
  var same=tabs.find(function(t){return t.key===key});
  if(same)activate(same);
  return same||null;
 }
 var existing=tabs.find(function(t){return t.key===key});
 if(existing){
  activate(existing);
  existing.url=url.href;
  if(url.hash&&existing.root){location.hash=url.hash}
  else if(url.hash&&existing.frame)applyFrameHash(existing,url.hash);
  notifyTabs('navigate',existing);
  return existing;
 }
 var id=nextId++;
 var pane=document.createElement('section');
 pane.className='afs-tab-pane';
 pane.hidden=true;
 pane.setAttribute('role','tabpanel');
 pane.dataset.tabId=String(id);
 var loading=document.createElement('div');
 loading.className='afs-tab-loading';
 loading.setAttribute('role','status');
 loading.textContent='جارٍ فتح الصفحة...';
 pane.appendChild(loading);
 var frame=document.createElement('iframe');
 frame.className='afs-tab-frame';
 frame.title=pageName(url.pathname);
 frame.loading='eager';
 frame.referrerPolicy='strict-origin-when-cross-origin';
 var target=new URL(url.href);
 target.searchParams.set(EMBED_PARAM,'1');
 var tab={id:id,key:key,url:url.href,title:pageName(url.pathname),root:false,pane:pane,frame:frame,loaded:false,pendingHash:''};
 frame.addEventListener('load',function(){
  try{if(frame.contentWindow.location.href==='about:blank')return;}catch(_){}
  tab.loaded=true;
  pane.dataset.loaded='true';
  var loadingState=pane.querySelector('.afs-tab-loading');
  if(loadingState)loadingState.remove();
  if(tab.pendingHash){
   var pending=tab.pendingHash;
   tab.pendingHash='';
   applyFrameHash(tab,pending);
  }
  notifyTabs('load',tab);
 });
 frame.addEventListener('error',function(){
  pane.dataset.loadError='true';
  var loadingState=pane.querySelector('.afs-tab-loading');
  if(loadingState){loadingState.classList.add('is-error');loadingState.textContent='تعذر فتح الصفحة. تحقق من الاتصال ثم أعد المحاولة.';}
  notifyTabs('error',tab);
 });
 pane.appendChild(frame);
 stage.appendChild(pane);
/* Start navigation only after the frame is attached to the tab workspace. */
 frame.src=target.href;
 tabs.push(tab);
 makeTabButton(tab);
 activate(tab);
 notifyTabs('open',tab);
 return tab;
}
function closeTab(id){
 var idx=tabs.findIndex(function(t){return t.id===id});
 if(idx<0||tabs[idx].root)return;
 var wasActive=tabs[idx].id===activeId;
 var t=tabs[idx];
 if(t.frame)t.frame.src='about:blank';
 t.pane.remove();t.button.remove();tabs.splice(idx,1);
 if(wasActive)activate(tabs[Math.max(0,idx-1)]||tabs[0]);
 notifyTabs('close',t);
}
makeTabButton(tabs[0]);
activate(tabs[0]);
list.addEventListener('click',function(event){
 var button=event.target.closest('.afs-tab');
 if(!button)return;
 var id=Number(button.dataset.tabId);
 if(event.target.closest('.afs-tab-close')){closeTab(id);return;}
 activate(tabs.find(function(t){return t.id===id}));
});
document.addEventListener('click',function(event){
 var a=event.target&&event.target.closest?event.target.closest('a[href]'):null;
 if(!a||a.target==='_blank'||a.hasAttribute('download')||event.defaultPrevented)return;
 if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 var url;
 try{url=new URL(a.href,location.href)}catch(_){return}
 if(!pageUrl(url))return;
 event.preventDefault();
 event.stopImmediatePropagation();
 openTab(url.href);
},true);
window.addEventListener('message',function(event){
 if(event.origin!==location.origin||!event.data)return;
 var sourceTab=tabs.find(function(t){return t.frame&&t.frame.contentWindow===event.source});
 if(!sourceTab)return;
 if(event.data.type==='afs-page-location'){
  try{
   var changedUrl=new URL(event.data.href);
   if(!pageUrl(changedUrl))return;
   changedUrl.searchParams.delete(EMBED_PARAM);
   sourceTab.url=changedUrl.href;
   sourceTab.key=normalize(changedUrl);
   notifyTabs('navigate',sourceTab);
  }catch(_){}
  return;
 }
 if(event.data.type==='afs-open-tab')openTab(event.data.href);
});
window.addEventListener('keydown',function(event){
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='w'){
  var t=tabs.find(function(x){return x.id===activeId});
  if(t&&!t.root){event.preventDefault();closeTab(t.id)}
 }
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='tab'){
  if(tabs.length>1){event.preventDefault();var i=tabs.findIndex(function(x){return x.id===activeId});activate(tabs[(i+1)%tabs.length])}
 }
});
window.AfsTabs={
 open:openTab,
 close:closeTab,
 active:function(){return tabs.find(function(t){return t.id===activeId})||tabs[0]||null},
 list:function(){return tabs.slice()},
 activate:function(id){var tab=tabs.find(function(t){return t.id===id});if(tab)activate(tab)},
 closeActive:function(){var tab=tabs.find(function(t){return t.id===activeId});if(tab&&!tab.root)closeTab(tab.id)},
 closeOthers:function(id){tabs.slice().forEach(function(tab){if(!tab.root&&tab.id!==id)closeTab(tab.id)})}
};
})();