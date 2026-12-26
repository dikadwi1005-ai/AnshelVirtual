import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import cloudApi from '../api/route.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const buildDirectory = resolve(root, '.vercel-public');
const staticDirectory = existsSync(resolve(buildDirectory, 'index.html'))
  ? buildDirectory
  : resolve(root, 'public');

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json',
  '.obj': 'text/plain',
  '.mtl': 'text/plain',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

const CSP =
  "default-src 'self'; script-src 'self' 'sha256-hgLgPU7rxmmm7dzXOMwTFrW/dteHLkY65W96LQcueDs='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

async function readBody(req: import('node:http').IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > 512_000) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

const server = createServer(async (req, res) => {
  try {
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost');
    const url = new URL(req.url || '/', `${proto}://${host}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      const payload = JSON.stringify({ ok: true, service: 'anshel-virtual' });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : payload);
      return;
    }

    if (pathname.startsWith('/api/')) {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) headers.append(key, item);
        } else {
          headers.set(key, value);
        }
      }

      const method = req.method || 'GET';
      let body: Uint8Array | undefined;
      if (method !== 'GET' && method !== 'HEAD') {
        try {
          body = await readBody(req);
        } catch (err) {
          if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
            res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Ukuran permintaan terlalu besar.' }));
            return;
          }
          throw err;
        }
      }

      const webRequest = new Request(url.toString(), {
        method,
        headers,
        body: body && body.length > 0 ? body : undefined,
      });

      const webResponse = await cloudApi.fetch(webRequest);
      const responseHeaders: Record<string, string | string[]> = {};
      webResponse.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') return;
        responseHeaders[key] = value;
      });
      const setCookies =
        typeof webResponse.headers.getSetCookie === 'function'
          ? webResponse.headers.getSetCookie()
          : [];
      if (setCookies.length > 0) {
        responseHeaders['set-cookie'] = setCookies;
      }

      const responseBuffer = Buffer.from(await webResponse.arrayBuffer());
      res.writeHead(webResponse.status, responseHeaders);
      res.end(method === 'HEAD' ? undefined : responseBuffer);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Metode tidak diizinkan.' }));
      return;
    }

    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = resolve(staticDirectory, relative);
    const contentType = mime[extname(file)];
    if (!file.startsWith(staticDirectory + sep) || !contentType || !(await stat(file).catch(() => null))?.isFile()) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'File tidak ditemukan.' }));
      return;
    }

    const content = await readFile(file);
    const cache = /^assets\//.test(relative)
      ? 'public, max-age=31536000, immutable'
      : 'no-store';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': CSP,
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch (error) {
    console.error('Cloud Run server error:', error);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    res.end(JSON.stringify({ error: 'Kesalahan internal.' }));
  }
});

const port = Number(process.env.PORT || 8080);
server.listen(port, '0.0.0.0', () => {
  console.log(`Anshel Virtual Tech listening on 0.0.0.0:${port}`);
});
