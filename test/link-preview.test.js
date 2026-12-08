import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SITE = 'https://cube-type.arackal.org/';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const meta = key => html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`))?.[1];

test('the page carries a large link preview', () => {
  for (const key of ['og:title', 'og:description', 'og:site_name', 'og:image:alt', 'twitter:title', 'twitter:description']) {
    assert.ok(meta(key), `${key} is set`);
  }
  assert.equal(meta('og:type'), 'website');
  assert.equal(meta('og:url'), SITE);
  assert.equal(meta('twitter:card'), 'summary_large_image');
  assert.equal(meta('og:image:type'), 'image/png');
  assert.equal(meta('twitter:image:alt'), meta('og:image:alt'));
  assert.equal(meta('og:image'), `${SITE}og.png`);
  assert.equal(meta('twitter:image'), meta('og:image'));
  assert.match(html, /<link rel="apple-touch-icon" href="apple-touch-icon\.png">/);
});

test('the preview image is a 1200 by 630 PNG', () => {
  const png = readFileSync(new URL('../og.png', import.meta.url));
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.deepEqual([Number(meta('og:image:width')), Number(meta('og:image:height'))], [1200, 630]);
});
