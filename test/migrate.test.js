import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { encodeMigrationHash, decodeMigrationHash, buildMigrationRedirect } from '../src/migrate.js';

test('encodeMigrationHash and decodeMigrationHash round-trip UTF-8 profile payloads safely', () => {
  const payload = {
    version: 1,
    active: 'p1',
    profiles: {
      p1: {
        id: 'p1',
        name: 'cube·fan 🧊',
        created: 1700000000000,
        onboarded: true,
        settings: { theme: 'arcade' },
        records: [{ mode: 'sprint', time: 24.5, wpm: 62, acc: 0.96, finesse: 0.9, faults: 2, turns: 55, at: 1700000001000 }],
      },
    },
  };
  const hash = encodeMigrationHash(payload);
  assert.match(hash, /^#migrate=[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeMigrationHash(hash), payload);
});

test('decodeMigrationHash rejects non-migration hashes, bad base64, invalid JSON, non-objects, and oversized payloads', () => {
  assert.equal(decodeMigrationHash(''), null);
  assert.equal(decodeMigrationHash('#ABCD5'), null);
  assert.equal(decodeMigrationHash('#migrate='), null);
  assert.equal(decodeMigrationHash('#migrate=***not-base64***'), null);
  assert.equal(decodeMigrationHash('#migrate=' + Buffer.from('not json').toString('base64url')), null);
  assert.equal(decodeMigrationHash('#migrate=' + Buffer.from('[1,2,3]').toString('base64url')), null);
  assert.equal(decodeMigrationHash('#migrate=' + Buffer.from('"str"').toString('base64url')), null);
  const big = '#migrate=' + 'A'.repeat(200);
  assert.equal(decodeMigrationHash(big, { maxBytes: 100 }), null);
});

test('buildMigrationRedirect and old-origin/index.html forward saved profiles with #migrate= and pass blank visits cleanly', () => {
  const saved = {
    active: 'p1',
    profiles: {
      p1: {
        id: 'p1',
        name: 'veteran',
        created: 100,
        onboarded: true,
        settings: { theme: 'arcade' },
        records: [{ mode: 'sprint', time: 22.5, wpm: 58, acc: 0.97, finesse: 0.9, faults: 1, turns: 44, at: 1000 }],
      },
    },
  };
  const blank = {
    active: 'p0',
    profiles: { p0: { id: 'p0', name: 'player', created: 100, onboarded: false, settings: { theme: 'soft' }, records: [] } },
  };

  // Helper builds #migrate= URL for saved profiles and plain URL for blank/race visits
  const withData = buildMigrationRedirect(JSON.stringify(saved), { targetOrigin: 'https://cube.arackal.org', pathname: '/', search: '', hash: '' });
  assert.match(withData, /^https:\/\/cube\.arackal\.org\/#migrate=[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeMigrationHash('#' + withData.split('#')[1]), saved);

  assert.equal(buildMigrationRedirect(JSON.stringify(blank), { targetOrigin: 'https://cube.arackal.org', pathname: '/', search: '', hash: '' }), 'https://cube.arackal.org/');
  assert.equal(buildMigrationRedirect(null, { targetOrigin: 'https://cube.arackal.org', pathname: '/', search: '', hash: '#ABCD5' }), 'https://cube.arackal.org/#ABCD5');
  assert.equal(buildMigrationRedirect(JSON.stringify(saved), { targetOrigin: 'https://cube.arackal.org', pathname: '/race/', search: '', hash: '#ABCD5' }), 'https://cube.arackal.org/race/#ABCD5');

  // Execute the real inline script from old-origin/index.html
  const html = readFileSync(new URL('../old-origin/index.html', import.meta.url), 'utf8');
  const script = html.match(/<script id="old-origin-redirect">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, 'old-origin/index.html contains <script id="old-origin-redirect">');

  function runOldOrigin(rawStored, { pathname = '/', search = '', hash = '' } = {}) {
    let dest = null;
    const ctx = vm.createContext({
      TextEncoder,
      btoa,
      location: { pathname, search, hash, replace(url) { dest = url; } },
      localStorage: { getItem: (k) => (k === 'cubetype:profiles' ? rawStored : null) },
    });
    vm.runInContext(script, ctx);
    return dest;
  }

  const migratedDest = runOldOrigin(JSON.stringify(saved));
  assert.match(migratedDest, /^https:\/\/cube\.arackal\.org\/#migrate=[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeMigrationHash('#' + migratedDest.split('#')[1]), saved);
  assert.equal(runOldOrigin(JSON.stringify(blank)), 'https://cube.arackal.org/');
  assert.equal(runOldOrigin(null, { hash: '#ABCD5' }), 'https://cube.arackal.org/#ABCD5');

  // 404.html carries the exact same page so GitHub Pages forwards deep paths like /race/#ABCD5
  const html404 = readFileSync(new URL('../old-origin/404.html', import.meta.url), 'utf8');
  assert.equal(html404, html, 'old-origin/404.html must match old-origin/index.html byte-for-byte');
  assert.equal(runOldOrigin(JSON.stringify(saved), { pathname: '/race/', hash: '#ABCD5' }), 'https://cube.arackal.org/race/#ABCD5');
});
