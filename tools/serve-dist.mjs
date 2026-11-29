/**
 * Мини-сервер для локальной проверки production-сборки и PWA.
 * Без зависимостей: node tools/serve-dist.mjs [port]
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const port = Number(process.argv[2] ?? 4174);
const root = resolve(process.argv[3] ?? 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
    const requested = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');

    // пробуем: файл как есть → index.html в подкаталоге → корневой index.html (SPA-фолбэк)
    const candidates = [
      join(root, requested),
      join(root, requested, 'index.html'),
      join(root, 'index.html'),
    ];

    let filePath = null;
    for (const candidate of candidates) {
      try {
        const info = await stat(candidate);
        if (info.isFile()) {
          filePath = candidate;
          break;
        }
      } catch {
        continue;
      }
    }

    if (!filePath) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(`Not found: ${requested}`);
      return;
    }

    const data = await readFile(filePath);
    response.writeHead(200, {
      'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': '/',
    });
    response.end(data);
  } catch (error) {
    response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(`Server error: ${String(error)}`);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Pastry OS build served at http://127.0.0.1:${port}`);
});
