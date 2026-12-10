import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SITE = 'https://cube.arackal.org/';
const MAX_IMAGE_BYTES = 1024 * 1024;
const meta = (html, key) => html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`))?.[1];

function assertPng(url, [width, height]) {
  const png = readFileSync(url);
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.ok(png.length < MAX_IMAGE_BYTES, `${url.pathname} is under 1 MB`);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height]);
}

function assertPagePreview(htmlPath, { url, image, ogPath, touchPath }) {
  const html = readFileSync(new URL(htmlPath, import.meta.url), 'utf8');
  for (const key of ['description', 'og:title', 'og:description', 'og:site_name', 'og:image:alt', 'twitter:title', 'twitter:description']) {
    assert.ok(meta(html, key), `${htmlPath}: ${key} is set`);
  }
  assert.equal(meta(html, 'og:type'), 'website');
  assert.equal(meta(html, 'og:url'), url);
  assert.equal(meta(html, 'twitter:card'), 'summary_large_image');
  assert.equal(meta(html, 'og:image:type'), 'image/png');
  assert.equal(meta(html, 'twitter:image:alt'), meta(html, 'og:image:alt'));
  assert.equal(meta(html, 'og:image'), image);
  assert.equal(meta(html, 'twitter:image'), meta(html, 'og:image'));
  assert.deepEqual([Number(meta(html, 'og:image:width')), Number(meta(html, 'og:image:height'))], [1200, 630]);
  assert.match(html, /<link rel="apple-touch-icon" href="apple-touch-icon\.png">/);
  assertPng(new URL(ogPath, import.meta.url), [1200, 630]);
  assertPng(new URL(touchPath, import.meta.url), [180, 180]);
}

test('the main page carries a large link preview for cube.arackal.org', () => {
  assertPagePreview('../index.html', {
    url: SITE,
    image: `${SITE}og.png?v=2`,
    ogPath: '../og.png',
    touchPath: '../apple-touch-icon.png',
  });
});

test('the race page carries its own large link preview for cube.arackal.org/race/', () => {
  assertPagePreview('../race/index.html', {
    url: `${SITE}race/`,
    image: `${SITE}race/og.png`,
    ogPath: '../race/og.png',
    touchPath: '../race/apple-touch-icon.png',
  });
});
