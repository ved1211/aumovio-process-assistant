// Local dev server: serves the static files and runs /api/analyze like Vercel does.
// Usage: node scripts/dev-server.mjs [port]   (reads .env.local if present)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Readable } from 'node:stream';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.PORT) || Number(process.argv[2]) || 4173;

const envFile = path.join(root, '.env.local');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

// Apply the same response headers as vercel.json, so CSP problems show up locally.
const vercelHeaders = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8')).headers || [];
function headersFor(pathname) {
  const out = {};
  for (const rule of vercelHeaders) {
    const re = new RegExp('^' + rule.source.replace(/\(\.\*\)/g, '.*') + '$');
    if (re.test(pathname)) for (const h of rule.headers) out[h.key] = h.value;
  }
  return out;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/api/analyze') {
    const { GET, POST } = await import('../api/analyze.js');
    if (req.method === 'GET') {
      const response = GET(new Request(url, { headers: req.headers }));
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    const request = new Request(url, {
      method: 'POST',
      headers: { ...req.headers, 'x-real-ip': req.socket.remoteAddress || '127.0.0.1' },
      body: Readable.toWeb(req),
      duplex: 'half',
      signal: controller.signal,
    });
    const response = await POST(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) {
      for await (const chunk of response.body) res.write(chunk);
    }
    res.end();
    return;
  }

  let file = path.join(root, decodeURIComponent(url.pathname));
  if (!file.startsWith(root) || /\/(api|scripts|node_modules)\//.test(url.pathname) || url.pathname.includes('/.')) {
    res.writeHead(404).end('Not found');
    return;
  }
  try {
    const info = await stat(file);
    if (info.isDirectory()) file = path.join(file, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, {
      ...headersFor(url.pathname),
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Dev server on http://localhost:${port}`));
