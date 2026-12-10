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
