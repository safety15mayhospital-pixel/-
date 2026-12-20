(()=>{'use strict';
 function normalize(value){
  const configured=String(value??'').trim();
  let parsed;try{parsed=new URL(configured)}catch{throw new TypeError('رابط خدمة السحابة غير صالح.')}
  const localHost=['localhost','127.0.0.1','[::1]'].includes(parsed.hostname);
  if(parsed.protocol!=='https:'&&!(parsed.protocol==='http:'&&localHost))throw new Error('اتصال السحابة يتطلب HTTPS؛ يسمح بـ HTTP على localhost للتطوير فقط.');
  if(parsed.username||parsed.password||parsed.search||parsed.hash)throw new Error('رابط خدمة السحابة لا يجب أن يحتوي بيانات دخول أو معاملات URL.');
  return parsed.origin+parsed.pathname.replace(/\/+$/,'');
 }
 globalThis.HesabatakCloudApiBase=Object.freeze({normalize});
})();