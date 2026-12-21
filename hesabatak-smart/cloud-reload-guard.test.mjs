import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const guardSource = await readFile(new URL('./cloud-reload-guard.js', import.meta.url), 'utf8');
function makeHarness() {
  const listeners = new Map(), nodes = new Map();
  let reloads = 0;
  const makeNode = tag => ({
    tagName: tag.toUpperCase(), children: [], handlers: {}, style: {},
    setAttribute() {},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    appendChild(child) { this.children.push(child); if (child.id) nodes.set(child.id, child); }
  });
  const document = {
    body: makeNode('body'),
    addEventListener(type, handler) { const list = listeners.get(type) || []; list.push(handler); listeners.set(type, list); },
    getElementById(id) { return nodes.get(id) || null; },
    createElement: makeNode
  };
  const window = { location: { reload() { reloads++; } }, confirm: () => true };
  runInNewContext(guardSource, { document, window });
  const fire = (type, target) => { for (const handler of listeners.get(type) || []) handler({ type, target }); };
  const target = ({ cloud = false, history = false, button = false } = {}) => ({
    closest(selector) {
      if (selector === '#hesabatakCloudPanel') return cloud ? {} : null;
      if (selector === '#hsmModuleHistoryPanel') return history ? {} : null;
      if (selector.includes('button')) return button ? {} : null;
      return null;
    }
  });
  return { document, window, fire, target, get reloads() { return reloads; } };
}
test('clean page can reload immediately after a cloud snapshot update', () => {
  const h = makeHarness();
  assert.equal(h.window.HesabatakCloudReloadGuard.deferReload(), false);
  assert.equal(h.reloads, 0);
});
test('cloud settings interactions do not count as unsaved business work', () => {
  const h = makeHarness();
  h.fire('input', h.target({ cloud: true }));
  h.fire('click', h.target({ cloud: true, button: true }));
  assert.equal(h.window.HesabatakCloudReloadGuard.deferReload(), false);
});
test('business form edits defer reload and show a deliberate refresh action', () => {
  const h = makeHarness();
  h.fire('input', h.target());
  assert.equal(h.window.HesabatakCloudReloadGuard.deferReload(), true);
  const notice = h.document.getElementById('hscCloudReloadNotice');
  assert.ok(notice);
  assert.ok(notice.children[0].textContent.includes('انسخ'), 'notice must explain that stale drafts cannot be saved over the new cloud snapshot');
  const refresh = notice.children.find(child => child.textContent === 'تحديث الصفحة');
  assert.ok(refresh);
  refresh.handlers.click();
  assert.equal(h.reloads, 1);
});
test('business action buttons defer reload, including non-form actions such as POS cart edits', () => {
  const h = makeHarness();
  h.fire('click', h.target({ button: true }));
  assert.equal(h.window.HesabatakCloudReloadGuard.deferReload(), true);
  assert.ok(h.document.getElementById('hscCloudReloadNotice'));
});
test('business pages load the guard before cloud sync and use it for snapshot refreshes', async () => {
  for (const page of ['operations.html', 'pos.html', 'accounting.html', 'production.html']) {
    const html = await readFile(new URL('./' + page, import.meta.url), 'utf8');
    assert.ok(html.indexOf('cloud-reload-guard.js') >= 0 && html.indexOf('cloud-reload-guard.js') < html.indexOf('cloud-sync.js'), page + ' must load the reload guard before cloud sync');
    assert.ok(html.includes('if(window.HesabatakCloudReloadGuard?.deferReload())return;'));
  }
});
test('simple ledger date defaults use the browser local calendar date', async () => {
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const start = html.indexOf('function localISODate(');
  const end = html.indexOf("document.getElementById('date').value=localISODate();", start);
  assert.ok(start >= 0 && end > start);
  const helper = html.slice(start, end);
  const localISODate = runInNewContext('(() => {' + helper + '; return localISODate; })()');
  const cairoMidnight = { getTime: () => Date.parse('2026-12-19T22:30:00.000Z'), getTimezoneOffset: () => -120 };
  assert.equal(localISODate(cairoMidnight), '2026-12-20');
  assert.equal((html.match(/document\.getElementById\('date'\)\.value=localISODate\(\)/g) || []).length, 3, 'startup, cancel-edit, and post-save date defaults use the local calendar date');
  assert.ok(!html.includes("new Date().toISOString().slice(0,10)"));
});

test('module history panel interactions are not mistaken for unsaved business edits', () => {
  const h = makeHarness();
  h.fire('input', h.target({ history: true }));
  h.fire('click', h.target({ history: true, button: true }));
  assert.equal(h.window.HesabatakCloudReloadGuard.hasInteracted(), false);
  assert.equal(h.window.HesabatakCloudReloadGuard.deferReload(), false);
});
