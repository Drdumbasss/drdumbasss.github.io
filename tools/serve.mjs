// Shows a built website on this computer, the way GitHub Pages serves it: folders open their
// index.html, an address without its last slash is sent on, a missing one gets 404.html.
//
//   node tools/serve.mjs [dir] [--base /folder/] [--port 8080]
//
// dir: dist-site if not given. --base: the folder the site will live in, to try it as
// http://localhost:8080/folder/.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json',
};
const PACKED = new Set(['.html', '.css', '.js', '.svg', '.txt', '.xml', '.webmanifest']);

export function serve(dir, { base = '/', port = 0 } = {}) {
  dir = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const send = (status, file) => {
      const ext = path.extname(file), zip = PACKED.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      const data = fs.readFileSync(file);
      res.writeHead(status, { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': 'max-age=600', ...(zip ? { 'content-encoding': 'gzip' } : {}) });
      res.end(req.method === 'HEAD' ? undefined : zip ? gzipSync(data) : data);
    };
    const missing = () => {
      const page = path.join(dir, '404.html');
      if (fs.existsSync(page)) send(404, page); else { res.writeHead(404); res.end('Not found'); }
    };
    let url;
    try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); res.end(); return; }
    if (base !== '/' && url === base.slice(0, -1)) { res.writeHead(301, { location: base }); res.end(); return; }
    if (!url.startsWith(base)) { missing(); return; }
    const file = path.join(dir, url.slice(base.length));
    if (file !== dir && !file.startsWith(dir + path.sep)) { missing(); return; }
    const stat = fs.existsSync(file) ? fs.statSync(file) : null;
    if (!stat) missing();
    else if (stat.isFile()) send(200, file);
    else if (!url.endsWith('/')) { res.writeHead(301, { location: url + '/' }); res.end(); }
    else if (fs.existsSync(path.join(file, 'index.html'))) send(200, path.join(file, 'index.html'));
    else missing();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://localhost:${server.address().port}${base}` }));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ''; };
  const dir = args[0] && !args[0].startsWith('--') ? args[0] : fileURLToPath(new URL('../dist-site', import.meta.url));
  if (!fs.existsSync(path.join(dir, 'index.html'))) { console.error(`There is no built site in ${dir}. Run npm run site first.`); process.exit(1); }
  const base = value('--base') ? `/${value('--base').replace(/^\/+|\/+$/g, '')}/`.replace('//', '/') : '/';
  const { url } = await serve(dir, { base, port: Number(value('--port')) || 8080 });
  console.log(`The site is at ${url} (stop with Ctrl+C)`);
}
