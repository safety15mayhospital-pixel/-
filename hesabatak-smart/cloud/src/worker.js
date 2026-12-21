import { splitLegacyLedger } from "../../module-data.mjs";
function isPrivateIPv4(host){const parts=String(host||"").split(".");if(parts.length!==4||parts.some(part=>!/^[0-9]{1,3}$/.test(part)||Number(part)>255))return false;const [a,b]=parts.map(Number);return a===10||(a===192&&b===168)||(a===172&&b>=16&&b<=31)}
const allowedOrigin=origin=>{
 if(!origin||origin==="https://safety15mayhospital-pixel.github.io")return true;
 try{
  const url=new URL(origin),host=url.hostname;
  if((url.protocol==="http:"||url.protocol==="https:")&&["localhost","127.0.0.1","[::1]"].includes(host))return true;
  return url.protocol==="http:"&&url.port==="8080"&&isPrivateIPv4(host);
 }catch{return false}
};
const corsHeaders=req=>({"Access-Control-Allow-Origin":req.headers.get("Origin")||"https://safety15mayhospital-pixel.github.io","Vary":"Origin","Access-Control-Allow-Methods":"GET,POST,PUT,PATCH,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization","Access-Control-Max-Age":"86400"});
const json=(data,status=200,req)=>new Response(JSON.stringify(data),{status,headers:{...corsHeaders(req||new Request("https://localhost")),"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const b64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
const unb64u=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
const enc=new TextEncoder();
async function passwordHash(password,salt){const key=await crypto.subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveBits"]);const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:210000,hash:"SHA-256"},key,256);return b64u(bits)}
const DUMMY_LOGIN_SALT=new Uint8Array(16);
function constantTimeTextEqual(left,right){
 const a=enc.encode(typeof left==="string"?left:""),b=enc.encode(typeof right==="string"?right:"");
 let difference=a.length^b.length;
 const length=Math.max(a.length,b.length);
 for(let i=0;i<length;i++)difference|=(a[i]||0)^(b[i]||0);
 return difference===0;
}
export async function verifyLoginPassword(password,user,passwordHasher=passwordHash){
 const salt=user?unb64u(user.password_salt):DUMMY_LOGIN_SALT;
 const digest=await passwordHasher(password,salt);
 return Boolean(user)&&constantTimeTextEqual(digest,user.password_hash);
}

async function authRateLimitKey(secret,scope,identifier){
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const signature=await crypto.subtle.sign("HMAC",key,enc.encode(scope+String.fromCharCode(0)+identifier));
 return b64u(signature);
}
export async function consumeAuthRateLimit(env,scope,identifier,limit,windowMs,nowMs=Date.now()){
 if(!env?.DB||typeof env.SESSION_SECRET!=="string"||!env.SESSION_SECRET)throw new Error("Authentication rate limiting is not configured.");
 if(typeof scope!=="string"||!scope||scope.length>64||typeof identifier!=="string"||!identifier||identifier.length>512||!Number.isSafeInteger(limit)||limit<1||!Number.isSafeInteger(windowMs)||windowMs<1||!Number.isSafeInteger(nowMs)||nowMs<0)throw new TypeError("Invalid authentication rate-limit input.");
 const bucketKey=await authRateLimitKey(env.SESSION_SECRET,scope,identifier),resetBefore=nowMs-windowMs;
 const row=await env.DB.prepare("INSERT INTO auth_rate_limits(bucket_key,window_started_at,attempts) VALUES(?,?,1) ON CONFLICT(bucket_key) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.window_started_at<=? THEN 1 ELSE auth_rate_limits.attempts+1 END,window_started_at=CASE WHEN auth_rate_limits.window_started_at<=? THEN ? ELSE auth_rate_limits.window_started_at END RETURNING attempts,window_started_at").bind(bucketKey,nowMs,resetBefore,resetBefore,nowMs).first();
 if(!row||!Number.isSafeInteger(Number(row.attempts))||!Number.isSafeInteger(Number(row.window_started_at)))throw new Error("Authentication rate-limit storage is unavailable.");
 const attempts=Number(row.attempts),windowStartedAt=Number(row.window_started_at);
 return {allowed:attempts<=limit,attempts,retryAfterMs:Math.max(0,windowStartedAt+windowMs-nowMs)};
}
async function clearAuthRateLimit(env,scope,identifier){
 const bucketKey=await authRateLimitKey(env.SESSION_SECRET,scope,identifier);
 await env.DB.prepare("DELETE FROM auth_rate_limits WHERE bucket_key=?").bind(bucketKey).run();
}
async function checkAuthRateLimits(env,checks,nowMs=Date.now()){
 await env.DB.prepare("DELETE FROM auth_rate_limits WHERE window_started_at<?").bind(nowMs-86_400_000).run();
 for(const check of checks){
  const result=await consumeAuthRateLimit(env,check.scope,check.identifier,check.limit,check.windowMs,nowMs);
  if(!result.allowed)return result;
 }
 return {allowed:true,attempts:0,retryAfterMs:0};
}

async function sign(payload,secret){const header=b64u(enc.encode(JSON.stringify({alg:"HS256",typ:"JWT"}))),body=b64u(enc.encode(JSON.stringify(payload))),data=header+"."+body,key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]),sig=await crypto.subtle.sign("HMAC",key,enc.encode(data));return data+"."+b64u(sig)}
async function verify(token,secret){
 try{
  if(typeof token!=="string"||token.length>8192)return null;
  const parts=token.split(".");
  if(parts.length!==3||parts.some(part=>!part||!/^[A-Za-z0-9_-]+$/.test(part)))return null;
  const [h,p,s]=parts;
  const header=JSON.parse(new TextDecoder().decode(unb64u(h)));
  if(!header||typeof header!=="object"||Array.isArray(header)||header.alg!=="HS256"||header.typ!=="JWT")return null;
  const data=h+"."+p,key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]),ok=await crypto.subtle.verify("HMAC",key,unb64u(s),enc.encode(data));
  if(!ok)return null;
  const claims=JSON.parse(new TextDecoder().decode(unb64u(p)));
  if(!claims||typeof claims!=="object"||Array.isArray(claims)||typeof claims.sub!=="string"||!claims.sub||claims.sub.length>128||typeof claims.tenant!=="string"||!claims.tenant||claims.tenant.length>128||!Number.isSafeInteger(claims.exp)||claims.exp<=Date.now()/1000)return null;
  return claims;
 }catch{return null}
}
async function auth(req,env){
 const t=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");if(!t)return null;
 const claims=await verify(t,env.SESSION_SECRET);
 if(!claims||typeof claims.sub!=="string"||typeof claims.tenant!=="string")return null;
 const user=await env.DB.prepare("SELECT tenant_id,role,is_active FROM users WHERE id=?").bind(claims.sub).first();
 if(!user||user.tenant_id!==claims.tenant||Number(user.is_active)!==1)return null;
 if(typeof claims.device==="string"){
  const device=await env.DB.prepare("SELECT status,last_seen_at FROM tenant_devices WHERE id=? AND tenant_id=? AND user_id=?").bind(claims.device,claims.tenant,claims.sub).first();
  if(!device||device.status!=="active")return null;
  const previous=Date.parse(device.last_seen_at||"");
  if(!Number.isFinite(previous)||Date.now()-previous>60_000){
   const now=new Date().toISOString();
   await env.DB.prepare("UPDATE tenant_devices SET last_seen_at=?,updated_at=? WHERE id=? AND tenant_id=? AND user_id=? AND status='active'").bind(now,now,claims.device,claims.tenant,claims.sub).run();
  }
 }else{
  const registered=await env.DB.prepare("SELECT id FROM tenant_devices WHERE tenant_id=? LIMIT 1").bind(claims.tenant).first();
  if(registered)return null;
 }
 return {...claims,role:user.role};
}
function canManageCompanyData(session){return session?.role==="owner"}
function readDeviceInput(body,req){
 const id=String(body.deviceId||"").trim().toLowerCase();
 const name=String(body.deviceName||"").trim();
 const platform=String(body.devicePlatform||"").trim();
 const userAgent=String(body.userAgent||req.headers.get("User-Agent")||"").trim();
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))return null;
 if(name.length<2||name.length>80||platform.length>80||userAgent.length>512)return null;
 return {id,name,platform,userAgent};
}
async function enrollLoginDevice(env,user,device){
 const existing=await env.DB.prepare("SELECT id,tenant_id,user_id,status FROM tenant_devices WHERE id=?").bind(device.id).first();
 const now=new Date().toISOString();
 if(existing){
  if(existing.tenant_id!==user.tenant_id||existing.user_id!==user.id)return {ok:false,status:409,message:"معرّف هذا الجهاز مرتبط بحساب آخر. امسح بيانات تعريف الجهاز أو تواصل مع مدير النظام."};
  if(existing.status!=="active")return {ok:false,status:403,pending:existing.status==="pending",message:existing.status==="pending"?"هذا الجهاز ينتظر موافقة مالك الشركة من جهاز مسجل بالفعل.":"تم إيقاف هذا الجهاز من مالك الشركة. تواصل معه لإعادة تفعيله."};
  await env.DB.prepare("UPDATE tenant_devices SET last_seen_at=?,updated_at=?,platform=?,user_agent=? WHERE id=? AND tenant_id=? AND user_id=? AND status='active'").bind(now,now,device.platform,device.userAgent,device.id,user.tenant_id,user.id).run();
  return {ok:true,id:device.id};
 }
 const counts=await env.DB.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) AS active FROM tenant_devices WHERE tenant_id=?").bind(user.tenant_id).first();
 const status=user.role==="owner"&&Number(counts?.active||0)===0?"active":"pending";
 await env.DB.prepare("INSERT INTO tenant_devices(id,tenant_id,user_id,name,platform,user_agent,status,first_seen_at,last_seen_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(device.id,user.tenant_id,user.id,device.name,device.platform,device.userAgent,status,now,now,now).run();
 if(status!=="active")return {ok:false,status:403,pending:true,message:"تم تسجيل طلب هذا الجهاز. يلزم موافقة مالك الشركة من جهاز سبق ربطه."};
 return {ok:true,id:device.id};
}
function validEmail(s){return typeof s==="string"&&s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)}

const MODULE_KEYS=Object.freeze(["accounting","parties","sales","purchases","inventory","treasury","production","pos","reports"]);
const INITIALIZABLE_MODULE_KEYS=Object.freeze(["accounting","parties","sales","purchases","inventory","treasury","production","pos"]);
function isRecord(value){return !!value&&typeof value==="object"&&!Array.isArray(value)}

const BRANCH_SCOPED_FIELDS=Object.freeze({
 accounting:["entries","fixedAssets","fixedAssetDepreciations","fixedAssetDisposals","hrEmployees","hrAttendance","payrollRuns"],
 parties:["crmLeads","crmTasks","serviceTickets","crmInteractions"],
 sales:["quotations","salesOrders","documents","returns"],
 purchases:["purchaseRequisitions","supplierQuotes","purchaseOrders","purchaseReceipts","documents","returns"],
 inventory:["warehouses","transfers","stockCounts"],
 treasury:["vouchers","treasuryTransfers"],
 production:["productionOrders","factoryCosts"],
 pos:["posSessions"]
});
function branchCodeOf(row){return typeof row?.branchCode==="string"&&row.branchCode.trim()?row.branchCode.trim():"MAIN"}
function stableJson(value){
 if(Array.isArray(value))return "["+value.map(stableJson).join(",")+"]";
 if(isRecord(value))return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}";
 return JSON.stringify(value);
}
function branchRecordKey(row){
 if(!isRecord(row))return null;
 for(const field of ["id","entryId","ref","originalEntryId","originalRef"]){
  if(row[field]!==undefined&&row[field]!==null&&String(row[field])!=="")return field+":"+String(row[field]);
 }
 return null;
}
function denyBranchWrite(message="لا تملك صلاحية تعديل بيانات هذا الفرع."){
 const error=new Error(message);error.code="BRANCH_ACCESS_DENIED";return error;
}
function mergeBranchRows(existingRows,incomingRows,allowedCodes,field,isOwner){
 const oldRows=Array.isArray(existingRows)?existingRows:[];
 if(!Array.isArray(incomingRows))throw new TypeError("بيانات "+field+" يجب أن تكون قائمة.");
 const protectedRows=oldRows.filter(row=>!allowedCodes.has(branchCodeOf(row)));
 const allowedRows=[];
 for(const row of incomingRows){
  const key=branchRecordKey(row);
  const oldMatch=key!==null?oldRows.find(old=>branchRecordKey(old)===key):oldRows.find(old=>stableJson(old)===stableJson(row));
  if(oldMatch&&!isOwner&&branchCodeOf(oldMatch)!==branchCodeOf(row))throw denyBranchWrite("نقل الحركة من فرع إلى آخر متاح لمالك الشركة فقط.");
  if(oldMatch&&!allowedCodes.has(branchCodeOf(oldMatch))){
   if(stableJson(oldMatch)!==stableJson(row))throw denyBranchWrite();
   continue;
  }
  if(!allowedCodes.has(branchCodeOf(row)))throw denyBranchWrite();
  allowedRows.push(row);
 }
 return [...protectedRows,...allowedRows];
}
function sumWarehouseQuantities(map){
 return Object.values(isRecord(map)?map:{}).reduce((sum,value)=>sum+(Number.isFinite(Number(value))?Number(value):0),0);
}
function validInventoryCost(value){return Number.isSafeInteger(value)&&value>=0;}
function branchInventoryQuantity(product,warehouses,code){
 const quantities=isRecord(product?.warehouseQty)?product.warehouseQty:{};
 return warehouses.reduce((sum,warehouse)=>branchCodeOf(warehouse)===code?sum+(Number.isFinite(Number(quantities[warehouse.id]))?Number(quantities[warehouse.id]):0):sum,0);
}
function seededBranchCosts(product,warehouses,extraCodes=[]){
 const fallback=validInventoryCost(product?.costMinor)?product.costMinor:0;
 const existing=isRecord(product?.branchCostMinor)?product.branchCostMinor:{};
 const codes=new Set([...warehouses.map(branchCodeOf),...extraCodes]);
 const costs={...existing};
 for(const code of codes)if(!validInventoryCost(costs[code]))costs[code]=fallback;
 for(const [code,value] of Object.entries(costs))if(!validInventoryCost(value))costs[code]=fallback;
 return costs;
}
function aggregateInventoryCost(product,warehouses,branchCosts,fallback=0){
 const branchCodes=new Set(warehouses.map(branchCodeOf));
 let quantity=0,value=0;
 for(const code of branchCodes){
  const qty=branchInventoryQuantity(product,warehouses,code);
  if(qty<=0)continue;
  const cost=validInventoryCost(branchCosts?.[code])?branchCosts[code]:fallback;
  quantity+=qty;value+=qty*cost;
 }
 if(quantity>0){
  const average=Math.round(value/quantity);
  if(validInventoryCost(average))return average;
 }
 const values=Object.values(branchCosts||{}).filter(validInventoryCost);
 return values.length?Math.round(values.reduce((sum,cost)=>sum+cost,0)/values.length):fallback;
}
function mergeInventoryProducts(existingProducts,incomingProducts,allowedWarehouseIds,allowedBranchCodes,warehouseRows,isOwner){
 const oldRows=Array.isArray(existingProducts)?existingProducts:[];
 const warehouses=Array.isArray(warehouseRows)?warehouseRows:[];
 const allowedCodes=allowedBranchCodes instanceof Set?allowedBranchCodes:new Set(Array.isArray(allowedBranchCodes)?allowedBranchCodes:[]);
 if(!Array.isArray(incomingProducts))throw new TypeError("بيانات الأصناف يجب أن تكون قائمة.");
 const oldBySku=new Map(oldRows.map(row=>[String(row?.sku??row?.id??""),row]));
 const seen=new Set(),result=[];
 for(const incoming of incomingProducts){
  if(!isRecord(incoming))throw new TypeError("بيانات أحد الأصناف غير صالحة.");
  const key=String(incoming.sku??incoming.id??"");
  const old=oldBySku.get(key);
  seen.add(key);
  const nextMap=isRecord(incoming.warehouseQty)?incoming.warehouseQty:null;
  if(!old){
   const warehouseQty={};
   for(const [warehouseId,quantity] of Object.entries(nextMap||{})){
    if(!allowedWarehouseIds.has(warehouseId))throw denyBranchWrite("لا يمكن إنشاء رصيد مخزون في مخزن غير مخصص لك.");
    if(!Number.isFinite(Number(quantity))||Number(quantity)<0)throw new TypeError("رصيد المخزن غير صالح.");
    warehouseQty[warehouseId]=Number(quantity);
   }
   const branchCostMinor=seededBranchCosts(incoming,warehouses.filter(row=>allowedCodes.has(branchCodeOf(row))),allowedCodes);
   for(const [code,value] of Object.entries(isRecord(incoming.branchCostMinor)?incoming.branchCostMinor:{})){
    if(!isOwner&&!allowedCodes.has(code))throw denyBranchWrite("لا يمكن إنشاء أو تعديل تكلفة صنف في فرع غير مخصص لك.");
    if(!validInventoryCost(value))throw new TypeError("متوسط تكلفة الفرع غير صالح.");
    branchCostMinor[code]=value;
   }
   const product={...incoming,warehouseQty,branchCostMinor,qty:sumWarehouseQuantities(warehouseQty)};
   product.costMinor=aggregateInventoryCost(product,warehouses,branchCostMinor,validInventoryCost(incoming.costMinor)?incoming.costMinor:0);
   result.push(product);
   continue;
  }
  const oldMap=isRecord(old.warehouseQty)?old.warehouseQty:{},warehouseQty={...oldMap};
  if(nextMap){
   for(const [warehouseId,quantity] of Object.entries(nextMap)){
    if(!Number.isFinite(Number(quantity))||Number(quantity)<0)throw new TypeError("رصيد المخزن غير صالح.");
    if(allowedWarehouseIds.has(warehouseId)){warehouseQty[warehouseId]=Number(quantity);continue}
    if(!Object.prototype.hasOwnProperty.call(oldMap,warehouseId)||stableJson(oldMap[warehouseId])!==stableJson(quantity))throw denyBranchWrite("لا يمكن تعديل رصيد مخزن غير مخصص لك.");
   }
   if(!isOwner){
    for(const warehouseId of allowedWarehouseIds)if(!Object.prototype.hasOwnProperty.call(nextMap,warehouseId))delete warehouseQty[warehouseId];
   }else{
    for(const warehouseId of Object.keys(warehouseQty))if(!Object.prototype.hasOwnProperty.call(nextMap,warehouseId))delete warehouseQty[warehouseId];
   }
  }
  const oldCosts=seededBranchCosts(old,warehouses,allowedCodes);
  const incomingCosts=isRecord(incoming.branchCostMinor)?incoming.branchCostMinor:null;
  const branchCostMinor={...oldCosts};
  if(incomingCosts){
   for(const [code,value] of Object.entries(incomingCosts)){
    if(!validInventoryCost(value))throw new TypeError("متوسط تكلفة الفرع غير صالح.");
    if(!allowedCodes.has(code)&&!isOwner){
     if(!validInventoryCost(oldCosts[code])||oldCosts[code]!==value)throw denyBranchWrite("لا يمكن تعديل متوسط تكلفة فرع غير مخصص لك.");
     continue;
    }
    if(!allowedCodes.has(code)&&isOwner)throw new TypeError("كود الفرع غير معروف للشركة.");
    branchCostMinor[code]=value;
   }
  }
  const product={...old,...incoming,warehouseQty,branchCostMinor,qty:sumWarehouseQuantities(warehouseQty)};
  product.costMinor=aggregateInventoryCost(product,warehouses,branchCostMinor,validInventoryCost(old.costMinor)?old.costMinor:0);
  result.push(product);
 }
 if(!isOwner)for(const old of oldRows)if(!seen.has(String(old?.sku??old?.id??"")))result.push(old);
 return result;
}
export function filterBranchScopedPayload(moduleKey,payload,allowedBranchCodes){
 if(!isRecord(payload))throw new TypeError("بيانات الوحدة غير صالحة.");
 const allowed=allowedBranchCodes instanceof Set?allowedBranchCodes:new Set(Array.isArray(allowedBranchCodes)?allowedBranchCodes:[]);
 const result=JSON.parse(JSON.stringify(payload));
 for(const field of BRANCH_SCOPED_FIELDS[moduleKey]||[]){
  if(Array.isArray(result[field]))result[field]=result[field].filter(row=>allowed.has(branchCodeOf(row)));
 }
 if(moduleKey==="inventory"&&Array.isArray(result.products)){
  const warehouses=Array.isArray(result.warehouses)?result.warehouses:[];
  const warehouseIds=new Set(warehouses.map(row=>String(row?.id??"")));
  result.products=result.products.map(product=>{
   const warehouseQty=Object.fromEntries(Object.entries(isRecord(product?.warehouseQty)?product.warehouseQty:{}).filter(([id])=>warehouseIds.has(id)));
   const branchCostMinor=seededBranchCosts(product,warehouses,allowed);
   const visibleCosts=Object.fromEntries(Object.entries(branchCostMinor).filter(([code])=>allowed.has(code)));
   const scopedProduct={...product,warehouseQty,branchCostMinor:visibleCosts,qty:sumWarehouseQuantities(warehouseQty)};
   scopedProduct.costMinor=aggregateInventoryCost(scopedProduct,warehouses,visibleCosts,0);
   return scopedProduct;
  });
 }
 return result;
}
export function mergeBranchScopedPayload(moduleKey,existingPayload,incomingPayload,scope){
 if(!isRecord(incomingPayload))throw new TypeError("بنية بيانات الوحدة غير صالحة.");
 const existing=isRecord(existingPayload)?existingPayload:{},result=JSON.parse(JSON.stringify(incomingPayload));
 const allowed=scope?.codes instanceof Set?scope.codes:new Set(Array.isArray(scope?.codes)?scope.codes:[]);
 const isOwner=scope?.isOwner===true;
 if(!isOwner&&allowed.size===0)throw denyBranchWrite("لم يتم تعيين أي فرع لهذا المستخدم.");
 for(const field of BRANCH_SCOPED_FIELDS[moduleKey]||[]){
  if(!Object.prototype.hasOwnProperty.call(incomingPayload,field)){
   if(Array.isArray(existing[field]))result[field]=JSON.parse(JSON.stringify(existing[field]));
   continue;
  }
  result[field]=mergeBranchRows(existing[field],incomingPayload[field],allowed,field,isOwner);
 }
 if(moduleKey==="inventory"){
  const warehouses=Array.isArray(result.warehouses)?result.warehouses:[];
  const warehouseIds=new Set(warehouses.filter(row=>allowed.has(branchCodeOf(row))).map(row=>String(row?.id??"")));
  if(!Object.prototype.hasOwnProperty.call(incomingPayload,"products")){
   if(Array.isArray(existing.products))result.products=JSON.parse(JSON.stringify(existing.products));
  }else result.products=mergeInventoryProducts(existing.products,incomingPayload.products,warehouseIds,allowed,warehouses,isOwner);
 }
 return result;
}
async function getBranchScope(env,session){
 const query=session.role==="owner"
  ?"SELECT id,code FROM tenant_branches WHERE tenant_id=?"
  :"SELECT b.id,b.code FROM tenant_branches b JOIN tenant_user_branches ub ON ub.tenant_id=b.tenant_id AND ub.branch_id=b.id WHERE b.tenant_id=? AND ub.user_id=? AND b.is_active=1";
 const args=session.role==="owner"?[session.tenant]:[session.tenant,session.sub];
 const rows=await env.DB.prepare(query).bind(...args).all();
 const result=rows.results||[];
 return {codes:new Set(result.map(row=>row.code)),ids:new Set(result.map(row=>row.id)),isOwner:session.role==="owner"};
}
async function readJsonLimited(req,maxBytes){
 const declared=Number(req.headers.get("Content-Length")||0);
 if(Number.isFinite(declared)&&declared>maxBytes)return {error:"too_large"};
 const reader=req.body?.getReader();if(!reader)return {error:"invalid"};
 const chunks=[];let size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();return {error:"too_large"}}chunks.push(value)}
 }catch{return {error:"invalid"}}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 try{return {value:JSON.parse(new TextDecoder().decode(bytes))}}catch{return {error:"invalid"}}
}
async function readJsonRecord(req,maxBytes){
 const parsed=await readJsonLimited(req,maxBytes);
 if(parsed.error)return {error:parsed.error,status:parsed.error==="too_large"?413:400};
 if(!isRecord(parsed.value))return {error:"invalid",status:400};
 return {value:parsed.value};
}
function jsonInputError(parsed){return parsed.error==="too_large"?"حجم الطلب أكبر من الحد المسموح.":"صيغة JSON غير صالحة."}

function normalizeModulePermissions(raw){
 if(!isRecord(raw))return null;
 for(const [key,value] of Object.entries(raw)){
  if(!MODULE_KEYS.includes(key)||!isRecord(value)||typeof value.read!=="boolean"||typeof value.write!=="boolean"||(value.write&&!value.read)||(key==="reports"&&value.write))return null;
 }
 return Object.fromEntries(MODULE_KEYS.map(key=>{const value=raw[key]||{};return [key,{read:value.read===true,write:value.write===true}] }));
}
async function hasModuleAccess(session,moduleKey,access,env){
 if(access==="write"&&moduleKey==="reports")return false;
 if(canManageCompanyData(session))return true;
 const row=await env.DB.prepare("SELECT can_read,can_write FROM tenant_module_permissions WHERE tenant_id=? AND user_id=? AND module_key=?").bind(session.tenant,session.sub,moduleKey).first();
 return access==="write"?Number(row?.can_write)===1:Number(row?.can_read)===1;
}
export function validPayload(payload){if(!payload||typeof payload!=="object"||Array.isArray(payload))return false;const keys=Object.keys(payload);if(keys.length!==2||!keys.includes("simple")||!keys.includes("ledger"))return false;return ["simple","ledger"].every(k=>payload[k]===null||(typeof payload[k]==="object"&&!Array.isArray(payload[k])))}
async function route(req,env){
 const origin=req.headers.get("Origin");if(origin&&!allowedOrigin(origin))return new Response("Origin not allowed",{status:403});
 const reply=(data,status=200)=>json(data,status,req);
 const rateLimited=(message,result)=>{
  const seconds=Math.max(1,Math.ceil(result.retryAfterMs/1000));
  return new Response(JSON.stringify({error:message,retryAfterSeconds:seconds}),{status:429,headers:{...corsHeaders(req),"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Retry-After":String(seconds)}});
 };
 const url=new URL(req.url),path=url.pathname;
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:corsHeaders(req)});
 if(!env.DB||!env.SESSION_SECRET)return reply({error:"Cloudflare D1 or SESSION_SECRET is not configured."},503);
 if(req.method==="GET"&&path==="/api/health")return reply({ok:true,service:"hesabatak-smart-db",version:1});
 if(req.method==="POST"&&path==="/api/register"){
  const parsed=await readJsonRecord(req,16_384);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value;
  const name=String(body.companyName||"").trim(),email=String(body.email||"").trim().toLowerCase(),password=String(body.password||""),device=readDeviceInput(body,req);
  if(name.length<2||name.length>120||!validEmail(email)||password.length<10||password.length>200||!device)return reply({error:"أدخل اسم شركة وبريدًا صحيحًا وكلمة مرور من 10 أحرف على الأقل وبيانات جهاز صالحة."},400);
  const clientIp=req.headers.get("CF-Connecting-IP")||"unknown";
  const registrationLimit=await checkAuthRateLimits(env,[{scope:"register-ip",identifier:clientIp,limit:10,windowMs:3_600_000}]);
  if(!registrationLimit.allowed)return rateLimited("طلبات إنشاء الحساب كثيرة من هذا الاتصال. حاول مرة أخرى لاحقًا.",registrationLimit);
  const existing=await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();if(existing)return reply({error:"هذا البريد مسجل بالفعل. استخدم تسجيل الدخول."},409);
  const tenantId=crypto.randomUUID(),userId=crypto.randomUUID(),salt=crypto.getRandomValues(new Uint8Array(16)),hash=await passwordHash(password,salt),createdAt=new Date().toISOString();
  try{await env.DB.batch([
   env.DB.prepare("INSERT INTO tenants(id,name,created_at) VALUES(?,?,?)").bind(tenantId,name,createdAt),
   env.DB.prepare("INSERT INTO users(id,tenant_id,email,password_salt,password_hash,role,created_at) VALUES(?,?,?,?,?,?,?)").bind(userId,tenantId,email,b64u(salt),hash,"owner",createdAt),
   env.DB.prepare("INSERT INTO app_data(tenant_id,revision,payload,updated_at) VALUES(?,?,?,?)").bind(tenantId,0,JSON.stringify({simple:null,ledger:null}),createdAt),
   env.DB.prepare("INSERT INTO tenant_devices(id,tenant_id,user_id,name,platform,user_agent,status,first_seen_at,last_seen_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(device.id,tenantId,userId,device.name,device.platform,device.userAgent,"active",createdAt,createdAt,createdAt)
  ])}catch(e){return reply({error:"تعذر إنشاء الشركة أو تسجيل الجهاز الأول."},409)}
  const token=await sign({sub:userId,tenant:tenantId,device:device.id,role:"owner",exp:Math.floor(Date.now()/1000)+28800},env.SESSION_SECRET);
  return reply({token,device:{id:device.id,name:device.name,status:"active"},company:{id:tenantId,name,email},expiresIn:28800},201);
 }
 if(req.method==="POST"&&path==="/api/login"){
  const parsed=await readJsonRecord(req,16_384);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value;
  const email=String(body.email||"").trim().toLowerCase(),password=String(body.password||""),device=readDeviceInput(body,req);
  if(email.length>254||!validEmail(email)||password.length<1||password.length>200||!device)return reply({error:"بيانات الدخول أو تعريف الجهاز غير صالحة."},400);
  const clientIp=req.headers.get("CF-Connecting-IP")||"unknown";
  const loginLimit=await checkAuthRateLimits(env,[
   {scope:"login-ip",identifier:clientIp,limit:60,windowMs:900_000},
   {scope:"login-email",identifier:email,limit:10,windowMs:900_000}
  ]);
  if(!loginLimit.allowed)return rateLimited("محاولات الدخول كثيرة. حاول مرة أخرى بعد انتهاء فترة الحماية.",loginLimit);
  const row=await env.DB.prepare("SELECT u.id,u.tenant_id,u.password_salt,u.password_hash,u.role,t.name AS company_name FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.email=? AND u.is_active=1").bind(email).first();
  if(!await verifyLoginPassword(password,row))return reply({error:"بيانات الدخول غير صحيحة."},401);
  await clearAuthRateLimit(env,"login-email",email);
  const enrollment=await enrollLoginDevice(env,row,device);
  if(!enrollment.ok)return reply({error:enrollment.message,devicePending:!!enrollment.pending,deviceBlocked:!enrollment.pending},enrollment.status);
  const token=await sign({sub:row.id,tenant:row.tenant_id,device:device.id,role:row.role,exp:Math.floor(Date.now()/1000)+28800},env.SESSION_SECRET);
  return reply({token,device:{id:device.id,name:device.name,status:"active"},company:{id:row.tenant_id,name:row.company_name,email},expiresIn:28800});
 }

 const session=await auth(req,env);if(!session)return reply({error:"انتهت الجلسة أو يلزم تسجيل الدخول."},401);
 if((req.method==="GET"&&(path==="/api/data"||path==="/api/versions"))&&!canManageCompanyData(session))return reply({error:"قراءة بيانات الشركة وسجل النسخ متاحة لمالك الشركة فقط حتى فصل البيانات والصلاحيات حسب الوحدة."},403);
 if(path==="/api/users"&&!canManageCompanyData(session))return reply({error:"إدارة الموظفين متاحة لمالك الشركة فقط."},403);
 const deviceIdMatch=path.match(/^\/api\/devices\/([0-9a-f-]{36})$/i);
 if((path==="/api/devices"||deviceIdMatch)&&!canManageCompanyData(session))return reply({error:"إدارة الأجهزة وربطها متاحة لمالك الشركة فقط."},403);
 if(req.method==="GET"&&path==="/api/devices"){
  const rows=await env.DB.prepare("SELECT d.id,d.user_id,d.name,d.platform,d.status,d.first_seen_at,d.last_seen_at,d.updated_at,u.email FROM tenant_devices d JOIN users u ON u.id=d.user_id AND u.tenant_id=d.tenant_id WHERE d.tenant_id=? ORDER BY CASE d.status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,d.last_seen_at DESC").bind(session.tenant).all();
  return reply({devices:(rows.results||[]).map(device=>({...device,is_current:device.id===session.device}))});
 }
 if(req.method==="PATCH"&&deviceIdMatch){
  const parsed=await readJsonRecord(req,16_384);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value;
  const nextStatus=body.status===undefined?null:String(body.status),nextName=body.name===undefined?null:String(body.name).trim();
  if((nextStatus!==null&&!["pending","active","blocked"].includes(nextStatus))||(nextName!==null&&(nextName.length<2||nextName.length>80))||(nextStatus===null&&nextName===null))return reply({error:"بيانات الجهاز غير صالحة."},400);
  if(deviceIdMatch[1]===session.device&&nextStatus!==null&&nextStatus!=="active")return reply({error:"لا يمكن إيقاف الجهاز الذي تستخدمه حاليًا. استخدم جهاز مالك آخر."},409);
  const current=await env.DB.prepare("SELECT id,status FROM tenant_devices WHERE id=? AND tenant_id=?").bind(deviceIdMatch[1],session.tenant).first();
  if(!current)return reply({error:"الجهاز غير مسجل داخل شركتك."},404);
  const updatedAt=new Date().toISOString();
  const result=await env.DB.prepare("UPDATE tenant_devices SET status=COALESCE(?,status),name=COALESCE(?,name),updated_at=? WHERE id=? AND tenant_id=?").bind(nextStatus,nextName,updatedAt,deviceIdMatch[1],session.tenant).run();
  if(!result.meta.changes)return reply({error:"لم يتم تعديل الجهاز."},409);
  return reply({ok:true,device:{id:deviceIdMatch[1],status:nextStatus??current.status,name:nextName??undefined}});
 }

 const branchIdMatch=path.match(/^\/api\/branches\/([0-9a-f-]{32,36})$/i);
 if(((path==="/api/branches"&&req.method!=="GET")||branchIdMatch)&&!canManageCompanyData(session))return reply({error:"إدارة فروع الشركة متاحة لمالك الشركة فقط."},403);

 if(path==="/api/branches"&&req.method==="GET"){
  const rows=await env.DB.prepare("SELECT b.id,b.code,b.name,b.address,b.phone,b.is_main,b.is_active,b.created_at,b.updated_at FROM tenant_branches b WHERE b.tenant_id=? AND (?=1 OR (b.is_active=1 AND EXISTS(SELECT 1 FROM tenant_user_branches ub WHERE ub.tenant_id=b.tenant_id AND ub.user_id=? AND ub.branch_id=b.id))) ORDER BY b.is_main DESC,b.name COLLATE NOCASE").bind(session.tenant,Number(session.role==="owner"),session.sub).all();
  return reply({isOwner:canManageCompanyData(session),branches:(rows.results||[]).map(branch=>({...branch,is_main:Number(branch.is_main)===1,is_active:Number(branch.is_active)===1}))});
 }
 if(path==="/api/branches"&&req.method==="POST"){
  const parsed=await readJsonRecord(req,16_384);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value;
  if(typeof body.code!=="string"||typeof body.name!=="string"||(body.address!==undefined&&typeof body.address!=="string")||(body.phone!==undefined&&typeof body.phone!=="string"))return reply({error:"أدخل كود الفرع واسمه والعنوان والهاتف كنصوص صحيحة."},400);
  const code=body.code.trim().toUpperCase(),name=body.name.trim(),address=(body.address||"").trim(),phone=(body.phone||"").trim();
  if(!/^[A-Z0-9][A-Z0-9_-]{1,23}$/.test(code)||name.length<2||name.length>120||address.length>240||phone.length>40)return reply({error:"راجع كود الفرع (2 إلى 24 حرفًا/رقمًا) والاسم والعنوان والهاتف."},400);
  const id=crypto.randomUUID(),now=new Date().toISOString();
  try{
   const result=await env.DB.prepare("INSERT INTO tenant_branches(id,tenant_id,code,name,address,phone,is_main,is_active,created_at,updated_at) SELECT ?,?,?,?,?,?,0,1,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role='owner')").bind(id,session.tenant,code,name,address,phone,now,now,session.sub,session.tenant).run();
   if(!result.meta?.changes)return reply({error:"تعذر إنشاء الفرع؛ راجع جلسة مالك الشركة."},403);
  }catch{return reply({error:"يوجد فرع بنفس الكود أو الاسم داخل شركتك."},409)}
  return reply({ok:true,branch:{id,code,name,address,phone,is_main:false,is_active:true,created_at:now,updated_at:now}},201);
 }
 if(branchIdMatch&&req.method==="PATCH"){
  const parsed=await readJsonRecord(req,16_384);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value,branchId=branchIdMatch[1];
  const allowedFields=new Set(["code","name","address","phone","isActive"]);
  if(Object.keys(body).some(key=>!allowedFields.has(key)))return reply({error:"تحتوي البيانات على حقول غير مسموح بتعديلها."},400);
  if(body.code!==undefined&&String(body.code).trim().toUpperCase()!==String((await env.DB.prepare("SELECT code FROM tenant_branches WHERE id=? AND tenant_id=?").bind(branchId,session.tenant).first())?.code||""))return reply({error:"كود الفرع ثابت بعد إنشائه حتى لا تنقطع روابط المعاملات القديمة."},400);
  if(!Object.keys(body).length)return reply({error:"أرسل حقلًا واحدًا على الأقل للتعديل."},400);
  const current=await env.DB.prepare("SELECT id,code,name,address,phone,is_main,is_active,created_at,updated_at FROM tenant_branches WHERE id=? AND tenant_id=?").bind(branchId,session.tenant).first();
  if(!current)return reply({error:"الفرع غير موجود داخل شركتك."},404);
  const code=body.code===undefined?current.code:(typeof body.code==="string"?body.code.trim().toUpperCase():null);
  const name=body.name===undefined?current.name:(typeof body.name==="string"?body.name.trim():null);
  const address=body.address===undefined?current.address:(typeof body.address==="string"?body.address.trim():null);
  const phone=body.phone===undefined?current.phone:(typeof body.phone==="string"?body.phone.trim():null);
  const isActive=body.isActive===undefined?Number(current.is_active)===1:body.isActive;
  if(code===null||name===null||address===null||phone===null||typeof isActive!=="boolean")return reply({error:"قيم الفرع غير صالحة."},400);
  if(!/^[A-Z0-9][A-Z0-9_-]{1,23}$/.test(code)||name.length<2||name.length>120||address.length>240||phone.length>40)return reply({error:"راجع كود الفرع والاسم والعنوان والهاتف."},400);
  if(Number(current.is_main)===1&&!isActive)return reply({error:"لا يمكن إيقاف الفرع الرئيسي. عيّن فرعًا رئيسيًا بديلًا في مرحلة إدارة الفروع المتقدمة."},400);
  const now=new Date().toISOString();
  try{
   const result=await env.DB.prepare("UPDATE tenant_branches SET code=?,name=?,address=?,phone=?,is_active=?,updated_at=? WHERE id=? AND tenant_id=? AND is_main=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role='owner')").bind(code,name,address,phone,Number(isActive),now,branchId,session.tenant,Number(current.is_main),session.sub,session.tenant).run();
   if(!result.meta?.changes)return reply({error:"تغيرت بيانات الفرع أو لم يعد متاحًا للتعديل؛ حدّث القائمة وحاول مجددًا."},409);
  }catch{return reply({error:"يوجد فرع بنفس الكود أو الاسم داخل شركتك."},409)}
  return reply({ok:true,branch:{id:current.id,code,name,address,phone,is_main:Number(current.is_main)===1,is_active:isActive,created_at:current.created_at,updated_at:now}});
 }

 const employeePermissionsMatch=path.match(/^\/api\/users\/([0-9a-f-]{36})\/permissions$/i);
 if(employeePermissionsMatch&&(req.method==="GET"||req.method==="PUT")){
  if(!canManageCompanyData(session))return reply({error:"إدارة صلاحيات الموظفين متاحة لمالك الشركة فقط."},403);
  const employeeId=employeePermissionsMatch[1];
  let permissionBody=null;
  if(req.method==="PUT"){
   const parsed=await readJsonRecord(req,16_384);
   if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);
   permissionBody=parsed.value;
  }
  const target=await env.DB.prepare("SELECT id,role FROM users WHERE id=? AND tenant_id=?").bind(employeeId,session.tenant).first();
  if(!target)return reply({error:"الموظف غير موجود داخل شركتك."},404);
  if(target.role==="owner")return reply({error:"لا يمكن تعديل صلاحيات حساب مالك الشركة."},403);
  if(req.method==="GET"){
   const rows=await env.DB.prepare("SELECT module_key,can_read,can_write FROM tenant_module_permissions WHERE tenant_id=? AND user_id=?").bind(session.tenant,employeeId).all();
   const permissions=Object.fromEntries(MODULE_KEYS.map(key=>[key,{read:false,write:false}]));
   for(const row of rows.results||[])if(MODULE_KEYS.includes(row.module_key))permissions[row.module_key]={read:Number(row.can_read)===1,write:Number(row.can_write)===1};
   return reply({userId:employeeId,permissions});
  }
  const permissions=normalizeModulePermissions(permissionBody?.permissions);
  if(!permissions)return reply({error:"مصفوفة الصلاحيات غير صالحة. استخدم الوحدات المعتمدة، واجعل صلاحية التعديل متضمنة لصلاحية القراءة."},400);
  const now=new Date().toISOString(),statements=[env.DB.prepare("DELETE FROM tenant_module_permissions WHERE tenant_id=? AND user_id=?").bind(session.tenant,employeeId)];
  for(const moduleKey of MODULE_KEYS){const access=permissions[moduleKey];if(access.read||access.write)statements.push(env.DB.prepare("INSERT INTO tenant_module_permissions(tenant_id,user_id,module_key,can_read,can_write,updated_at) VALUES(?,?,?,?,?,?)").bind(session.tenant,employeeId,moduleKey,Number(access.read),Number(access.write),now))}
  await env.DB.batch(statements);
  return reply({ok:true,userId:employeeId,permissions});
 }


 const employeeBranchesMatch=path.match(/^\/api\/users\/([0-9a-f-]{36})\/branches$/i);
 if(employeeBranchesMatch&&(req.method==="GET"||req.method==="PUT")){
  if(!canManageCompanyData(session))return reply({error:"إدارة تعيين فروع الموظفين متاحة لمالك الشركة فقط."},403);
  const employeeId=employeeBranchesMatch[1];
  const target=await env.DB.prepare("SELECT id,role FROM users WHERE id=? AND tenant_id=?").bind(employeeId,session.tenant).first();
  if(!target)return reply({error:"الموظف غير موجود داخل شركتك."},404);
  if(target.role==="owner")return reply({error:"مالك الشركة لديه صلاحية الوصول إلى جميع الفروع."},403);
  if(req.method==="GET"){
   const rows=await env.DB.prepare("SELECT b.id,b.code,b.name,b.is_active FROM tenant_user_branches ub JOIN tenant_branches b ON b.id=ub.branch_id AND b.tenant_id=ub.tenant_id WHERE ub.tenant_id=? AND ub.user_id=? ORDER BY b.is_main DESC,b.name COLLATE NOCASE").bind(session.tenant,employeeId).all();
   return reply({userId:employeeId,branches:(rows.results||[]).map(row=>({...row,is_active:Number(row.is_active)===1})),branchIds:(rows.results||[]).map(row=>row.id)});
  }
  const parsed=await readJsonRecord(req,16_384);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value;
  if(!Array.isArray(body.branchIds)||body.branchIds.length<1||body.branchIds.length>100)return reply({error:"خصص فرعًا نشطًا واحدًا على الأقل للموظف."},400);
  const branchIds=body.branchIds.map(value=>typeof value==="string"?value.trim():"");
  if(branchIds.some(id=>!/^[0-9a-f-]{36}$/i.test(id))||new Set(branchIds).size!==branchIds.length)return reply({error:"قائمة الفروع تحتوي على معرف غير صالح أو مكرر."},400);
  const placeholders=branchIds.map(()=>"?").join(",");
  const validRows=await env.DB.prepare("SELECT id FROM tenant_branches WHERE tenant_id=? AND is_active=1 AND id IN ("+placeholders+")").bind(session.tenant,...branchIds).all();
  if((validRows.results||[]).length!==branchIds.length)return reply({error:"تأكد أن كل الفروع المختارة نشطة وتتبع شركتك."},400);
  const now=new Date().toISOString(),statements=[env.DB.prepare("DELETE FROM tenant_user_branches WHERE tenant_id=? AND user_id=?").bind(session.tenant,employeeId)];
  for(const branchId of branchIds){
   statements.push(env.DB.prepare("INSERT INTO tenant_user_branches(tenant_id,user_id,branch_id,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND role!='owner') AND EXISTS(SELECT 1 FROM tenant_branches WHERE id=? AND tenant_id=? AND is_active=1) AND EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND role='owner' AND is_active=1)").bind(session.tenant,employeeId,branchId,now,employeeId,session.tenant,branchId,session.tenant,session.sub,session.tenant));
   statements.push(env.DB.prepare("INSERT INTO tenant_module_write_guard(id,success) VALUES(1,changes())"));
   statements.push(env.DB.prepare("DELETE FROM tenant_module_write_guard WHERE id=1"));
  }
  try{await env.DB.batch(statements)}catch(error){
   if(/CHECK constraint failed/i.test(String(error?.message||error)))return reply({error:"تغيرت بيانات الموظف أو الفروع أثناء الحفظ؛ لم يتم تغيير التعيينات."},409);
   throw error;
  }
  return reply({ok:true,userId:employeeId,branchIds});
 }

 if(req.method==="POST"&&path==="/api/modules/backfill"){
  if(!canManageCompanyData(session))return reply({error:"ترحيل بيانات الشركة القديمة إلى الوحدات متاح لمالك الشركة فقط."},403);
  const parsed=await readJsonRecord(req,16_384);
  if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);
  const existing=await env.DB.prepare("SELECT module_key,revision FROM tenant_module_data WHERE tenant_id=? ORDER BY module_key").bind(session.tenant).all();
  if((existing.results||[]).length)return reply({error:"توجد وحدات سحابية مهيأة بالفعل. لم يتم استبدال أي وحدة أو إعادة الترحيل.",conflict:true,existingModules:(existing.results||[]).map(row=>row.module_key)},409);
  const legacyRow=await env.DB.prepare("SELECT revision,payload,updated_at FROM app_data WHERE tenant_id=?").bind(session.tenant).first();
  if(!legacyRow)return reply({error:"لا توجد نسخة سحابية قديمة لهذه الشركة. لم يتم إنشاء وحدات فارغة."},404);
  let legacy;
  try{legacy=JSON.parse(legacyRow.payload)}catch{return reply({error:"تعذر قراءة نسخة الشركة القديمة؛ لم يتم تغيير البيانات."},500)}
  if(!validPayload(legacy))return reply({error:"صيغة نسخة الشركة القديمة غير متوافقة مع الترحيل الآمن؛ لم يتم تغيير البيانات."},409);
  let modules;
  try{
   if(legacy.ledger===null){
    modules=Object.fromEntries(MODULE_KEYS.map(key=>[key,{}]));
    modules.accounting.__legacyMeta={version:1,wasNullLedger:true,presentKeys:[],extras:{},documentOrder:[],returnOrder:[]};
   }else{
    modules=splitLegacyLedger(legacy.ledger);
    if(!isRecord(modules)||MODULE_KEYS.some(key=>!isRecord(modules[key])))return reply({error:"تعذر تقسيم الدفتر القديم إلى الوحدات التسع؛ لم يتم تغيير البيانات."},409);
   }
  }catch(error){return reply({error:"فشل فحص الدفتر القديم قبل الترحيل: "+String(error?.message||error)},409)}
  const now=new Date().toISOString(),normalized=MODULE_KEYS.map(module=>{
   const payload=JSON.stringify(modules[module]||{});
   return {module,payload,bytes:enc.encode(payload).length};
  });
  if(normalized.some(item=>item.bytes>1_500_000)||normalized.reduce((sum,item)=>sum+item.bytes,0)>4_500_000)return reply({error:"حجم إحدى الوحدات بعد تقسيم البيانات أكبر من حد الترحيل الآمن. لم يتم تغيير أي بيانات."},413);
  const statements=[
   env.DB.prepare("INSERT INTO tenant_module_write_guard(id,success) SELECT 1, CASE WHEN NOT EXISTS(SELECT 1 FROM tenant_module_data WHERE tenant_id=?) AND EXISTS(SELECT 1 FROM app_data WHERE tenant_id=? AND revision=?) AND EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role='owner') THEN 1 ELSE 0 END").bind(session.tenant,session.tenant,legacyRow.revision,session.sub,session.tenant),
   env.DB.prepare("DELETE FROM tenant_module_write_guard WHERE id=1")
  ];
  for(const item of normalized){
   statements.push(env.DB.prepare("INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at) SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM tenant_module_data WHERE tenant_id=?) AND EXISTS(SELECT 1 FROM app_data WHERE tenant_id=? AND revision=?) AND EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role='owner') ON CONFLICT(tenant_id,module_key) DO NOTHING").bind(session.tenant,item.module,1,item.payload,now,session.tenant,session.tenant,legacyRow.revision,session.sub,session.tenant));
   statements.push(env.DB.prepare("INSERT INTO tenant_module_write_guard(id,success) VALUES(1,changes())"));
   statements.push(env.DB.prepare("DELETE FROM tenant_module_write_guard WHERE id=1"));
  }
  try{await env.DB.batch(statements)}catch(error){
   if(/CHECK constraint failed/i.test(String(error?.message||error)))return reply({error:"تغيرت نسخة الشركة أو بدأت تهيئة وحدة بالتزامن. ألغى الخادم الترحيل كاملًا ولم يستبدل أي بيانات.",conflict:true},409);
   throw error;
  }
  return reply({ok:true,sourceRevision:legacyRow.revision,updatedAt:now,modules:Object.fromEntries(normalized.map(item=>[item.module,{revision:1,records:Object.values(modules[item.module]||{}).filter(Array.isArray).reduce((sum,rows)=>sum+rows.length,0)}])),legacySnapshotPreserved:true});
 }

 if(req.method==="POST"&&path==="/api/modules/initialize"){
  if(!canManageCompanyData(session))return reply({error:"تهيئة وحدات الشركة السحابية متاحة لمالك الشركة فقط."},403);
  const parsed=await readJsonLimited(req,4_500_000);
  if(parsed.error)return reply({error:parsed.error==="too_large"?"حجم طلب التهيئة أكبر من الحد المسموح.":"صيغة JSON غير صالحة."},parsed.error==="too_large"?413:400);
  const updates=parsed.value?.updates;
  if(!Array.isArray(updates)||updates.length!==INITIALIZABLE_MODULE_KEYS.length)return reply({error:"يجب إرسال الوحدات الثماني القابلة للكتابة كاملة للتحقق والتهيئة الذرية."},400);
  const byModule=new Map();
  for(const update of updates){
   const moduleKey=typeof update?.module==="string"?update.module.toLowerCase():"";
   if(!INITIALIZABLE_MODULE_KEYS.includes(moduleKey)||byModule.has(moduleKey)||!Number.isSafeInteger(update.expectedRevision)||update.expectedRevision<0||!isRecord(update.payload))return reply({error:"بيانات إحدى وحدات التهيئة غير صالحة أو مكررة."},400);
   const serializedPayload=JSON.stringify(update.payload);
   if(enc.encode(serializedPayload).length>1_500_000)return reply({error:"حجم بيانات الوحدة أكبر من الحد المسموح."},413);
   byModule.set(moduleKey,{module:moduleKey,expectedRevision:update.expectedRevision,payload:serializedPayload});
  }
  if(INITIALIZABLE_MODULE_KEYS.some(moduleKey=>!byModule.has(moduleKey)))return reply({error:"لم يتم إرسال كل وحدات الشركة القابلة للكتابة."},400);
  if(enc.encode(JSON.stringify(updates)).length>4_500_000)return reply({error:"حجم التهيئة متعددة الوحدات أكبر من الحد المسموح."},413);
  const normalized=INITIALIZABLE_MODULE_KEYS.map(moduleKey=>byModule.get(moduleKey));
  const now=new Date().toISOString(),statements=[];
  for(const item of normalized){
   if(item.expectedRevision===0){
    statements.push(env.DB.prepare("INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at) SELECT ?, ?, 1, ?, ? WHERE NOT EXISTS(SELECT 1 FROM tenant_module_data WHERE tenant_id=? AND module_key=?) AND EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role='owner') ON CONFLICT(tenant_id,module_key) DO NOTHING").bind(session.tenant,item.module,item.payload,now,session.tenant,item.module,session.sub,session.tenant));
    statements.push(env.DB.prepare("INSERT INTO tenant_module_write_guard(id,success) VALUES(1,changes())"));
   }else{
    statements.push(env.DB.prepare("INSERT INTO tenant_module_write_guard(id,success) SELECT 1, CASE WHEN EXISTS(SELECT 1 FROM tenant_module_data WHERE tenant_id=? AND module_key=? AND revision=?) AND EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role='owner') THEN 1 ELSE 0 END").bind(session.tenant,item.module,item.expectedRevision,session.sub,session.tenant));
   }
   statements.push(env.DB.prepare("DELETE FROM tenant_module_write_guard WHERE id=1"));
  }
  try{await env.DB.batch(statements)}catch(error){
   if(/CHECK constraint failed/i.test(String(error?.message||error)))return reply({error:"تغيرت بيانات أو إصدارات إحدى الوحدات أثناء التهيئة؛ تم إلغاء العملية كاملة ولم تُكتب أي وحدة.",conflict:true},409);
   throw error;
  }
  return reply({ok:true,updatedAt:now,revisions:Object.fromEntries(normalized.map(item=>[item.module,item.expectedRevision===0?1:item.expectedRevision]))});
 }

 if(req.method==="POST"&&path==="/api/modules/transaction"){
  const parsed=await readJsonLimited(req,4_500_000);if(parsed.error)return reply({error:parsed.error==="too_large"?"حجم طلب الوحدات أكبر من الحد المسموح.":"صيغة JSON غير صالحة."},parsed.error==="too_large"?413:400);const body=parsed.value,updates=body?.updates;
  if(!Array.isArray(updates)||updates.length<1||updates.length>8)return reply({error:"أرسل من وحدة إلى ثماني وحدات في العملية الواحدة."},400);
  const scope=await getBranchScope(env,session);
  if(!scope.isOwner&&!scope.codes.size)return reply({error:"لم يتم تعيين أي فرع نشط لحسابك. تواصل مع مالك الشركة."},403);
  const seen=new Set(),normalized=[];
  for(const update of updates){
   const moduleKey=typeof update?.module==="string"?update.module.toLowerCase():"";
   if(!MODULE_KEYS.includes(moduleKey)||seen.has(moduleKey)||!Number.isSafeInteger(update.expectedRevision)||update.expectedRevision<0||!isRecord(update.payload))return reply({error:"بيانات إحدى الوحدات غير صالحة أو مكررة."},400);
   seen.add(moduleKey);
   if(!await hasModuleAccess(session,moduleKey,"write",env))return reply({error:"لا تملك صلاحية تعديل وحدة "+moduleKey+"."},403);
   const current=await env.DB.prepare("SELECT revision,payload FROM tenant_module_data WHERE tenant_id=? AND module_key=?").bind(session.tenant,moduleKey).first();
   if(current&&Number(current.revision)!==update.expectedRevision)return reply({error:"توجد تعديلات أحدث على وحدة "+moduleKey+". أعد تحميل البيانات قبل الحفظ.",conflict:true},409);
   if(!current&&update.expectedRevision!==0)return reply({error:"لم يتم تهيئة وحدة "+moduleKey+" أو تغير إصدارها. أعد التحميل.",conflict:true},409);
   let existingPayload={};
   if(current){try{existingPayload=JSON.parse(current.payload)}catch{return reply({error:"بيانات الوحدة "+moduleKey+" غير قابلة للقراءة."},500)}if(!isRecord(existingPayload))return reply({error:"بنية بيانات الوحدة "+moduleKey+" غير صالحة."},500)}
   let mergedPayload;
   try{mergedPayload=mergeBranchScopedPayload(moduleKey,existingPayload,update.payload,scope)}
   catch(error){if(error?.code==="BRANCH_ACCESS_DENIED")return reply({error:error.message},403);return reply({error:"بيانات إحدى الوحدات غير صالحة."},400)}
   const serializedPayload=JSON.stringify(mergedPayload);
   if(enc.encode(serializedPayload).length>1_500_000)return reply({error:"حجم بيانات الوحدة بعد دمج بيانات الفروع أكبر من الحد المسموح."},413);
   normalized.push({module:moduleKey,expectedRevision:update.expectedRevision,payload:serializedPayload});
  }
  if(enc.encode(JSON.stringify(updates)).length>4_500_000)return reply({error:"حجم العملية متعددة الوحدات أكبر من الحد المسموح."},413);
  const now=new Date().toISOString(),statements=[];
  for(const item of normalized){
   statements.push(env.DB.prepare("INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at) SELECT ?, ?, 1, ?, ? WHERE (?=0 OR EXISTS(SELECT 1 FROM tenant_module_data WHERE tenant_id=? AND module_key=?)) AND EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role=?) AND (?='owner' OR EXISTS(SELECT 1 FROM tenant_module_permissions WHERE tenant_id=? AND user_id=? AND module_key=? AND can_write=1)) ON CONFLICT(tenant_id,module_key) DO UPDATE SET payload=excluded.payload,revision=tenant_module_data.revision+1,updated_at=excluded.updated_at WHERE tenant_module_data.revision=?").bind(session.tenant,item.module,item.payload,now,item.expectedRevision,session.tenant,item.module,session.sub,session.tenant,session.role,session.role,session.tenant,session.sub,item.module,item.expectedRevision));
   statements.push(env.DB.prepare("INSERT INTO tenant_module_write_guard(id,success) VALUES(1,changes())"));
   statements.push(env.DB.prepare("DELETE FROM tenant_module_write_guard WHERE id=1"));
  }
  try{await env.DB.batch(statements)}catch(error){
   if(/CHECK constraint failed/i.test(String(error?.message||error)))return reply({error:"تعارض في إصدار إحدى الوحدات أو تغيرت صلاحيات الوصول؛ تم إلغاء العملية كاملة ولم تُحفظ أي وحدة.",conflict:true},409);
   throw error;
  }
  return reply({ok:true,updatedAt:now,revisions:Object.fromEntries(normalized.map(item=>[item.module,item.expectedRevision+1]))});
 }
 const moduleVersionsMatch=path.match(/^\/api\/modules\/([a-z-]+)\/versions$/i);
 if(moduleVersionsMatch){
  const moduleKey=moduleVersionsMatch[1].toLowerCase();
  if(req.method!=="GET")return reply({error:"طريقة الطلب غير مدعومة."},405);
  if(!MODULE_KEYS.includes(moduleKey))return reply({error:"الوحدة المطلوبة غير معتمدة."},404);
  if(!await hasModuleAccess(session,moduleKey,"read",env))return reply({error:"لا تملك صلاحية قراءة سجل إصدارات هذه الوحدة."},403);
  const rows=await env.DB.prepare("WITH access AS (SELECT 1 FROM users u WHERE u.id=? AND u.tenant_id=? AND u.is_active=1 AND (u.role='owner' OR EXISTS(SELECT 1 FROM tenant_module_permissions p WHERE p.tenant_id=u.tenant_id AND p.user_id=u.id AND p.module_key=? AND p.can_read=1))) SELECT v.revision,v.updated_at,v.archived_at,CASE WHEN EXISTS(SELECT 1 FROM access) THEN 1 ELSE 0 END AS authorized FROM (SELECT 1) AS request_guard LEFT JOIN tenant_module_data_versions v ON v.tenant_id=? AND v.module_key=? AND EXISTS(SELECT 1 FROM access) ORDER BY v.revision DESC LIMIT 20").bind(session.sub,session.tenant,moduleKey,session.tenant,moduleKey).all();
  const resultRows=rows.results||[];
  if(Number(resultRows[0]?.authorized)!==1)return reply({error:"لا تملك صلاحية قراءة سجل إصدارات هذه الوحدة أو تم إيقاف حسابك."},403);
  const versions=resultRows.filter(row=>row.revision!==null&&row.revision!==undefined).map(row=>({revision:row.revision,updatedAt:row.updated_at,archivedAt:row.archived_at}));
  return reply({module:moduleKey,versions});
 }

 const moduleRestoreMatch=path.match(/^\/api\/modules\/([a-z-]+)\/restore$/i);
 if(moduleRestoreMatch){
  const moduleKey=moduleRestoreMatch[1].toLowerCase();
  if(req.method!=="POST")return reply({error:"طريقة الطلب غير مدعومة."},405);
  if(!MODULE_KEYS.includes(moduleKey))return reply({error:"الوحدة المطلوبة غير معتمدة."},404);
  if(!INITIALIZABLE_MODULE_KEYS.includes(moduleKey))return reply({error:"لا يمكن استعادة وحدة التقارير لأنها للقراءة فقط."},403);
  if(!canManageCompanyData(session))return reply({error:"استعادة إصدارات الوحدات متاحة لمالك الشركة فقط."},403);
  const parsed=await readJsonRecord(req,16_384);
  if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);
  const body=parsed.value;
  if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||!Number.isSafeInteger(body.targetRevision)||body.targetRevision<1||body.targetRevision===body.expectedRevision)return reply({error:"حدد الإصدار الحالي والإصدار السابق المطلوب استعادته بصورة صحيحة."},400);
  const now=new Date().toISOString();
  const restored=await env.DB.prepare("UPDATE tenant_module_data SET payload=(SELECT payload FROM tenant_module_data_versions WHERE tenant_id=? AND module_key=? AND revision=?),revision=revision+1,updated_at=? WHERE tenant_id=? AND module_key=? AND revision=? AND EXISTS(SELECT 1 FROM tenant_module_data_versions WHERE tenant_id=? AND module_key=? AND revision=?) AND EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role='owner') RETURNING revision,payload,updated_at").bind(session.tenant,moduleKey,body.targetRevision,now,session.tenant,moduleKey,body.expectedRevision,session.tenant,moduleKey,body.targetRevision,session.sub,session.tenant).first();
  if(!restored)return reply({error:"تعذرت الاستعادة: الإصدار المطلوب غير موجود أو تغير الإصدار الحالي. حدّث السجل وحاول مجددًا.",conflict:true},409);
  let restoredPayload;try{restoredPayload=JSON.parse(restored.payload)}catch{return reply({error:"تعذر التحقق من بيانات الإصدار المستعاد."},500)}
  if(!isRecord(restoredPayload))return reply({error:"بنية بيانات الإصدار المستعاد غير صالحة."},500);
  return reply({ok:true,module:moduleKey,revision:restored.revision,restoredFrom:body.targetRevision,updatedAt:restored.updated_at,payload:restoredPayload});
 }

 const moduleDataMatch=path.match(/^\/api\/modules\/([a-z-]+)\/data$/i);
 if(moduleDataMatch){
  const moduleKey=moduleDataMatch[1].toLowerCase();
  if(!MODULE_KEYS.includes(moduleKey))return reply({error:"الوحدة المطلوبة غير معتمدة."},404);
  if(req.method!=="GET"&&req.method!=="PUT")return reply({error:"طريقة الطلب غير مدعومة."},405);
  const access=req.method==="PUT"?"write":"read";
  if(!await hasModuleAccess(session,moduleKey,access,env))return reply({error:"لا تملك صلاحية "+(access==="write"?"تعديل":"قراءة")+" هذه الوحدة."},403);
  const scope=await getBranchScope(env,session);
  if(!scope.isOwner&&!scope.codes.size)return reply({error:"لم يتم تعيين أي فرع نشط لحسابك. تواصل مع مالك الشركة."},403);
  if(req.method==="GET"){
   const row=await env.DB.prepare("WITH access AS (SELECT 1 FROM users u WHERE u.id=? AND u.tenant_id=? AND u.is_active=1 AND (u.role='owner' OR EXISTS(SELECT 1 FROM tenant_module_permissions p WHERE p.tenant_id=u.tenant_id AND p.user_id=u.id AND p.module_key=? AND p.can_read=1))) SELECT d.revision,d.payload,d.updated_at,CASE WHEN EXISTS(SELECT 1 FROM access) THEN 1 ELSE 0 END AS authorized FROM (SELECT 1) AS request_guard LEFT JOIN tenant_module_data d ON d.tenant_id=? AND d.module_key=? AND EXISTS(SELECT 1 FROM access)").bind(session.sub,session.tenant,moduleKey,session.tenant,moduleKey).first();
   if(Number(row?.authorized)!==1)return reply({error:"لا تملك صلاحية قراءة هذه الوحدة أو تم إيقاف حسابك."},403);
   if(row.revision===null||row.revision===undefined)return reply({module:moduleKey,revision:0,payload:{},updatedAt:null});
   let payload;try{payload=JSON.parse(row.payload)}catch{return reply({error:"بيانات الوحدة غير قابلة للقراءة."},500)}
   if(!isRecord(payload))return reply({error:"بنية بيانات الوحدة غير صالحة."},500);
   const scopedPayload=filterBranchScopedPayload(moduleKey,payload,scope.codes);
   return reply({module:moduleKey,revision:row.revision,payload:scopedPayload,updatedAt:row.updated_at});
  }
  const parsed=await readJsonLimited(req,1_600_000);if(parsed.error)return reply({error:parsed.error==="too_large"?"حجم طلب الوحدة أكبر من الحد المسموح.":"صيغة JSON غير صالحة."},parsed.error==="too_large"?413:400);const body=parsed.value;
  if(!body||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||!isRecord(body.payload))return reply({error:"بيانات الحفظ أو رقم الإصدار غير صالحة."},400);
  const current=await env.DB.prepare("SELECT revision,payload FROM tenant_module_data WHERE tenant_id=? AND module_key=?").bind(session.tenant,moduleKey).first();
  if(current&&Number(current.revision)!==body.expectedRevision)return reply({error:"توجد تعديلات أحدث على هذه الوحدة. أعد تحميل البيانات قبل الحفظ.",conflict:true},409);
  if(!current&&body.expectedRevision!==0)return reply({error:"تغيرت بيانات الوحدة أو لم يتم تهيئة إصدارها. أعد التحميل.",conflict:true},409);
  let existingPayload={};
  if(current){try{existingPayload=JSON.parse(current.payload)}catch{return reply({error:"بيانات الوحدة غير قابلة للقراءة."},500)}if(!isRecord(existingPayload))return reply({error:"بنية بيانات الوحدة الحالية غير صالحة."},500)}
  let mergedPayload;
  try{mergedPayload=mergeBranchScopedPayload(moduleKey,existingPayload,body.payload,scope)}
  catch(error){if(error?.code==="BRANCH_ACCESS_DENIED")return reply({error:error.message},403);return reply({error:"بيانات الوحدة غير صالحة."},400)}
  const payload=JSON.stringify(mergedPayload),size=enc.encode(payload).length;
  if(size>1_500_000)return reply({error:"حجم بيانات الوحدة بعد دمج بيانات الفروع أكبر من الحد المسموح."},413);
  const now=new Date().toISOString();
  if(!current){
   const inserted=await env.DB.prepare("INSERT INTO tenant_module_data(tenant_id,module_key,revision,payload,updated_at) SELECT ?, ?, 1, ?, ? WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role=?) AND (?='owner' OR EXISTS(SELECT 1 FROM tenant_module_permissions WHERE tenant_id=? AND user_id=? AND module_key=? AND can_write=1)) ON CONFLICT(tenant_id,module_key) DO NOTHING").bind(session.tenant,moduleKey,payload,now,session.sub,session.tenant,session.role,session.role,session.tenant,session.sub,moduleKey).run();
   if(!inserted.meta?.changes)return reply({error:"تغيرت صلاحياتك أو بيانات الوحدة أثناء الحفظ. حدّث الجلسة والبيانات قبل المحاولة مجددًا.",conflict:true},409);
   return reply({ok:true,module:moduleKey,revision:1,updatedAt:now});
  }
  const updated=await env.DB.prepare("UPDATE tenant_module_data SET payload=?,revision=revision+1,updated_at=? WHERE tenant_id=? AND module_key=? AND revision=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND tenant_id=? AND is_active=1 AND role=?) AND (?='owner' OR EXISTS(SELECT 1 FROM tenant_module_permissions WHERE tenant_id=? AND user_id=? AND module_key=? AND can_write=1))").bind(payload,now,session.tenant,moduleKey,body.expectedRevision,session.sub,session.tenant,session.role,session.role,session.tenant,session.sub,moduleKey).run();
  if(!updated.meta?.changes)return reply({error:"تغيرت صلاحياتك أو بيانات الوحدة أثناء الحفظ. حدّث الجلسة والبيانات قبل المحاولة مجددًا.",conflict:true},409);
  return reply({ok:true,module:moduleKey,revision:body.expectedRevision+1,updatedAt:now});
 }
 const employeeMatch=path.match(/^\/api\/users\/([0-9a-f-]{36})$/i);
 if(req.method==="PATCH"&&employeeMatch){
  if(!canManageCompanyData(session))return reply({error:"تعديل الموظفين متاح لمالك الشركة فقط."},403);
  const parsed=await readJsonRecord(req,16_384);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value;
  const role=body.role===undefined?null:String(body.role),active=body.isActive===undefined?null:body.isActive;
  const allowedRoles=["admin","accountant","inventory","sales","cashier","viewer"];
  if((role!==null&&!allowedRoles.includes(role))||(active!==null&&typeof active!=="boolean")||(role===null&&active===null))return reply({error:"بيانات تعديل الموظف غير صالحة."},400);
  const current=await env.DB.prepare("SELECT id,role,is_active FROM users WHERE id=? AND tenant_id=?").bind(employeeMatch[1],session.tenant).first();
  if(!current)return reply({error:"الموظف غير موجود داخل شركتك."},404);
  if(current.role==="owner")return reply({error:"لا يمكن تغيير حساب مالك الشركة من إدارة الموظفين."},403);
  const nextRole=role??current.role,nextActive=active===null?Number(current.is_active):Number(active);
  const result=await env.DB.prepare("UPDATE users SET role=?,is_active=? WHERE id=? AND tenant_id=? AND role!='owner'").bind(nextRole,nextActive,employeeMatch[1],session.tenant).run();
  if(!result.meta.changes)return reply({error:"لم يتم تعديل الموظف."},409);
  return reply({ok:true,user:{id:employeeMatch[1],role:nextRole,is_active:!!nextActive}});
 }
 if(req.method==="GET"&&path==="/api/users"){
  const rows=await env.DB.prepare("SELECT id,email,role,is_active,created_at FROM users WHERE tenant_id=? ORDER BY created_at ASC").bind(session.tenant).all();
  return reply({users:(rows.results||[]).map(u=>({...u,is_active:!!u.is_active}))});
 }
 if(req.method==="POST"&&path==="/api/users"){
  const parsed=await readJsonRecord(req,16_384);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value;
  const email=String(body.email||"").trim().toLowerCase(),password=String(body.password||""),role=String(body.role||"");
  const allowedRoles=["admin","accountant","inventory","sales","cashier","viewer"];
  if(!validEmail(email)||password.length<12||password.length>200||!allowedRoles.includes(role))return reply({error:"أدخل بريدًا صحيحًا وكلمة مرور لا تقل عن 12 حرفًا ودورًا معتمدًا."},400);
  const exists=await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();if(exists)return reply({error:"هذا البريد مسجل بالفعل."},409);
  const id=crypto.randomUUID(),salt=crypto.getRandomValues(new Uint8Array(16)),hash=await passwordHash(password,salt),createdAt=new Date().toISOString();
  try{await env.DB.prepare("INSERT INTO users(id,tenant_id,email,password_salt,password_hash,role,created_at,is_active) VALUES(?,?,?,?,?,?,?,1)").bind(id,session.tenant,email,b64u(salt),hash,role,createdAt).run()}catch{return reply({error:"تعذر إنشاء حساب الموظف."},409)}
  return reply({ok:true,user:{id,email,role,is_active:true,created_at:createdAt}},201);
 }

 if(req.method==="GET"&&path==="/api/data"){
  const row=await env.DB.prepare("SELECT revision,payload,updated_at FROM app_data WHERE tenant_id=?").bind(session.tenant).first();
  if(!row)return reply({error:"لا توجد مساحة بيانات لهذه الشركة."},404);
  let payload;try{payload=JSON.parse(row.payload)}catch{return reply({error:"بيانات السحابة غير قابلة للقراءة."},500)}
  return reply({revision:row.revision,payload,updatedAt:row.updated_at,companyId:session.tenant});
 }
 if(req.method==="GET"&&path==="/api/versions"){
  const rows=await env.DB.prepare("SELECT revision,updated_at,archived_at FROM app_data_versions WHERE tenant_id=? ORDER BY revision DESC LIMIT 20").bind(session.tenant).all();
  return reply({versions:rows.results||[]});
 }
 if(req.method==="POST"&&path==="/api/restore"){
  if(!canManageCompanyData(session))return reply({error:"هذه العملية متاحة لمالك الشركة فقط حتى اكتمال نظام صلاحيات الموظفين."},403);
  const parsed=await readJsonRecord(req,16_384);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value;
  if(!Number.isSafeInteger(body.expectedRevision)||!Number.isSafeInteger(body.targetRevision)||body.targetRevision<0||body.targetRevision===body.expectedRevision)return reply({error:"حدد إصدارًا سابقًا صالحًا للاستعادة."},400);
  const now=new Date().toISOString();
  const results=await env.DB.batch([
   env.DB.prepare("INSERT OR REPLACE INTO app_data_versions(tenant_id,revision,payload,updated_at,archived_at) SELECT tenant_id,revision,payload,updated_at,? FROM app_data WHERE tenant_id=? AND revision=?").bind(now,session.tenant,body.expectedRevision),
   env.DB.prepare("UPDATE app_data SET payload=(SELECT payload FROM app_data_versions WHERE tenant_id=? AND revision=?),revision=revision+1,updated_at=? WHERE tenant_id=? AND revision=? AND EXISTS(SELECT 1 FROM app_data_versions WHERE tenant_id=? AND revision=?)").bind(session.tenant,body.targetRevision,now,session.tenant,body.expectedRevision,session.tenant,body.targetRevision)
  ]);
  if(!results[1].meta.changes)return reply({error:"تعذر الاستعادة: الإصدار المطلوب غير موجود أو تغيرت بيانات الشركة على جهاز آخر. حدّث قائمة النسخ وحاول مجددًا.",conflict:true},409);
  await env.DB.prepare("DELETE FROM app_data_versions WHERE tenant_id=? AND revision NOT IN (SELECT revision FROM app_data_versions WHERE tenant_id=? ORDER BY revision DESC LIMIT 20)").bind(session.tenant,session.tenant).run();
  const row=await env.DB.prepare("SELECT revision FROM app_data WHERE tenant_id=?").bind(session.tenant).first();
  return reply({ok:true,revision:row.revision,restoredFrom:body.targetRevision,updatedAt:now});
 }
 if(req.method==="PUT"&&path==="/api/data"){
  if(!canManageCompanyData(session))return reply({error:"رفع أو تعديل بيانات الشركة متاح لمالك الشركة فقط حتى اكتمال نظام صلاحيات الموظفين."},403);
  const parsed=await readJsonRecord(req,4_600_000);if(parsed.error)return reply({error:jsonInputError(parsed)},parsed.status);const body=parsed.value;
  if(!Number.isSafeInteger(body.expectedRevision)||!validPayload(body.payload))return reply({error:"بيانات المزامنة غير مكتملة أو تحتوي على حقول غير معتمدة."},400);
  const size=enc.encode(JSON.stringify(body.payload)).length;if(size>4_500_000)return reply({error:"حجم البيانات أكبر من الحد المسموح."},413);
  const now=new Date().toISOString(),payload=JSON.stringify(body.payload);
  const results=await env.DB.batch([
   env.DB.prepare("INSERT INTO app_data_versions(tenant_id,revision,payload,updated_at,archived_at) SELECT tenant_id,revision,payload,updated_at,? FROM app_data WHERE tenant_id=? AND revision=?").bind(now,session.tenant,body.expectedRevision),
   env.DB.prepare("UPDATE app_data SET payload=?,revision=revision+1,updated_at=? WHERE tenant_id=? AND revision=?").bind(payload,now,session.tenant,body.expectedRevision),
   env.DB.prepare("DELETE FROM app_data_versions WHERE tenant_id=? AND revision NOT IN (SELECT revision FROM app_data_versions WHERE tenant_id=? ORDER BY revision DESC LIMIT 20)").bind(session.tenant,session.tenant)
  ]);
  if(!results[1].meta.changes)return reply({error:"حدث تحديث من جهاز آخر. أعد تحميل بيانات السحابة قبل الحفظ.",conflict:true},409);
  const row=await env.DB.prepare("SELECT revision FROM app_data WHERE tenant_id=?").bind(session.tenant).first();
  return reply({ok:true,revision:row.revision,updatedAt:now});
 }
 return reply({error:"Not found."},404);
}
export default {fetch(req,env){return route(req,env).catch(()=>json({error:"حدث خطأ داخلي في خدمة المزامنة."},500,req))}};
