(()=>{'use strict';
 const isLoopback=host=>['localhost','127.0.0.1','[::1]'].includes(host);
 function pageLocation(){return globalThis.location||{protocol:'https:',hostname:'',port:''}}
 function isPrivateIPv4(host){
  const parts=String(host||'').split('.');
  if(parts.length!==4||parts.some(part=>!/^[0-9]{1,3}$/.test(part)||Number(part)>255))return false;
  const [a,b]=parts.map(Number);
  return a===10||(a===192&&b===168)||(a===172&&b>=16&&b<=31);
 }
 function localServerApi(){
  const page=pageLocation(),host=page.hostname;
  if(page.protocol!=='http:'||page.port!=='8080'||!(isLoopback(host)||isPrivateIPv4(host)))return '';
  return page.protocol+'//'+host+':8787';
 }
 function defaultApi(fallback){return localServerApi()||fallback}
 function normalize(value){
  const configured=String(value??'').trim();
  let parsed;try{parsed=new URL(configured)}catch{throw new TypeError('رابط خدمة السحابة غير صالح.')}
  const localHost=isLoopback(parsed.hostname);
  const page=pageLocation(),sameLanServer=parsed.protocol==='http:'&&page.protocol==='http:'&&parsed.hostname===page.hostname&&isPrivateIPv4(parsed.hostname)&&parsed.port==='8787'&&page.port==='8080';
  if(parsed.protocol!=='https:'&&!(parsed.protocol==='http:'&&(localHost||sameLanServer)))throw new Error('اتصال السيرفر المحلي مسموح فقط من رابط البرنامج على نفس الجهاز أو الشبكة الداخلية.');
  if(parsed.username||parsed.password||parsed.search||parsed.hash)throw new Error('رابط خدمة السحابة لا يجب أن يحتوي بيانات دخول أو معاملات URL.');
  return parsed.origin+parsed.pathname.replace(/\/+$/,'');
 }
 globalThis.HesabatakCloudApiBase=Object.freeze({normalize,defaultApi,isLocalServer:()=>Boolean(localServerApi())});
})();