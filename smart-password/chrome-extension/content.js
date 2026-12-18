(() => {
  if (window.__smartPasswordContentLoaded) return;
  window.__smartPasswordContentLoaded = true;

  function findLoginForm() {
    const password = [...document.querySelectorAll('input[type="password"]')]
      .find(el => !el.disabled && el.getClientRects().length);
    if (!password) return null;
    const form = password.form || password.closest("form") || document;
    const username = [...form.querySelectorAll('input:not([type]),input[type="text"],input[type="email"],input[autocomplete="username"],input[type="tel"]')]
      .find(el => !el.disabled && el.getClientRects().length);
    return {username,password};
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "SMART_PASSWORD_GET_FORM") {
      const fields=findLoginForm();
      sendResponse({ok:true,hostname:location.hostname,hasLoginForm:!!fields,
        username:fields?.username?.value || ""});
      return;
    }
    if (message?.type === "SMART_PASSWORD_FILL") {
      const fields=findLoginForm();
      if (!fields) { sendResponse({ok:false,error:"لم يتم العثور على نموذج تسجيل دخول ظاهر."}); return; }
      const setNativeValue=(element,value)=>{
        const setter=Object.getOwnPropertyDescriptor(
          element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
          "value"
        )?.set;
        setter ? setter.call(element,value) : element.value=value;
        element.dispatchEvent(new Event("input",{bubbles:true}));
        element.dispatchEvent(new Event("change",{bubbles:true}));
      };
      if (fields.username) setNativeValue(fields.username,message.username || "");
      setNativeValue(fields.password,message.password || "");
      sendResponse({ok:true});
    }
  });
})();
