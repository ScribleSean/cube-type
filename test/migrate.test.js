import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeMigrationHash, decodeMigrationHash } from '../src/migrate.js';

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
