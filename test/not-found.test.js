import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../404.html', import.meta.url), 'utf8');
const script = html.match(/<script id="race-path-route">([\s\S]*?)<\/script>/)[1];

function route(pathname) {
  let target = null;
  const location = { pathname, replace: (url) => { target = url; } };
  vm.runInNewContext(script, { location, decodeURIComponent });
  return target;
}

test('old path-style invite links go to the race', () => {
  assert.equal(route('/ABCD5'), '/race/#ABCD5');
  assert.equal(route('/abcd5/'), '/race/#ABCD5');
  assert.equal(route('/AB-CD5'), '/race/#ABCD5');
});

test('other missing paths stay on the not-found page', () => {
  for (const p of ['/', '/no/such/page', '/abc', '/ABCDEFGHI', '/%3Cscript%3E', '/a.html']) {
    assert.equal(route(p), null, p);
  }
});

test('the not-found page links home with root-relative paths', () => {
  assert.match(html, /href="\/"/);
  assert.match(html, /href="\/race\/"/);
});
