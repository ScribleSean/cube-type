// Encodes and decodes one-time #migrate=<base64url> profile payloads for cross-origin handoff.
const PREFIX = '#migrate=';
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const enc = new TextEncoder();
const dec = new TextDecoder();

function bytesToBase64Url(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64) {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeMigrationHash(blob) {
  return PREFIX + bytesToBase64Url(enc.encode(JSON.stringify(blob)));
}

export function decodeMigrationHash(hash, { maxBytes = DEFAULT_MAX_BYTES } = {}) {
  if (typeof hash !== 'string' || !hash.startsWith(PREFIX)) return null;
  const body = hash.slice(PREFIX.length);
  if (!body || body.length > Math.ceil(maxBytes * 1.4) || !/^[A-Za-z0-9_-]+$/.test(body)) return null;
  try {
    const bytes = base64UrlToBytes(body);
    if (bytes.length > maxBytes) return null;
    const parsed = JSON.parse(dec.decode(bytes));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function hasSavedProfiles(blob) {
  if (!blob || typeof blob !== 'object' || !blob.profiles || typeof blob.profiles !== 'object') return false;
  const list = Object.values(blob.profiles);
  if (!list.length) return false;
  if (list.length > 1) return true;
  const only = list[0];
  if (!only || typeof only !== 'object') return false;
  if (Array.isArray(only.records) && only.records.length > 0) return true;
  if (only.onboarded === true || only.played === true) return true;
  return typeof only.name === 'string' && only.name.trim() !== '' && only.name.trim() !== 'player';
}

export function buildMigrationRedirect(rawStored, { targetOrigin = 'https://cube.arackal.org', pathname = '/', search = '', hash = '' } = {}) {
  const origin = targetOrigin.replace(/\/+$/, '');
  const plain = origin + (pathname || '/') + (search || '') + (hash || '');
  const hasRaceRoute = /^\/race(?:\/|$)/.test(pathname) || /[?&]race(?:=|&|$)/.test(search) || (hash.length > 1 && !hash.startsWith(PREFIX));
  if (hasRaceRoute || typeof rawStored !== 'string' || !rawStored || rawStored.length > 1_500_000) return plain;
  try {
    const parsed = JSON.parse(rawStored);
    if (!hasSavedProfiles(parsed)) return plain;
    return origin + '/' + encodeMigrationHash(parsed);
  } catch {
    return plain;
  }
}
