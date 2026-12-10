import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { raceRedirectUrl } from '../src/race-route.js';
import { game } from './helpers/game.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const headScript = html.match(/<script id="race-route">([\s\S]*?)<\/script>/)?.[1];

function runHeadScript(search, hash) {
  let target = null;
  const ctx = vm.createContext({
    URLSearchParams,
    location: { search, hash, replace(url) { target = url; } },
  });
  vm.runInContext(headScript, ctx);
  return target;
}

const CASES = [
  // Normal Cube Type URLs stay put.
  ['', '', null],
  ['?logo=cube', '', null],
  ['', '#', null],
  ['', '#   ', null],
  ['', '#ABC', null],
  ['', '#123456789', null],
  ['', '#----', null],
  ['', '#r=ABCD5&n=Friend&t=0:1234', null],
  ['', '#migrate=eyJ2ZXJzaW9uIjoxfQ', null],
  ['', '#%E0%A4%A', null],
  ['?race=0', '', null],
  ['?race=false', '', null],
  ['?race=FALSE', '#ABCD5', null],

  // Explicit ?race routes.
  ['?race', '', 'race/'],
  ['?race=', '', 'race/'],
  ['?race=1', '', 'race/'],
  ['?race=true', '', 'race/'],
  ['?race=TRUE', '', 'race/'],
  ['?race=true', '#k7m2p', 'race/#K7M2P'],
  ['?race', '#ABCD5', 'race/#ABCD5'],
  ['?foo=1&race', '', 'race/'],
  ['?race=ABCD5', '', 'race/#ABCD5'],
  ['?race=ab-cd5', '', 'race/#ABCD5'],
  ['?race=!!!', '', 'race/'],
  ['?race=ab', '', 'race/'],
  ['?race=ab', '#ABCD5', 'race/#ABCD5'],

  // Legacy cube.arackal.org/#CODE invite links.
  ['', '#ABCD5', 'race/#ABCD5'],
  ['', '#k7m2p', 'race/#K7M2P'],
  ['', '#ABCD', 'race/#ABCD'],
  ['', '#12345678', 'race/#12345678'],
  ['', '#AB-CD5', 'race/#ABCD5'],
  ['', '#%41%42%43%44%35', 'race/#ABCD5'],
];

test('raceRedirectUrl routes ?race and legacy invite hashes accurately', () => {
  for (const [search, hash, expected] of CASES) {
    assert.equal(raceRedirectUrl(search, hash), expected, `search=${search} hash=${hash}`);
  }
});

test('inline head script in index.html matches raceRedirectUrl and runs before fonts/CSS', () => {
  assert.ok(headScript, 'index.html contains <script id="race-route">');
  const scriptPos = html.indexOf('<script id="race-route">');
  const fontPos = html.indexOf('fonts.googleapis.com');
  const cssPos = html.indexOf('href="styles.css"');
  const ogPos = html.indexOf('property="og:url"');
  assert.ok(ogPos < scriptPos, 'OG tags come before the redirect script');
  assert.ok(scriptPos < fontPos && scriptPos < cssPos, 'redirect script runs before font and stylesheet loads');
  for (const [search, hash, expected] of CASES) {
    assert.equal(runHeadScript(search, hash), expected, `head script search=${search} hash=${hash}`);
  }
});

test('hashchange on the main page redirects to race/ for a room code and ignores non-codes', () => {
  const g = game();
  g.hashchange('#');
  g.hashchange('#too-long-to-be-a-code');
  assert.deepEqual(g.replaced, []);
  g.hashchange('#k7m2p');
  assert.deepEqual(g.replaced, ['race/#K7M2P']);
});
