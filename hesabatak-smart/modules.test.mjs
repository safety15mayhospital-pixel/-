import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
