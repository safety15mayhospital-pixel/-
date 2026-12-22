
(function(){
'use strict';
if(new URLSearchParams(location.search).has('afs-embedded'))return;
var api=window.AfsTabs;
var nav=document.querySelector('.mizan-sticky-nav');
if(!api||!nav)return;
var header=nav.querySelector('.afs-app-header');
var strip=nav.querySelector('.afs-tabs-strip');
var controls=nav.querySelector('.afs-browser-controls');
if(!header||!strip||!controls)return;
nav.insertBefore(strip,nav.firstChild);
nav.insertBefore(controls,strip.nextSibling);
nav.appendChild(header);
var extra=document.createElement('div');
extra.className='afs-hero-extra';
var slogan=document.createElement('div');slogan.className='afs-hero-slogan';slogan.textContent='شريكك الذكي في إدارة أعمالك';
var date=document.createElement('div');date.className='afs-hero-date';
function updateDate(){date.textContent=new Intl.DateTimeFormat('ar-EG',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date())}
updateDate();
extra.appendChild(slogan);extra.appendChild(date);header.appendChild(extra);

var toggle=document.createElement('button');
toggle.type='button';toggle.className='afs-sidebar-toggle';toggle.textContent='';toggle.setAttribute('aria-label','فتح القائمة');
header.appendChild(toggle);


function assistantSvgIcon(name){
 var paths={
  sparkles:'<path d="m12 3 1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6L12 3z"/><path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/>',
  search:'<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/>'
 };
 return '<svg class="afs-ui-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[name]||paths.search)+'</svg>';
}

var groups=[
 {title:'الرئيسية والإدارة اليومية',icon:'⌂',open:true,items:[
  ['لوحة الرئيسية','index.html','⌂','ok'],
  ['الإيرادات والمصروفات السريعة','index.html#entries','⇅','ok'],
  ['العملاء والموردون — سجل مبسط','index.html#parties','♙','ok'],
  ['التقارير الأولية للحركات','index.html#reports','▥','ok']
 ]},
 {title:'البيانات الأساسية',icon:'▦',items:[
  ['الأصناف والأسعار','operations.html#products','▦','ok'],
  ['العملاء والموردون','operations.html#parties','♙','ok'],
  ['إدارة المخازن','operations.html#warehouses','▣','ok'],
  ['دليل الحسابات','accounting.html#accounts','≡','ok']
 ]},
 {title:'المبيعات وخدمة العملاء',icon:'▤',items:[
  ['فواتير البيع والشراء','operations.html#doc','▤','ok'],
  ['عروض الأسعار','operations.html#quotations','▧','ok'],
  ['أوامر البيع','operations.html#quotations','🧾','ok'],
  ['سجل الفواتير والمستندات','operations.html#history','◷','ok'],
  ['مرتجعات البيع والشراء','operations.html#returns','↶','ok'],
  ['كشف حساب عميل / مورد','operations.html#statement','▥','ok'],
  ['سمارت CRM والمتابعات','operations.html#crm','♡','dev'],
  ['الرد الآلي والتكامل مع واتساب','','✉','off']
 ]},
 {title:'المشتريات والتوريد',icon:'🛒',items:[
  ['طلبات الشراء الداخلية','operations.html#purchaseReqRequester','📝','ok'],
  ['عروض أسعار الموردين','operations.html#purchaseQuoteSupplier','▧','ok'],
  ['مقارنة عروض الموردين','operations.html#purchaseQuoteComparison','⇄','ok'],
  ['أوامر الشراء','operations.html#purchaseOrderSupplier','🛒','ok'],
  ['استلام المشتريات الجزئي والكامل','operations.html#purchaseReceiptDate','📥','dev'],
  ['مطابقة فاتورة المورد مع الاستلام','operations.html#purchaseReceiptEditor','🧾','dev']
 ]},
 {title:'المخازن والجرد',icon:'▣',items:[
  ['أرصدة الأصناف والمخزون','operations.html#products','▦','ok'],
  ['إدارة المخازن','operations.html#warehouses','▣','ok'],
  ['تحويل المخزون بين المخازن','operations.html#transferSku','⇄','ok'],
  ['الجرد وتسوية المخزون','operations.html#countWarehouse','⚖','ok']
 ]},
 {title:'الخزينة والبنوك',icon:'▥',items:[
  ['سندات القبض والصرف','operations.html#vouchers','⇅','ok'],
  ['إدارة الخزائن والحسابات البنكية','operations.html#treasury','▣','ok'],
  ['التحويل بين الخزائن والبنوك','operations.html#treasuryTransferDate','⇄','ok']
 ]},
 {title:'الحسابات والتقارير المالية',icon:'📊',items:[
  ['قيود اليومية المزدوجة','accounting.html#journal','≡','ok'],
  ['دليل الحسابات','accounting.html#accounts','📚','ok'],
  ['ميزان المراجعة','accounting.html#balance','▥','ok'],
  ['الأستاذ العام','accounting.html#ledger','📖','ok'],
  ['كشف الحساب التفصيلي','accounting.html#statement','📄','ok'],
  ['قائمة الدخل','accounting.html#income','↗','ok'],
  ['قائمة المركز المالي','accounting.html#position','▤','ok'],
  ['مقارنة الفروع','accounting.html#branches','🏢','dev'],
  ['الأصول الثابتة والإهلاك','accounting.html#assets','🏗','dev'],
  ['الفاتورة الإلكترونية المصرية','','🧾','off'],
  ['إقرارات الضرائب والتأمينات القانونية','','⚖','off']
 ]},
 {title:'الكاشير ونقاط البيع',icon:'▣',items:[
  ['شاشة الكاشير','pos.html','▣','ok'],
  ['إدارة الوردية ودرج النقدية','pos.html#shiftStatus','◷','ok'],
  ['إضافة الأصناف والباركود','pos.html#barcode','▦','ok'],
  ['إتمام البيع وطباعة الإيصال','pos.html#checkout','🖨','ok'],
  ['سجل مبيعات الكاشير','pos.html#salesHistory','◷','ok'],
  ['التكامل المباشر مع طابعة حرارية ودرج نقدي','','🖨','dev']
 ]},
 {title:'التصنيع والإنتاج',icon:'⚙',items:[
  ['وصفات التصنيع والخامات','production.html#recipeName','🧪','ok'],
  ['أوامر الإنتاج','production.html#productionProduct','⚙','ok'],
  ['التكاليف الصناعية والأجور','production.html#factoryCostType','💰','ok'],
  ['تحميل التكلفة الصناعية على أمر الإنتاج','production.html#allocateOrder','⇧','dev'],
  ['مراحل التصنيع المتعددة ومراكز التكلفة','','🏭','off']
 ]},
 {title:'الموظفون والفروع',icon:'♙',items:[
  ['إدارة الموظفين','team.html#employees','♙','ok'],
  ['مصفوفة الأدوار المقترحة','team.html#matrix','🔐','ok'],
  ['تطبيق الصلاحيات كحاجز أمني','','🔒','off'],
  ['سجل تعديلات الموظفين','team.html#audit','◷','ok'],
  ['حسابات الموظفين السحابية','team.html#cloudStaffPanel','☁','dev'],
  ['إدارة فروع الشركة','team.html#cloudBranches','🏢','dev'],
  ['الحضور والانصراف والإجازات','accounting.html#hr','◷','dev'],
  ['الرواتب ومسيرات الأجور','accounting.html#payrollMonth','💵','dev']
 ]},
 {title:'الإعدادات والنسخ والمساعدة',icon:'⚙',items:[
  ['النسخ الاحتياطي والاستعادة','operations.html#backupPanel','💾','ok'],
  ['إعدادات المزامنة السحابية','index.html','☁','dev'],
  ['كل أقسام البرنامج','modules.html','▦','ok'],
  ['دليل التشغيل والعمل','guide.html','؟','ok']
 ]}
];
function sidebarSvgIcon(label){
 var title=String(label||'');
 var kind='grid';
 if(/الرئيسية/.test(title))kind='home';
 else if(/موظف|الموظفون|الفريق|الفروع|الحضور|الرواتب|عميل|الموردون|CRM|العملاء/.test(title))kind='users';
 else if(/مخزن|المخازن|المخزون|الجرد|الأصناف|الباركود/.test(title))kind='warehouse';
 else if(/فاتورة|المبيعات|المشتريات|المرتجعات|عروض الأسعار|أوامر البيع|أوامر الشراء|الاستلام/.test(title))kind='receipt';
 else if(/قيود|الحسابات|المحاسبة|ميزان|الأستاذ|كشف الحساب|قائمة الدخل|المركز المالي|الأصول الثابتة/.test(title))kind='calculator';
 else if(/الخزينة|البنوك|القبض|الصرف|الكاشير|نقاط البيع|الوردية/.test(title))kind='wallet';
 else if(/التصنيع|الإنتاج|الوصفات|الخامات|التكاليف الصناعية/.test(title))kind='factory';
 else if(/التقارير|المقارنة/.test(title))kind='chart';
 else if(/الدليل|المساعدة/.test(title))kind='book';
 else if(/النسخ|الإعدادات|المزامنة|النسخ الاحتياطي/.test(title))kind='settings';
 var paths={
  home:'<path d="m3 10 9-7 9 7"/><path d="M5 9v12h14V9M9 21v-7h6v7"/>',
  users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  warehouse:'<path d="m3 8 9-5 9 5v12H3z"/><path d="M3 8h18M8 12h3v4H8zM14 12h3v4h-3z"/>',
  receipt:'<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  calculator:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 12h2m4 0h2M8 16h2m4 0h2"/>',
  wallet:'<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v16H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3"/><path d="M3 8h17M15 13h5"/><circle cx="15" cy="13" r=".8"/>',
  factory:'<path d="M3 21V10l6 3V9l6 4V6h3v15z"/><path d="M7 17h2m3 0h2m3 0h1M15 3h4"/>',
  chart:'<path d="M4 20V4M4 20h17"/><path d="m7 15 4-4 3 2 5-7"/>',
  book:'<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v18H6.5A2.5 2.5 0 0 1 4 17.5z"/><path d="M4 16a3 3 0 0 1 3-3h13M8 6h8M8 9h8"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.8 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.8-1l-1.7.6-1.4-2.4L7 15a8 8 0 0 1 0-2l-1.3-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.8-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.8 1l1.7-.6 1.4 2.4L19 13a8 8 0 0 1 .4 2z"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'
 };
 return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[kind]+'</svg>';
}
var sidebar=document.createElement('aside');sidebar.className='afs-app-sidebar';sidebar.setAttribute('aria-label','القائمة الرئيسية');
var brand=document.createElement('div');brand.className='afs-sidebar-brand';
var logo=document.createElement('img');logo.src='brand-mark.svg';logo.alt='شعار الفتح سمارت';
var brandName=document.createElement('strong');brandName.textContent='الفتح سمارت';
var brandSub=document.createElement('small');brandSub.textContent='AI • إدارة أعمالك بذكاء';
brand.appendChild(logo);brand.appendChild(brandName);brand.appendChild(brandSub);sidebar.appendChild(brand);
var statusLegend=document.createElement('div');statusLegend.className='afs-sidebar-legend';statusLegend.setAttribute('aria-label','دليل حالة الأقسام');
[['ok','شغال'],['dev','تحت التطوير'],['off','مش شغال']].forEach(function(entry){
 var key=document.createElement('span');key.className='afs-sidebar-legend-item is-'+entry[0];
 var dot=document.createElement('i');dot.setAttribute('aria-hidden','true');
 var label=document.createElement('small');label.textContent=entry[1];
 key.appendChild(dot);key.appendChild(label);statusLegend.appendChild(key);
});
sidebar.appendChild(statusLegend);
groups.forEach(function(group,index){
 var section=document.createElement('section');
 section.className='afs-sidebar-group'+(group.open?' is-open':'');
 var listId='afs-sidebar-branch-'+index;
 var heading=document.createElement('button');
 heading.type='button';heading.className='afs-sidebar-link afs-sidebar-group-toggle';
 heading.setAttribute('aria-expanded',group.open?'true':'false');
 heading.setAttribute('aria-controls',listId);
 heading.setAttribute('data-branch-toggle','');
 var icon=document.createElement('span');icon.className='afs-sidebar-icon';icon.setAttribute('aria-hidden','true');icon.innerHTML=sidebarSvgIcon(group.title);
 var label=document.createElement('span');label.className='afs-sidebar-group-label';label.textContent=group.title;
 var chevron=document.createElement('span');chevron.className='afs-sidebar-chevron';chevron.setAttribute('aria-hidden','true');chevron.textContent='';
 heading.appendChild(icon);heading.appendChild(label);heading.appendChild(chevron);
 var list=document.createElement('nav');list.className='afs-sidebar-nav afs-sidebar-children';list.id=listId;
 list.setAttribute('aria-label',group.title);
 group.items.forEach(function(item){
  var itemStatus=item[3]||'ok';
  var statusMeta={ok:{label:'شغال',title:'يعمل حاليًا'},dev:{label:'تحت التطوير',title:'متاح جزئيًا أو يحتاج استكمالًا'},off:{label:'مش شغال',title:'غير متاح حاليًا'}};
  var button=document.createElement('button');button.type='button';button.className='afs-sidebar-link afs-sidebar-item is-'+itemStatus;
  if(item[1])button.dataset.href=item[1];else{button.disabled=true;button.setAttribute('aria-disabled','true');button.classList.add('is-unavailable')}
  button.dataset.navname=item[0];button.dataset.status=itemStatus;
  button.title=item[0]+' — '+statusMeta[itemStatus].title+(item[1]?'':' — لا توجد صفحة تشغيلية لهذا العنصر');
  var itemIcon=document.createElement('span');itemIcon.className='afs-sidebar-icon';itemIcon.setAttribute('aria-hidden','true');itemIcon.innerHTML=sidebarSvgIcon(item[0]);
  var itemLabel=document.createElement('span');itemLabel.className='afs-sidebar-item-label';itemLabel.textContent=item[0];
  var statusLabel=document.createElement('span');statusLabel.className='afs-nav-status is-'+itemStatus;statusLabel.textContent=statusMeta[itemStatus].label;
  button.appendChild(itemIcon);button.appendChild(itemLabel);button.appendChild(statusLabel);list.appendChild(button);
 });
 heading.addEventListener('click',function(){
  if(section.classList.contains('is-open')){
   section.classList.remove('is-open');
   heading.setAttribute('aria-expanded','false');
   return;
  }
  closeSidebarBranches();
  section.classList.add('is-open');
  heading.setAttribute('aria-expanded','true');
 });
 section.appendChild(heading);section.appendChild(list);sidebar.appendChild(section);
});
function closeSidebarBranches(){
 sidebar.querySelectorAll('.afs-sidebar-group').forEach(function(group){
  group.classList.remove('is-open');
  var button=group.querySelector('[data-branch-toggle]');
  if(button)button.setAttribute('aria-expanded','false');
 });
}
function closeCloudPanel(doc){
 var panel=doc&&doc.getElementById('hesabatakCloudPanel');
 var overlay=doc&&doc.getElementById('afs-cloud-modal-overlay');
 if(panel)panel.classList.remove('afs-cloud-modal-open');
 if(overlay)overlay.style.display='none';
}
function showCloudPanel(doc){
 if(!doc)return false;
 var panel=doc.getElementById('hesabatakCloudPanel');
 if(!panel)return false;
 var overlay=doc.getElementById('afs-cloud-modal-overlay');
 if(!overlay){
  overlay=doc.createElement('div');
  overlay.id='afs-cloud-modal-overlay';
  overlay.className='afs-cloud-modal-overlay';
  overlay.addEventListener('click',function(event){
   if(event.target===overlay)closeCloudPanel(doc);
  });
  doc.body.appendChild(overlay);
 }
 overlay.style.display='flex';
 if(panel.parentNode!==overlay)overlay.appendChild(panel);
 panel.classList.add('afs-cloud-modal-open');
 panel.style.width='min(920px, calc(100% - 20px))';
 panel.style.maxWidth='920px';
 panel.style.maxHeight='86vh';
 panel.style.overflow='auto';
 panel.style.margin='0';
 panel.style.padding='0';
 panel.style.fontFamily='"Alexandria","IBM Plex Sans Arabic",Tahoma,Arial,sans-serif';
 var inner=panel.firstElementChild;
 if(inner){
  inner.style.maxHeight='86vh';
  inner.style.overflow='auto';
  inner.style.borderRadius='14px';
 }
 var heading=inner&&inner.firstElementChild;
 if(heading&&!heading.querySelector('.afs-cloud-modal-close')){
  var close=document.createElement('button');
  close.type='button';
  close.className='afs-cloud-modal-close';
  close.textContent='×';
  close.setAttribute('aria-label','إغلاق إعدادات المزامنة');
  close.addEventListener('click',function(){closeCloudPanel(doc)});
  heading.appendChild(close);
 }
 return true;
}
function openCloudSettings(){
 document.body.classList.remove('afs-mobile-menu-open');
 var active=api.active();
 var activeDoc=active&&active.frame?active.frame.contentDocument:document;
 if(showCloudPanel(activeDoc))return;
 var url=new URL('index.html',location.href).href;
 var opened=api.open(url)||api.active();
 if(!opened)return;
 if(opened.root){showCloudPanel(document);return;}
 if(opened.frame){
  var frame=opened.frame;
  var tryOpen=function(){
   try{
    if(showCloudPanel(frame.contentDocument))frame.removeEventListener('load',tryOpen);
   }catch(_){}
  };
  frame.addEventListener('load',tryOpen);
  tryOpen();
 }
}
var footer=document.createElement('div');footer.className='afs-sidebar-footer';
var cloudSettings=document.createElement('button');cloudSettings.type='button';
cloudSettings.textContent='إعدادات المزامنة';
cloudSettings.addEventListener('click',openCloudSettings);
var guide=document.createElement('button');guide.type='button';guide.textContent='المساعدة ودليل التشغيل';
guide.addEventListener('click',function(){api.open(new URL('guide.html',location.href).href);document.body.classList.remove('afs-mobile-menu-open')});
var status=document.createElement('div');status.className='afs-sidebar-status';status.textContent='نسخة تشغيل الويب';
footer.appendChild(cloudSettings);footer.appendChild(guide);footer.appendChild(status);sidebar.appendChild(footer);
var overlay=document.createElement('div');overlay.className='afs-sidebar-overlay';
overlay.addEventListener('click',function(){document.body.classList.remove('afs-mobile-menu-open')});
document.body.appendChild(overlay);document.body.appendChild(sidebar);
document.documentElement.classList.add('afs-has-sidebar');
toggle.addEventListener('click',function(){document.body.classList.toggle('afs-mobile-menu-open')});
sidebar.addEventListener('click',function(event){
 var item=event.target.closest('[data-href]');if(!item)return;
 api.open(new URL(item.dataset.href,location.href).href);

});
function markActive(tab,expandBranch){
  if(!tab)return;
  var u;try{u=new URL(tab.url,location.href)}catch(_){return}
  sidebar.querySelectorAll('[data-href]').forEach(function(button){
   var target=new URL(button.dataset.href,location.href);
   var active=target.pathname===u.pathname && (!target.hash||target.hash===u.hash);
   button.classList.toggle('active',active);
   if(active&&expandBranch){
    var branch=button.closest('.afs-sidebar-group');
    if(branch){
     closeSidebarBranches();
     branch.classList.add('is-open');
     var branchToggle=branch.querySelector('[data-branch-toggle]');
     if(branchToggle)branchToggle.setAttribute('aria-expanded','true');
    }
   }
  });
 }
 window.addEventListener('afs-tabs-change',function(event){
  var tab=event.detail&&event.detail.tab;
  if(tab)markActive(tab,false);
 });
 markActive(api.active(),true);

function syncApplicationShellHeight(){
 var height=Math.ceil(nav.getBoundingClientRect().height);
 if(!height)return;
 document.documentElement.style.setProperty('--afs-header-height',height+'px');
 document.documentElement.style.scrollPaddingTop=(height+10)+'px';
}
syncApplicationShellHeight();
window.addEventListener('resize',syncApplicationShellHeight,{passive:true});
if(typeof ResizeObserver==='function'){
 var shellResizeObserver=new ResizeObserver(syncApplicationShellHeight);
 shellResizeObserver.observe(nav);
}
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(syncApplicationShellHeight).catch(function(){});


 /* Add live dashboard visuals using the posted accounting ledger, not sample figures. */
var home=document.getElementById('home');
if(home){
 var grid=document.createElement('section');grid.className='afs-dashboard-grid';
 var chart=document.createElement('div');chart.className='afs-dashboard-panel';
 chart.innerHTML='<h2>أداء المبيعات خلال آخر 12 شهر</h2><div class="afs-panel-subtitle">من القيود المحاسبية المرحلة فقط</div><div class="afs-sales-chart" id="afsSalesChart"></div>';
 var assistant=document.createElement('div');assistant.className='afs-dashboard-panel afs-assistant-panel';
 assistant.innerHTML=
  '<div class="afs-assistant-heading"><div class="afs-assistant-orb" aria-hidden="true">'+assistantSvgIcon('sparkles')+'</div><div><h2>المساعد الذكي</h2><small>وصول سريع لأقسام وبيانات البرنامج</small></div></div>'+
  '<div class="afs-assistant-message">أهلاً بك في الفتح سمارت 👋<br>اكتب اسم القسم أو العملية التي تريد الوصول إليها.</div>'+
  '<form class="afs-assistant-form"><input type="text" placeholder="مثال: فاتورة بيع، عميل، المخزون..." aria-label="بحث سريع"><button type="submit" aria-label="بحث">'+assistantSvgIcon('search')+'</button></form>'+
  '<div class="afs-assistant-shortcuts">'+
   '<button type="button" data-quick="operations.html#doc">فاتورة جديدة</button>'+
   '<button type="button" data-quick="operations.html#parties">بحث عن عميل</button>'+
   '<button type="button" data-quick="operations.html#products">حالة المخزون</button>'+
   '<button type="button" data-quick="accounting.html#balance">عرض التقارير</button>'+
  '</div>';
 grid.appendChild(chart);grid.appendChild(assistant);
 var metricGrid=home.querySelector('.grid');
 if(metricGrid)metricGrid.insertAdjacentElement('afterend',grid);else home.prepend(grid);

 var form=assistant.querySelector('form'),input=form.querySelector('input');
 function runSearch(query){
  var q=normalize(query);
  if(!q)return;
  var routes=[
   ['العملاء','عميل العملاء العميل العملاء والموردون customer','operations.html#parties'],
   ['الموردون','مورد الموردين الموردون','operations.html#parties'],
   ['الفواتير','فاتورة الفواتير مبيعات بيع شراء مشتريات','operations.html#doc'],
   ['المخزون','مخزون المخزون اصناف صنف اسعار','operations.html#products'],
   ['التقارير','تقارير تقرير ميزان مراجعة','accounting.html#balance'],
   ['الأرباح','ارباح الربح الدخل قائمة الدخل','accounting.html#income'],
   ['القيود','قيد قيود اليومية محاسبة','accounting.html#journal'],
   ['الكاشير','كاشير نقاط البيع','pos.html'],
   ['التصنيع','تصنيع انتاج انتاج','production.html'],
   ['الموظفون','موظفين موظفون صلاحيات','team.html'],
   ['المساعدة','مساعدة دليل تشغيل','guide.html']
  ];
  var best=null,bestScore=0;
  routes.forEach(function(route){
   var words=normalize(route[0]+' '+route[1]).split(' ');
   var score=0;if(normalize(route[0])===q)score+=10;
   words.forEach(function(word){if(word&&q.indexOf(word)>=0)score+=2});
   if(score>bestScore){best=route;bestScore=score}
  });
  if(best&&bestScore>0){api.open(new URL(best[2],location.href).href);return}
  /* Fall back to the unified top search so the user gets its suggestions. */
  var topInput=document.querySelector('.afs-smart-omnibox input');
  if(topInput){topInput.value=query;topInput.dispatchEvent(new Event('input',{bubbles:true}));topInput.focus()}
 }
 function normalize(text){
  return String(text||'').normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/\s+/g,' ').trim();
 }
 form.addEventListener('submit',function(event){event.preventDefault();runSearch(input.value)});
 assistant.querySelectorAll('[data-quick]').forEach(function(button){
  button.addEventListener('click',function(){api.open(new URL(button.dataset.quick,location.href).href)});
 });

 function renderSalesChart(){
  var host=document.getElementById('afsSalesChart');if(!host)return;
  var ledger;
  try{ledger=JSON.parse(localStorage.getItem('hesabatak_double_entry_v1')||'null')}catch(_){}
  if(!ledger||!Array.isArray(ledger.accounts)||!Array.isArray(ledger.entries)){
   host.innerHTML='<div class="afs-chart-empty">ستظهر حركة المبيعات هنا بعد ترحيل فواتير وقيود محاسبية.</div>';return;
  }
  var accounts=new Map(ledger.accounts.map(function(account){return [String(account.code),account]}));
  var months=[],now=new Date();
  for(var i=11;i>=0;i--){
   var d=new Date(now.getFullYear(),now.getMonth()-i,1);
   months.push({key:d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'),label:new Intl.DateTimeFormat('ar-EG',{month:'short'}).format(d),value:0});
  }
  var lookup=new Map(months.map(function(m){return [m.key,m]}));
  ledger.entries.forEach(function(entry){
   if(!entry||entry.status!=='posted'||!/^\d{4}-\d{2}/.test(String(entry.date||'')))return;
   var month=lookup.get(String(entry.date).slice(0,7));if(!month)return;
   (Array.isArray(entry.lines)?entry.lines:[]).forEach(function(line){
    var account=accounts.get(String(line.accountCode));
    if(account&&account.type==='revenue')month.value+=((Number(line.creditMinor)||0)-(Number(line.debitMinor)||0))/100;
   });
  });
  var max=Math.max.apply(null,months.map(function(m){return m.value}))||0;
  var scale=document.createElement('div');scale.className='afs-chart-scale';
  scale.innerHTML='<span>'+moneyLabel(max)+'</span><span>'+moneyLabel(max/2)+'</span><span>0</span>';
  var columns=document.createElement('div');columns.className='afs-chart-months';
  months.forEach(function(month){
   var column=document.createElement('div');column.className='afs-chart-month';
   var track=document.createElement('div');track.className='afs-chart-track';
   var bar=document.createElement('div');bar.className='afs-chart-bar';
   bar.style.height=(max>0?Math.max(2,month.value/max*100):2)+'%';
   bar.title=month.label+': '+moneyLabel(month.value);
   track.appendChild(bar);
   var label=document.createElement('small');label.textContent=month.label;
   column.appendChild(track);column.appendChild(label);columns.appendChild(column);
  });
  if(max===0){host.innerHTML='<div class="afs-chart-empty">لا توجد مبيعات مرحلة في آخر 12 شهرًا حتى الآن.</div>';return}
  host.innerHTML='';host.appendChild(scale);host.appendChild(columns);
 }
 function moneyLabel(value){return new Intl.NumberFormat('ar-EG',{maximumFractionDigits:0}).format(value||0)}
 renderSalesChart();
 window.addEventListener('storage',function(e){if(e.key==='hesabatak_double_entry_v1')renderSalesChart()});
 window.addEventListener('hesabatak:cloud-snapshot-updated',renderSalesChart);
}

/* Simple navigation polish: current page, active tab and click feedback. */
document.addEventListener('click',function(event){
 var target=event.target.closest('a[href]');
 if(target&&target.href&&target.origin===location.origin&&/\.html?$/i.test(target.pathname)){
  target.classList.add('afs-navigation-clicked');
 }
},true);
})();
