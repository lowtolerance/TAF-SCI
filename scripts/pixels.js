// Loopback-only static modules. The browser reads the user's selected game
// files locally. There are no file upload, save or game download endpoints.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const port = Number(process.env.PORT || 3036);
const server = createServer(async (req, res) => {
  let path = req.url === '/' ? 'web/index.html' : req.url.slice(1);
  if (!['GET', 'HEAD'].includes(req.method) || req.headers.host !== '127.0.0.1:' + server.address().port ||
      !/^(web\/(index\.html|app\.js)|(?:src|taf|audio|fixtures)\/(?:[\w-]+\/)*[\w-]+\.js)$/.test(path)) {
    res.writeHead(404).end(); return;
  }
  path = path.replace(/^taf\//, 'node_modules/@lowtolerance/taf/src/')
    .replace(/^audio\//, 'node_modules/@lowtolerance/taf-audio/src/');
  try {
    const bytes = await readFile(new URL('../' + path, import.meta.url));
    res.writeHead(200, { 'Content-Type': (path.endsWith('.js') ? 'text/javascript' : 'text/html') + '; charset=utf-8',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-cache' }).end(bytes);
  } catch { res.writeHead(404).end(); }
});
server.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port));
