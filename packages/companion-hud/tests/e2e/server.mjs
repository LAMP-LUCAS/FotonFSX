import http from 'http';
import fs from 'fs';
import path from 'path';

const PORT = process.env.PORT || 8080;
// Raiz fixa: diretorio de companion-hud (2 niveis acima de tests/e2e/),
// independente do diretorio de execucao do processo.
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  let urlPath = req.url.split('?')[0].split('#')[0];
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(ROOT, urlPath);
  fs.stat(filePath, (err, stat) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found: ' + urlPath);
      return;
    }
    if (stat.isDirectory()) {
      // Indice de diretorio (como python -m http.server): o loader do kneeboard
      // descobre paineis via listagem, sem isso gera 404 no console.
      fs.readdir(filePath, { withFileTypes: true }, (e, entries) => {
        if (e) {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('404 Not Found: ' + urlPath);
          return;
        }
        const html = '<!DOCTYPE html><html><head><title>Directory listing</title></head><body><h1>Directory listing for ' + urlPath + '</h1><ul>' +
          entries.map((en) => '<li><a href="' + encodeURIComponent(en.name) + '">' + en.name + (en.isDirectory() ? '/' : '') + '</a></li>').join('') +
          '</ul></body></html>';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
      });
      return;
    }
    if (!stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found: ' + urlPath);
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`Servidor HTTP em http://localhost:${PORT} (raiz: ${ROOT})`);
});
