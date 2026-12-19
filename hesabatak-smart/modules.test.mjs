import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(resolve(root, name), 'utf8');

test('module directory links resolve to existing pages and section IDs', () => {
  const html = read('modules.html');
  const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const localLinks = links.filter((href) => !/^(?:https?:|mailto:|tel:|#)/i.test(href));
  assert.ok(localLinks.length >= 10, 'expected the module directory to expose its app sections');
  for (const href of localLinks) {
    const [file, fragment] = href.split('#');
    const target = resolve(root, file || 'index.html');
    assert.ok(existsSync(target), `missing linked page: ${file}`);
    if (fragment) {
      const targetHtml = readFileSync(target, 'utf8');
      assert.match(targetHtml, new RegExp(`\\bid=["']${fragment.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}["']`), `missing section #${fragment} in ${file}`);
    }
  }
});

test('home page links to every existing major module without changing its data key', () => {
  const html = read('index.html');
  for (const page of ['accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html', 'modules.html']) {
    assert.ok(html.includes(`href="${page}"`), `home page is missing ${page}`);
  }
  assert.ok(html.includes("const KEY='hesabatak_smart_v1'"), 'existing local data key must remain unchanged');
});

test('each application page provides a route back to the module directory', () => {
  for (const page of ['accounting.html', 'operations.html', 'pos.html', 'production.html', 'team.html']) {
    assert.ok(read(page).includes('href="modules.html"'), `${page} is missing the module directory link`);
  }
});


test('accounting page preserves its existing data key and includes the new reports', () => {
  const html = read('accounting.html');
  assert.ok(html.includes("const KEY='hesabatak_double_entry_v1'"), 'existing accounting data key must remain unchanged');
  for (const id of ['ledger','statement','income','position','generalLedger','statementResult','incomeResult','balanceSheetResult']) {
    assert.ok(html.includes(`id="${id}"`), `missing accounting report element: ${id}`);
  }
  assert.ok(html.includes('localStorage.getItem(KEY)'), 'existing local data must still be loaded');
  assert.ok(html.includes('localStorage.setItem(KEY,JSON.stringify(db))'), 'existing local data must still be saved');
});

test('inline accounting JavaScript parses without syntax errors', () => {
  const html = read('accounting.html');
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start + 8);
  assert.ok(start >= 0 && end > start, 'inline accounting script was not found');
  const source = html.slice(start + 8, end);
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'accounting-inline.js' }));
});
