// Routes ?race links and legacy cube.arackal.org/#CODE invite links into race/.
const FALSEY = new Set(['0', 'false']);
const TRUTHY = new Set(['', '1', 'true']);

function parseCode(raw) {
  let s = String(raw || '');
  try { s = decodeURIComponent(s); } catch {}
  s = s.trim();
  if (!/^[A-Za-z0-9-]+$/.test(s)) return '';
  const code = s.replace(/-/g, '').toUpperCase();
  return code.length >= 4 && code.length <= 8 ? code : '';
}

export function raceRedirectUrl(search = '', hash = '') {
  const hashCode = parseCode(String(hash || '').replace(/^#/, ''));
  const params = new URLSearchParams(search);
  if (params.has('race')) {
    const val = (params.get('race') || '').trim();
    const low = val.toLowerCase();
    if (FALSEY.has(low)) return null;
    const code = TRUTHY.has(low) ? hashCode : (parseCode(val) || hashCode);
    return code ? `race/#${code}` : 'race/';
  }
  return hashCode ? `race/#${hashCode}` : null;
}
