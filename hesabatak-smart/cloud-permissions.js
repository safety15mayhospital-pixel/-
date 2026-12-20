(()=>{'use strict';
const host=document.getElementById('cloudStaffPanel');if(!host)return;
const panel=document.createElement('section');panel.className='panel';panel.id='cloudModulePermissions';
panel.innerHTML='<h3>صلاحيات الوحدات السحابية</h3><p class="muted">الصلاحيات تُفحص على الخادم. كل موظف يبدأ بلا صلاحية، والتعديل يتطلب القراءة أيضًا.</p><div class="grid"><div class="field"><label for="modulePermissionEmployee">الموظف</label><select id="modulePermissionEmployee"><option value="">حمّل قائمة الموظفين أولًا</option></select></div></div><div class="row" style="margin:10px 0"><button type="button" id="modulePermissionRefresh">تحديث الموظفين</button><button type="button" class="primary" id="modulePermissionSave">حفظ الصلاحيات</button><span class="muted" id="modulePermissionStatus" role="status">سجّل دخول مالك الشركة ثم حدّث القائمة.</span></div><div style="overflow:auto"><table><thead><tr><th>الوحدة</th><th>قراءة</th><th>تعديل</th></tr></thead><tbody id="modulePermissionRows"></tbody></table></div>';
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
async function savePermissions(){
 const userId=$('modulePermissionEmployee').value;if(!userId)return status('اختر موظفًا أولًا.');
 const permissions={};
 for(const [key] of modules){const read=!!$('modulePermissionRows').querySelector('input[data-module="'+key+'"][data-permission="read"]')?.checked;const write=!!$('modulePermissionRows').querySelector('input[data-module="'+key+'"][data-permission="write"]')?.checked;permissions[key]={read:read||write,write}}
 status('جارٍ حفظ الصلاحيات...');
 try{await request('/api/users/'+encodeURIComponent(userId)+'/permissions','PUT',{permissions});status('تم حفظ الصلاحيات على الخادم.')}catch(error){status(error.message)}
}
$('modulePermissionRefresh').addEventListener('click',refreshEmployees);
$('modulePermissionEmployee').addEventListener('change',loadPermissions);
$('modulePermissionSave').addEventListener('click',savePermissions);
$('cloudStaffLogout')?.addEventListener('click',()=>{render({});$('modulePermissionEmployee').replaceChildren();status('تم تسجيل الخروج. الصلاحيات المحفوظة لم تتغير.')});
})();