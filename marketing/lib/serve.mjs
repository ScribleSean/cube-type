// Serves the repository root on a local port, the same way the browser tests do.
import { existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon',
};

export async function serve(root) {
  const base = normalize(root.endsWith(sep) ? root : root + sep);
  const server = http.createServer((req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch { res.writeHead(400); return res.end(); }
    let full = normalize(join(base, pathname));
    if (!(full + sep).startsWith(base)) { res.writeHead(403); return res.end(); }
    // The site has no dot-files; this keeps .git and the like out of reach.
    if (full.slice(base.length).split(sep).some((part) => part.startsWith('.'))) { res.writeHead(404); return res.end(); }
    if (existsSync(full) && statSync(full).isDirectory()) {
      if (!pathname.endsWith('/')) { res.writeHead(301, { location: pathname + '/' }); return res.end(); }
      full = join(full, 'index.html');
    }
    if (!existsSync(full)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[extname(full)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(full));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => server.close() };
}
