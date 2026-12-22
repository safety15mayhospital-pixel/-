(()=>{'use strict';
const host=document.getElementById('cloudStaffPanel');if(!host)return;
const panel=document.createElement('section');panel.className='panel';panel.id='cloudModulePermissions';
panel.innerHTML='<h3>إدارة المستخدمين وصلاحيات الوحدات</h3><p class="muted">أنشئ حساب الموظف من القسم السابق، ثم اختره هنا وحدد صلاحياته. يتم التحقق من الصلاحيات على الخادم، وليس بمجرد إخفاء الروابط.</p><div class="grid"><div class="field"><label for="modulePermissionEmployee">الموظف</label><select id="modulePermissionEmployee"><option value="">حمّل قائمة الموظفين أولًا</option></select></div><div class="field"><label for="modulePermissionPreset">نموذج صلاحيات جاهز</label><select id="modulePermissionPreset"><option value="">صلاحيات مخصصة / دون تطبيق نموذج</option><option value="admin">مدير تشغيل — جميع الوحدات</option><option value="accountant">محاسب — الحسابات والمبيعات والمشتريات</option><option value="inventory">مسؤول مخازن — المخزون والمشتريات والتصنيع</option><option value="sales">مبيعات — العملاء والمبيعات والمخزون للقراءة</option><option value="cashier">كاشير — نقاط البيع فقط</option><option value="viewer">مشاهدة فقط — كل الوحدات</option></select></div></div><div class="row" style="margin:10px 0"><button type="button" id="modulePermissionRefresh">تحديث الموظفين</button><button type="button" id="modulePermissionApply">تطبيق النموذج على الشاشة</button><button type="button" class="primary" id="modulePermissionSave">حفظ الصلاحيات</button><span class="muted" id="modulePermissionStatus" role="status">سجّل دخول مالك الشركة ثم حدّث القائمة.</span></div><div style="overflow:auto"><table><thead><tr><th>الوحدة</th><th>قراءة</th><th>تعديل</th></tr></thead><tbody id="modulePermissionRows"></tbody></table></div>';
host.insertAdjacentElement('afterend',panel);
const $=id=>document.getElementById(id),modules=[['accounting','المحاسبة'],['parties','العملاء والموردون'],['sales','المبيعات'],['purchases','المشتريات'],['inventory','المخازن'],['treasury','الخزينة والبنوك'],['production','التصنيع والإنتاج'],['pos','نقاط البيع'],['reports','التقارير']];
const status=value=>{$('modulePermissionStatus').textContent=value},accessToken=()=>sessionStorage.getItem('hesabatak_cloud_token_v1')||'';
function api(){const input=$('cloudStaffApi'),base=globalThis.HesabatakCloudApiBase?.normalize(input?.value||'');if(!base)throw Error('أدخل رابط خدمة سحابة صالحًا عبر HTTPS.');return base}
async function request(path,method='GET',body){
 const base=api(),token=accessToken();if(!token)throw Error('سجّل دخول مالك الشركة أولًا.');
 const response=await fetch(base+path,{method,credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},...(body?{body:JSON.stringify(body)}:{})});
 const data=await response.json().catch(()=>({error:'استجابة غير مفهومة من الخادم.'}));if(!response.ok)throw Error(data.error||'تعذر تنفيذ العملية.');return data;
}
function render(permissions){
 const body=$('modulePermissionRows');body.replaceChildren();
 for(const [key,label] of modules){
  const row=document.createElement('tr'),name=document.createElement('td');name.textContent=label;row.appendChild(name);
  const current=permissions?.[key]||{read:false,write:false};
  for(const kind of ['read','write']){
   const cell=document.createElement('td'),input=document.createElement('input');input.type='checkbox';input.checked=!!current[kind];input.dataset.module=key;input.dataset.permission=kind;
   if(kind==='write')input.disabled=!current.read||key==='reports';
   input.addEventListener('change',()=>{if(kind==='read'){const write=body.querySelector('input[data-module="'+key+'"][data-permission="write"]');if(!input.checked&&write){write.checked=false;write.disabled=true}else if(write)write.disabled=key==='reports'}});
   cell.appendChild(input);row.appendChild(cell);
  }body.appendChild(row);
 }
}
async function loadPermissions(){
 const userId=$('modulePermissionEmployee').value;if(!userId)return;
 status('جارٍ تحميل الصلاحيات...');
 try{const data=await request('/api/users/'+encodeURIComponent(userId)+'/permissions');render(data.permissions);status('تم تحميل صلاحيات الموظف.')}catch(error){status(error.message)}
}
async function refreshEmployees(){
 status('جارٍ تحميل الموظفين...');
 try{
  const data=await request('/api/users'),select=$('modulePermissionEmployee');select.replaceChildren();
  const employees=(data.users||[]).filter(user=>user.role!=='owner');
  if(!employees.length){const option=document.createElement('option');option.value='';option.textContent='لا يوجد موظفون';select.appendChild(option);render({});status('لا يوجد موظفون سحابيون لإسناد الصلاحيات.');return}
  for(const user of employees){const option=document.createElement('option');option.value=user.id;option.textContent=user.email+' — '+user.role+(user.is_active?'':' (موقوف)');select.appendChild(option)}
  await loadPermissions();
 }catch(error){status(error.message)}
}
const permissionPresets={
 admin:{accounting:[1,1],parties:[1,1],sales:[1,1],purchases:[1,1],inventory:[1,1],treasury:[1,1],production:[1,1],pos:[1,1],reports:[1,0]},
 accountant:{accounting:[1,1],parties:[1,1],sales:[1,1],purchases:[1,1],inventory:[1,0],treasury:[1,1],production:[1,0],pos:[1,0],reports:[1,0]},
 inventory:{accounting:[0,0],parties:[1,0],sales:[1,0],purchases:[1,1],inventory:[1,1],treasury:[0,0],production:[1,1],pos:[0,0],reports:[1,0]},
 sales:{accounting:[0,0],parties:[1,1],sales:[1,1],purchases:[0,0],inventory:[1,0],treasury:[0,0],production:[0,0],pos:[0,0],reports:[1,0]},
 cashier:{accounting:[0,0],parties:[0,0],sales:[0,0],purchases:[0,0],inventory:[0,0],treasury:[0,0],production:[0,0],pos:[1,1],reports:[0,0]},
 viewer:{accounting:[1,0],parties:[1,0],sales:[1,0],purchases:[1,0],inventory:[1,0],treasury:[1,0],production:[1,0],pos:[1,0],reports:[1,0]}
};
function applyPreset(){
 const key=$('modulePermissionPreset').value,preset=permissionPresets[key];
 if(!preset){status('اختر نموذج صلاحيات أولًا.');return}
 for(const [module] of modules){
  const read=$('modulePermissionRows').querySelector('input[data-module="'+module+'"][data-permission="read"]');
  const write=$('modulePermissionRows').querySelector('input[data-module="'+module+'"][data-permission="write"]');
  if(!read||!write)continue;
  read.checked=!!preset[module]?.[0];write.checked=!!preset[module]?.[1];write.disabled=!read.checked||module==='reports';
 }
 status('تم تطبيق النموذج على الشاشة فقط. اضغط «حفظ الصلاحيات» لاعتماده على الخادم.');
}
async function savePermissions(){
 const userId=$('modulePermissionEmployee').value;if(!userId)return status('اختر موظفًا أولًا.');
 const permissions={};
 for(const [key] of modules){const read=!!$('modulePermissionRows').querySelector('input[data-module="'+key+'"][data-permission="read"]')?.checked;const write=!!$('modulePermissionRows').querySelector('input[data-module="'+key+'"][data-permission="write"]')?.checked;permissions[key]={read:read||write,write}}
 status('جارٍ حفظ الصلاحيات...');
 try{await request('/api/users/'+encodeURIComponent(userId)+'/permissions','PUT',{permissions});status('تم حفظ الصلاحيات على الخادم.')}catch(error){status(error.message)}
}
$('modulePermissionRefresh').addEventListener('click',refreshEmployees);
$('modulePermissionApply').addEventListener('click',applyPreset);
$('modulePermissionEmployee').addEventListener('change',loadPermissions);
$('modulePermissionSave').addEventListener('click',savePermissions);
$('cloudStaffLogout')?.addEventListener('click',()=>{render({});$('modulePermissionEmployee').replaceChildren();status('تم تسجيل الخروج. الصلاحيات المحفوظة لم تتغير.')});
})();