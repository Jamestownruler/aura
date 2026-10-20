#!/usr/bin/env node
/**
 * Serve the phone stand-in so a laptop can play the PWA's half of the QR loop.
 *
 *   node AuRA-QR/test/serve.mjs
 *
 * Why it exists: the kiosk generates the challenge AND verifies the answer, so
 * closing the two-scan loop normally needs the PWA on a second phone. This
 * serves a page that plays the phone half from a laptop screen instead.
 *
 * Scope is deliberately narrow: it serves ONLY test/ and pwa/, because the
 * stand-in imports the PWA's real modules and must not expose anything else.
 * It is a dev tool on the LAN, not a deployment.
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PORT = Number(process.env.PORT || 8099);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const server = createServer(async (req, res) => {
  const started = Date.now();
  // Declared out here, not inside the try: the log line in the finally block
  // needs it, and a `let` inside the try is not in scope there. Getting that
  // wrong killed the server on its first request.
  let path = req.url ?? '/';
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    path = decodeURIComponent(url.pathname);
    if (path === '/') path = '/test/stand-in.html';

    // Only these two trees are reachable. normalize() collapses ".." before the
    // prefix check, so an encoded traversal cannot escape the repo. Windows
    // separators are folded to "/" first: path.normalize emits backslashes here,
    // and a /-anchored test would then reject every legitimate path.
    const rel = normalize(path).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!/^(test|pwa)\//.test(rel)) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      return res.end('Only /test/ and /pwa/ are served here.');
    }

    const file = join(ROOT, rel);
    if (!file.startsWith(ROOT)) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      return res.end('Forbidden');
    }

    const body = await readFile(file);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(body);
  } catch (error) {
    const code = error.code === 'ENOENT' ? 404 : 500;
    res.writeHead(code, { 'content-type': 'text/plain' });
    res.end(code === 404 ? 'Not found' : 'Server error');
  } finally {
    // One line per request, so a test in progress can be watched rather than
    // guessed at. A 404 here is the interesting one: it means the browser
    // asked for something the page imports, and the page is now broken.
    console.log(`${String(res.statusCode).padEnd(3)} ${req.method} ${path}  ${Date.now() - started}ms`);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`AuRA-QR test stand-in`);
  console.log(`  local:   http://localhost:${PORT}/`);
  console.log(`  stand-in http://localhost:${PORT}/test/stand-in.html`);
});