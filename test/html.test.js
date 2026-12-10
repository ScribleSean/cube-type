import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeHtml } from '../src/html.js';

test('escapeHtml escapes markup and accepts any value', () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(escapeHtml(42), '42');
  assert.equal(escapeHtml(null), '');
});

// One escaper: local copies drift (one threw on non-strings, one only stripped <>&).
test('no source file defines its own HTML escaper', () => {
  const files = (dir) => readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : []));
  const escaper = /\.replace\(\/\[[^\]]*[<>][^\]]*\]/;
  const offenders = files('src').filter((f) => f !== join('src', 'html.js') && escaper.test(readFileSync(f, 'utf8')));
  assert.deepEqual(offenders, [], `import { escapeHtml } from src/html.js instead of escaping by hand in: ${offenders.join(', ')}`);
});

// Full-screen sheets end where the visible viewport ends, so a phone keyboard
// cannot hide their bottom (or a focused field in them) without a way to scroll to it.
test('overlays fit the visible viewport, not the layout viewport', () => {
  const rule = readFileSync('styles.css', 'utf8').match(/\n\.overlay \{([^}]*)\}/)[1];
  assert.match(rule, /height: var\(--app-h, 100dvh\)/);
  assert.doesNotMatch(rule, /inset: 0;/);
});

test('the profile popover carries a discreet, styled link to the 1v1 race and profile backup controls', () => {
  const html = readFileSync('index.html', 'utf8');
  const start = html.indexOf('<div id="profilepanel"');
  const next = html.indexOf('<div id="onboarding"', start);
  assert.ok(start !== -1 && next > start, '#profilepanel exists before #onboarding');
  const panel = html.slice(start, next);
  assert.match(panel, /<a id="link-race" class="plink" href="race\/">1v1 race<\/a>/);
  assert.match(panel, /id="btn-export"/);
  assert.match(panel, /id="btn-import"/);
  assert.match(panel, /id="pfile"[^>]*type="file"/);
  const css = readFileSync('styles.css', 'utf8');
  assert.match(css, /a:focus-visible\s*\{/);
  assert.match(css, /\.plink\s*\{[^}]*text-decoration:\s*none/);
  assert.ok(
    css.indexOf('@media (max-height: 760px) {') < css.indexOf('@media (max-width: 640px) {'),
    'narrow-phone media query must come after max-height query so compact phone chips are not overridden',
  );
  // Profile button stays pinned in <header> outside the horizontally scrolling <nav> so it stays on-screen on phones.
  const header = html.match(/<header>[\s\S]*?<\/header>/)?.[0] || '';
  assert.ok(header.indexOf('</nav>') < header.indexOf('id="btn-profile"'), '#btn-profile should sit after </nav> in <header>');
  assert.ok(readFileSync('package-lock.json', 'utf8').includes('"cube-type"'), 'package-lock.json exists for npm ci');
});
