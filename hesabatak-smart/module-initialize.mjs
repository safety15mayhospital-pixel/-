const TOKEN_KEY = 'hesabatak_cloud_token_v1';

const button = globalThis.document?.getElementById?.('hscInitModules') || null;
const status = globalThis.document?.getElementById?.('hscMsg') || null;
const isOperationsPage = Boolean(globalThis.document?.getElementById?.('saveDoc'));

if (button && status && isOperationsPage) {
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    if (!globalThis.sessionStorage?.getItem?.(TOKEN_KEY)) {
      status.textContent = 'سجّل الدخول إلى حساب مالك الشركة أولًا.';
      return;
    }
    const cloud = globalThis.HesabatakModuleCloud;
    if (!cloud || typeof cloud.backfillLegacy !== 'function') {
      status.textContent = 'مسار ترحيل بيانات الشركة القديمة غير متاح. حدّث الصفحة بعد نشر خدمة السحابة الجديدة.';
      return;
    }
    const confirmed = typeof globalThis.confirm === 'function' &&
      globalThis.confirm(
        'سيقرأ النظام النسخة السحابية القديمة للشركة ويقسمها إلى وحدات محاسبة ومبيعات ومشتريات ومخزون وخزينة وتصنيع وكاشير وعملاء وتقارير. ' +
        'لن تُحذف النسخة القديمة، ولن تُستبدل أي وحدة موجودة. إذا كانت الوحدات مهيأة بالفعل سيتوقف الترحيل دون تغيير. هل تريد المتابعة؟'
      );
    if (!confirmed) return;

    button.disabled = true;
    status.textContent = 'جارٍ فحص النسخة السحابية القديمة ثم ترحيلها كوحدة ذرية واحدة...';
    try {
      const result = await cloud.backfillLegacy();
      const modules = Object.entries(result.modules)
        .map(([name, value]) => name + ': ' + String(value.records ?? 0) + ' سجل')
        .join(' | ');
      status.textContent =
        'نجح ترحيل بيانات الشركة القديمة. المصدر: الإصدار ' + result.sourceRevision +
        '. الوحدات: ' + modules +
        '. النسخة السحابية القديمة محفوظة كما هي. افتح «النسخ السابقة للوحدات السحابية» ثم اضغط «تنزيل بيانات الشركة إلى هذا الجهاز» لحفظ نسخة محلية آمنة وتنزيل الدفتر الموحد.';
      button.hidden = true;
    } catch (error) {
      if (error?.status === 403) {
        status.textContent = 'ترحيل بيانات الشركة متاح لمالك الشركة فقط. لم يتم تغيير أي بيانات.';
      } else if (error?.status === 404) {
        status.textContent = 'لم نعثر على نسخة سحابية قديمة لهذه الشركة. لم يتم إنشاء وحدات فارغة؛ تحقق من حساب الشركة.';
      } else if (error?.status === 409 || error?.conflict) {
        status.textContent = error?.message || 'توجد وحدات مهيأة بالفعل أو حدث تعارض. لم يتم استبدال أي بيانات.';
      } else if (error?.status === 413) {
        status.textContent = error.message + ' لم يتم تغيير أي بيانات.';
      } else {
        status.textContent = 'تعذر ترحيل البيانات: ' + (error?.message || 'خطأ غير معروف') + '. لم يتم تأكيد أي تغيير.';
      }
    } finally {
      button.disabled = false;
    }
  });
} else if (button) {
  button.hidden = true;
}
