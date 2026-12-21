(()=>{'use strict';
const ID_KEY='hesabatak_device_id_v1';
const NAME_KEY='hesabatak_device_name_v1';
function randomId(){
 const bytes=new Uint8Array(16);
 if(globalThis.crypto?.getRandomValues)globalThis.crypto.getRandomValues(bytes);
 else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);
 bytes[6]=(bytes[6]&0x0f)|0x40;
 bytes[8]=(bytes[8]&0x3f)|0x80;
 const hex=[...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
 return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
}
function currentId(){
 let id='';
 try{id=localStorage.getItem(ID_KEY)||''}catch{}
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)){
  id=randomId();
  try{localStorage.setItem(ID_KEY,id)}catch{}
 }
 return id;
}
function platform(){
 const value=String(navigator.userAgentData?.platform||navigator.platform||'جهاز غير محدد').trim();
 return value.slice(0,80)||'جهاز غير محدد';
}
function suggestedName(){
 const value=platform();
 if(/win/i.test(value))return 'كمبيوتر Windows';
 if(/mac/i.test(value))return 'جهاز Mac';
 if(/android/i.test(value))return 'موبايل Android';
 if(/iphone|ipad|ios/i.test(value))return 'جهاز Apple';
 return 'جهاز الشركة';
}
function get(){
 let name='';
 try{name=localStorage.getItem(NAME_KEY)||''}catch{}
 if(!name){name=suggestedName();try{localStorage.setItem(NAME_KEY,name)}catch{}}
 return {
  deviceId:currentId(),
  deviceName:String(name).trim().slice(0,80)||'جهاز الشركة',
  devicePlatform:platform(),
  userAgent:String(navigator.userAgent||'').slice(0,512)
 };
}
function rename(value){
 const name=String(value||'').trim();
 if(name.length<2||name.length>80)throw new TypeError('اسم الجهاز يجب أن يكون من حرفين إلى 80 حرفًا.');
 localStorage.setItem(NAME_KEY,name);
 return get();
}
globalThis.HesabatakDeviceIdentity=Object.freeze({get,rename});
})();