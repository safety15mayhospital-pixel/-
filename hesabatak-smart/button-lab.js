(function () {
  'use strict';
  if (window.HesabatakButtonLab || !document.body) return;

  var STORAGE_KEY = 'afs_button_lab_v1';
  var CONTROL_SELECTOR = 'button, a[href], input[type="button"], input[type="submit"], input[type="reset"], [role="button"], summary, [onclick]';
  var WAIT_MS = 1500;
  var MAX_RECORDS = 100;
  var pending = new Map();
  var mutationObserver = null;
  var host = document.createElement('div');
  host.id = 'afs-button-lab-host';
  host.setAttribute('aria-label', 'فاحص أزرار الفتح سمارت');
  host.style.cssText = 'all:initial;position:relative;display:block;width:fit-content;max-width:calc(100% - 28px);margin:18px 14px 12px auto;z-index:10;direction:rtl;';
  var root = host.attachShadow({ mode: 'open' });

  function loadState() {
    try {
      var parsed = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '{}');
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.records)) {
        return { active: parsed.active === true, records: parsed.records.slice(-MAX_RECORDS) };
      }
    } catch (_) {}
    return { active: false, records: [] };
  }

  var state = loadState();

  function saveState() {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function nodeText(element) {
    if (!element) return '';
    var value = element.getAttribute('aria-label') || element.getAttribute('title') ||
      (element.value && String(element.value)) || element.innerText || element.textContent || '';
    return String(value).replace(/\s+/g, ' ').trim().slice(0, 110);
  }

  function elementDescription(element) {
    if (!element) return 'عنصر غير معروف';
    var label = nodeText(element) || 'زر بدون اسم واضح';
    var id = element.id ? '#' + element.id : '';
    var classes = typeof element.className === 'string'
      ? '.' + element.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.')
      : '';
    return label + '  [' + element.tagName.toLowerCase() + id + classes + ']';
  }

  function snapshotForm(region) {
    if (!region || !region.querySelectorAll) return '';
    return Array.from(region.querySelectorAll('input,select,textarea')).map(function (el, index) {
      return [
        el.id || el.name || String(index),
        el.type || el.tagName,
        String(el.value || ''),
        el.checked === true,
        el.selectedIndex
      ].join(':');
    }).join('|');
  }

  function latestPending() {
    var entries = Array.from(pending.values()).filter(function (item) {
      return !item.done && Date.now() - item.startedAt < WAIT_MS + 2500;
    });
    return entries.sort(function (a, b) { return b.startedAt - a.startedAt; })[0] || null;
  }

  function statusLabel(status) {
    return status === 'success' ? 'استجابة مرصودة'
      : status === 'error' ? 'ظهر خطأ'
      : status === 'pending' ? 'جار الفحص'
      : 'لا توجد استجابة واضحة';
  }

  function recordById(id) {
    return state.records.find(function (record) { return record.id === id; }) || null;
  }

  function finish(item, status, result) {
    if (!item || item.done) return;
    item.done = true;
    item.record.status = status;
    item.record.result = result;
    item.record.finishedAt = new Date().toISOString();
    item.record.durationMs = Date.now() - item.startedAt;
    pending.delete(item.record.id);
    saveState();
    render();
  }

  var style = document.createElement('style');
  style.textContent = [
    ':host{all:initial;color:#172536;font-family:"IBM Plex Sans Arabic",system-ui,Tahoma,Arial,sans-serif}',
    '*{box-sizing:border-box}',
    '.toggle{min-height:36px;border:0;border-radius:999px;background:#153b59;color:#fff;padding:8px 11px;font:700 11px "IBM Plex Sans Arabic",Tahoma,Arial;box-shadow:0 5px 18px #0003;cursor:pointer;white-space:nowrap}',
    '.panel{position:static;width:min(365px,calc(100vw - 28px));max-height:min(58vh,500px);overflow:auto;background:#fff;border:1px solid #c7d5e2;border-radius:14px;box-shadow:0 12px 36px #0004;margin:0 0 9px;padding:12px;color:#172536}',
    '.panel[hidden]{display:none}',
    '.head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}',
    '.title{font-size:15px;font-weight:800}',
    '.close{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;min-width:32px;border:1px solid #dfe7ef;background:#eef2f6;border-radius:50%;padding:0;cursor:pointer;color:#405a73}',
    '.close svg{width:16px;height:16px;display:block}',
    '.hint{font-size:12px;line-height:1.7;color:#536779;margin:5px 0 9px}',
    '.warning{font-size:11px;line-height:1.7;color:#7b4e08;background:#fff6df;border:1px solid #f0d99d;padding:8px;border-radius:8px;margin-bottom:9px;overflow-wrap:anywhere}',
    '.status{font-size:12px;font-weight:700;margin:7px 0;color:#31516b}',
    '.actions{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:9px}',
    '.actions button,.download{border:1px solid #c6d3df;background:#f1f5f8;color:#203c54;border-radius:8px;padding:7px 9px;font:700 12px "IBM Plex Sans Arabic",Tahoma,Arial;cursor:pointer;text-decoration:none}',
    '.actions .start{background:#1769aa;color:#fff;border-color:#1769aa}',
    '.actions button:disabled{opacity:.45;cursor:not-allowed}',
    '.summary{display:flex;gap:8px;flex-wrap:wrap;font-size:11px;color:#536779;margin:4px 0 8px}',
    '.list{display:grid;gap:6px}',
    '.item{border:1px solid #e0e7ee;border-radius:8px;padding:7px 8px;background:#fbfcfd}',
    '.item strong{display:block;font-size:12px;line-height:1.6;overflow-wrap:anywhere}',
    '.item small{display:block;color:#66788a;font-size:10px;line-height:1.6}',
    '.item .good{color:#16633c}.item .bad{color:#a52828}.item .review{color:#94620a}',
    '.empty{font-size:12px;color:#7a8997;text-align:center;padding:15px 5px}',
    '.download{display:inline-block;margin:0 0 8px;background:#eef6ff}',
    '@media(max-width:480px){.panel{width:min(340px,calc(100vw - 28px));max-height:52vh}.toggle{font-size:10px;padding:7px 9px}}',
    '@media(prefers-reduced-motion:reduce){.panel,.toggle{transition:none!important}}',
    '.download[hidden]{display:none}',
    '@media(max-width:480px){.panel{max-height:65vh}}'
  ].join('');
  root.appendChild(style);

  var toggle = document.createElement('button');
  toggle.className = 'toggle';
  toggle.type = 'button';
  toggle.textContent = 'فاحص الأزرار';
  toggle.setAttribute('aria-expanded', 'false');
  root.appendChild(toggle);

  var panel = document.createElement('section');
  panel.className = 'panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'لوحة اختبار الأزرار');
  root.appendChild(panel);

  function button(label, className, handler) {
    var el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    if (className) el.className = className;
    el.addEventListener('click', handler);
    return el;
  }

  var head = document.createElement('div');
  head.className = 'head';
  var title = document.createElement('div');
  title.className = 'title';
  title.textContent = 'فاحص الأزرار';
  var close = button('', 'close', function () {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  });
  close.setAttribute('aria-label', 'إغلاق');
  close.title = 'إغلاق';
  close.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
  head.append(title, close);

  var hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = 'اضغط «ابدأ التسجيل»، وبعدها جرّب أزرار الصفحة بنفسك. الفاحص يراقب الاستجابة ولا ينفّذ الضغط بدلًا منك.';

  var warning = document.createElement('div');
  warning.className = 'warning';
  warning.textContent = 'تنبيه: اختبر على شركة وبيانات تجريبية؛ بعض الأزرار قد تحفظ فواتير أو تسجل قبضًا وصرفًا أو تحذف بيانات فعلية.';

  var status = document.createElement('div');
  status.className = 'status';
  var actions = document.createElement('div');
  actions.className = 'actions';
  var startButton = button('ابدأ التسجيل', 'start', function () {
    state.active = true;
    saveState();
    updateControls();
  });
  var stopButton = button('إيقاف', '', function () {
    Array.from(pending.values()).forEach(function (item) {
      finish(item, 'review', 'تم إيقاف التسجيل قبل اكتمال فحص هذه الضغطة.');
    });
    state.active = false;
    saveState();
    updateControls();
  });
  var clearButton = button('مسح النتائج', '', function () {
    if (!window.confirm('مسح تقرير ضغطات الأزرار لهذا التبويب؟')) return;
    state.records = [];
    saveState();
    render();
  });
  var prepareButton = button('تجهيز التقرير', '', prepareReport);
  actions.append(startButton, stopButton, clearButton, prepareButton);

  var downloadLink = document.createElement('a');
  downloadLink.className = 'download';
  downloadLink.hidden = true;
  downloadLink.textContent = 'تنزيل تقرير الاختبار';
  downloadLink.download = 'al-fath-smart-button-test.json';

  var summary = document.createElement('div');
  summary.className = 'summary';
  var list = document.createElement('div');
  list.className = 'list';

  panel.append(head, hint, warning, status, actions, downloadLink, summary, list);
  document.body.appendChild(host);

  var oldObjectUrl = null;
  function prepareReport() {
    var report = {
      application: 'الفتح سمارت',
      generatedAt: new Date().toISOString(),
      page: location.href,
      recording: state.active,
      total: state.records.length,
      records: state.records
    };
    if (oldObjectUrl) URL.revokeObjectURL(oldObjectUrl);
    oldObjectUrl = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], {
      type: 'application/json;charset=utf-8'
    }));
    downloadLink.href = oldObjectUrl;
    downloadLink.hidden = false;
  }

  function updateControls() {
    status.textContent = state.active ? '● التسجيل يعمل — اضغط الأزرار التي تريد فحصها' : 'التسجيل متوقف';
    startButton.disabled = state.active;
    stopButton.disabled = !state.active;
    render();
  }

  function render() {
    var total = state.records.length;
    var successes = state.records.filter(function (r) { return r.status === 'success'; }).length;
    var errors = state.records.filter(function (r) { return r.status === 'error'; }).length;
    var reviews = state.records.filter(function (r) { return r.status === 'review'; }).length;
    summary.textContent = 'إجمالي الضغطات: ' + total + ' | استجابة: ' + successes + ' | أخطاء: ' + errors + ' | للمراجعة: ' + reviews;
    list.replaceChildren();
    var recent = state.records.slice(-18).reverse();
    if (!recent.length) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'لا توجد ضغطات مسجلة بعد.';
      list.appendChild(empty);
      return;
    }
    recent.forEach(function (record) {
      var item = document.createElement('div');
      item.className = 'item';
      var name = document.createElement('strong');
      name.textContent = record.control || 'زر بدون اسم';
      var result = document.createElement('small');
      result.className = record.status === 'success' ? 'good' : record.status === 'error' ? 'bad' : 'review';
      result.textContent = statusLabel(record.status) + (record.result ? ' — ' + record.result : '');
      var details = document.createElement('small');
      details.textContent = (record.page || '') + ' | ' + (record.time || '');
      item.append(name, result, details);
      list.appendChild(item);
    });
  }

  function startObserver() {
    if (mutationObserver || !document.body) return;
    mutationObserver = new MutationObserver(function (mutations) {
      var now = Date.now();
      pending.forEach(function (item) {
        if (item.done || now - item.startedAt > WAIT_MS + 400) return;
        var region = item.region;
        if (!region) return;
        var related = mutations.some(function (mutation) {
          var changed = mutation.target && mutation.target.nodeType === 1
            ? mutation.target
            : mutation.target && mutation.target.parentElement;
          if (!changed || changed === host || host.contains(changed)) return false;
          return changed === region || region.contains(changed) ||
            changed === item.element || item.element.contains(changed);
        });
        if (related) item.mutations += 1;
      });
    });
    mutationObserver.observe(document.body, {
      subtree: true, childList: true, attributes: true, characterData: true
    });
  }

  function findControl(target) {
    if (!target || !target.closest) return null;
    if (target === host || host.contains(target)) return null;
    var control = target.closest(CONTROL_SELECTOR);
    if (!control || host.contains(control)) return null;
    return control;
  }

  function onClick(event) {
    if (!state.active) return;
    var target = event.target && event.target.nodeType === 1
      ? event.target
      : event.target && event.target.parentElement;
    var control = findControl(target);
    if (!control) return;
    var region = control.closest('form, .panel, .card, .view, .section, main') ||
      control.parentElement || document.body;
    var rawHref = control.tagName === 'A' ? control.getAttribute('href') : '';
    var resolvedHref = '';
    try { resolvedHref = rawHref ? new URL(rawHref, location.href).href : ''; } catch (_) {}
    var newTab = control.tagName === 'A' && control.target === '_blank';
    var id = String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8);
    var record = {
      id: id,
      time: new Date().toLocaleString('ar-EG'),
      timestamp: new Date().toISOString(),
      page: location.pathname + location.search + location.hash,
      pageTitle: document.title,
      control: elementDescription(control),
      tag: control.tagName.toLowerCase(),
      elementId: control.id || '',
      href: resolvedHref,
      status: 'pending',
      result: 'انتظار رصد نتيجة الضغط'
    };
    var item = {
      record: record,
      element: control,
      region: region,
      startedAt: Date.now(),
      beforeUrl: location.href,
      beforeForm: snapshotForm(region),
      beforeText: String(region.innerText || region.textContent || '').slice(0, 500),
      beforeExpanded: control.getAttribute('aria-expanded'),
      mutations: 0,
      submitted: false,
      prevented: false,
      expectedNavigation: Boolean(resolvedHref && resolvedHref !== location.href) || newTab,
      error: '',
      done: false
    };
    pending.set(id, item);
    state.records.push(record);
    state.records = state.records.slice(-MAX_RECORDS);
    saveState();
    render();
    startObserver();

    setTimeout(function () {
      item.prevented = event.defaultPrevented;
    }, 0);

    setTimeout(function () {
      if (item.done) return;
      if (item.error) {
        finish(item, 'error', item.error);
        return;
      }
      if (item.submitted) {
        finish(item, 'success', 'تم إرسال النموذج بعد الضغط.');
        return;
      }
      if (location.href !== item.beforeUrl) {
        finish(item, 'success', 'تغيّر عنوان الصفحة أو القسم بعد الضغط.');
        return;
      }
      if (item.expectedNavigation && newTab) {
        finish(item, 'success', 'تم طلب فتح الرابط في تبويب جديد.');
        return;
      }
      if (item.beforeExpanded !== null && control.getAttribute('aria-expanded') !== item.beforeExpanded) {
        finish(item, 'success', control.getAttribute('aria-expanded') === 'true' ? 'تم فتح القسم أو القائمة.' : 'تم طي القسم أو القائمة.');
        return;
      }
      var afterForm = snapshotForm(region);
      var afterText = String(region.innerText || region.textContent || '').slice(0, 500);
      if (item.mutations > 0 || afterForm !== item.beforeForm || afterText !== item.beforeText) {
        finish(item, 'success', 'رُصد تغيّر في محتوى الجزء المرتبط بالزر.');
        return;
      }
      if (item.prevented) {
        finish(item, 'review', 'تم اعتراض الضغط برمجيًا، لكن لم يظهر تغيّر يمكن تأكيده.');
        return;
      }
      finish(item, 'review', 'لم يُرصد انتقال أو إرسال نموذج أو تغيّر ظاهر خلال مهلة الفحص.');
    }, WAIT_MS);
  }

  function onSubmit(event) {
    if (!state.active) return;
    var latest = latestPending();
    if (!latest) return;
    if (!event.target || !event.target.contains(latest.element)) return;
    latest.submitted = true;
  }

  function onError(message) {
    var latest = latestPending();
    if (!latest) return;
    latest.error = String(message || 'خطأ JavaScript أثناء تنفيذ الزر').slice(0, 180);
  }

  document.addEventListener('click', onClick, true);
  document.addEventListener('submit', onSubmit, true);
  window.addEventListener('error', function (event) {
    onError(event.message || (event.error && event.error.message));
  });
  window.addEventListener('unhandledrejection', function (event) {
    onError(event.reason && (event.reason.message || event.reason) || 'خطأ غير معالج في عملية غير متزامنة');
  });
  window.addEventListener('hashchange', function () {
    var latest = latestPending();
    if (latest) latest.urlChanged = true;
  });
  window.addEventListener('popstate', function () {
    var latest = latestPending();
    if (latest) latest.urlChanged = true;
  });
  window.addEventListener('pagehide', function () {
    pending.forEach(function (item) {
      if (item.expectedNavigation) {
        item.record.status = 'success';
        item.record.result = 'تم الانتقال من الصفحة بعد الضغط.';
      } else {
        item.record.status = 'review';
        item.record.result = 'غادرت الصفحة قبل اكتمال فحص هذه الضغطة.';
      }
    });
    pending.clear();
    saveState();
  });

  toggle.addEventListener('click', function () {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
  });

  window.HesabatakButtonLab = Object.freeze({
    version: '1.0.0',
    start: function () { state.active = true; saveState(); updateControls(); },
    stop: function () { state.active = false; saveState(); updateControls(); },
    report: function () { return JSON.parse(JSON.stringify(state.records)); }
  });

  updateControls();
})();