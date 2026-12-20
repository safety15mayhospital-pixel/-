(() => {
  const doc = globalThis.document;
  const win = globalThis.window || globalThis;
  if (!doc?.addEventListener) return;
  let interacted = false;
  const insideCloudPanel = target => Boolean(target?.closest?.('#hesabatakCloudPanel') || target?.closest?.('#hsmModuleHistoryPanel'));
  const markInteraction = event => { if (!insideCloudPanel(event?.target)) interacted = true; };
  doc.addEventListener('input', markInteraction, true);
  doc.addEventListener('change', markInteraction, true);
  doc.addEventListener('submit', markInteraction, true);
  doc.addEventListener('click', event => {
    if (insideCloudPanel(event?.target)) return;
    if (event?.target?.closest?.('button,[role="button"],[data-action]')) interacted = true;
  }, true);
  function deferReload() {
    if (!interacted) return false;
    if (!doc.getElementById('hscCloudReloadNotice')) {
      const notice = doc.createElement('aside');
      notice.id = 'hscCloudReloadNotice';
      notice.setAttribute('role', 'alert');
      notice.style.cssText = 'position:fixed;z-index:99999;left:12px;right:12px;bottom:12px;padding:14px;border:1px solid #c78a25;border-radius:10px;background:#fff8e8;color:#67450c;box-shadow:0 4px 18px #0002;font:14px Tahoma,Arial;display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap';
      const message = doc.createElement('span');
      message.textContent = 'تم تحميل نسخة سحابية أحدث. أبقينا الصفحة مفتوحة، لكن لن نقبل حفظ لقطة قديمة فوقها. انسخ تفاصيل أي إدخال أو فاتورة غير محفوظة خارج الصفحة، ثم حدّث.';
      const button = doc.createElement('button');
      button.type = 'button';
      button.textContent = 'تحديث الصفحة';
      button.style.cssText = 'padding:9px 14px;border:0;border-radius:7px;background:#805515;color:#fff;font-weight:bold;cursor:pointer';
      button.addEventListener('click', () => {
        const confirmed = typeof win.confirm === 'function' && win.confirm('تأكد أنك نسخت تفاصيل أي إدخال أو فاتورة غير محفوظة؛ تحديث الصفحة سيزيل المسودة من الشاشة ويحمّل أحدث بيانات السحابة. متابعة؟');
        if (confirmed) win.location.reload();
      });
      notice.appendChild(message);
      notice.appendChild(button);
      doc.body?.appendChild(notice);
    }
    return true;
  }
  win.HesabatakCloudReloadGuard = Object.freeze({ deferReload, hasInteracted: () => interacted });
})();