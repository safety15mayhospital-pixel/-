import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const pages = [
  'index.html',
  'accounting.html',
  'operations.html',
  'pos.html',
  'production.html',
  'team.html',
  'modules.html',
  'guide.html'
];
const tester = readFileSync(resolve(root, 'button-lab.js'), 'utf8');

test('button diagnostics script is loaded by every main application page', () => {
  for (const page of pages) {
    const html = readFileSync(resolve(root, page), 'utf8');
    assert.match(html, /button-lab\.js\?v=20261222-button-lab-dock-2/, page + ' must load button diagnostics');
  }
});

test('button diagnostics monitors clicks, form submission, DOM changes and runtime errors', () => {
  assert.match(tester, /addEventListener\('click', onClick, true\)/);
  assert.match(tester, /addEventListener\('submit', onSubmit, true\)/);
  assert.match(tester, /new MutationObserver/);
  assert.match(tester, /unhandledrejection/);
  assert.match(tester, /addEventListener\('error'/);
  assert.match(tester, /WAIT_MS = 1500/);
});

test('button diagnostics is passive and does not auto-click business controls', () => {
  assert.match(tester, /لا ينفّذ الضغط بدلًا منك/);
  assert.match(tester, /لا توجد استجابة واضحة/);
  assert.doesNotMatch(tester, /\.dispatchEvent\s*\(\s*new MouseEvent/);
  assert.doesNotMatch(tester, /element\.click\s*\(/);
});

test('button diagnostics exports a report and keeps it within the current tab session', () => {
  assert.match(tester, /sessionStorage/);
  assert.match(tester, /application: 'الفتح سمارت'/);
  assert.match(tester, /application\/json/);
  assert.match(tester, /MAX_RECORDS = 100/);
});
