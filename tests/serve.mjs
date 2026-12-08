// A tiny static file server for the browser walk, the same on Linux, macOS and Windows (node only).
// node tests/serve.mjs <folder> <port>  — serves the folder at 127.0.0.1:<port>; folders serve their index.html.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const [root, port] = [path.resolve(process.argv[2] || "."), +(process.argv[3] || 8765)];
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8" };

http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400).end(); return; }
  let file = path.join(root, rel);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }   // never outside the folder
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html"); } catch { /* handled below */ }
  fs.readFile(file, (err, body) => {
    if (err) {
      const nf = path.join(root, "404.html");
      res.writeHead(404, { "content-type": TYPES[".html"] });
      res.end(fs.existsSync(nf) ? fs.readFileSync(nf) : "not found");
      return;
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-store" });
    res.end(body);
  });
}).listen(port, "127.0.0.1", () => console.log(`serving ${root} at http://127.0.0.1:${port}`));
