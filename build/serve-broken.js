/* A deliberately hostile static server, for testing the app's fallback path.
   Simulates the two ways a CDN breaks PMTiles:

     node build/serve-broken.js 8081 norange   # ignores Range, returns 200 + whole file
     node build/serve-broken.js 8081 gzip      # honours Range but gzip-encodes the body
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..', 'dist');
const PORT = Number(process.argv[2] || 8081);
const MODE = process.argv[3] || 'norange';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.pbf': 'application/x-protobuf', '.pmtiles': 'application/octet-stream'
};

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }

  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('not found'); return; }
    const type = TYPES[path.extname(file)] || 'application/octet-stream';
    const isArchive = file.endsWith('.pmtiles');
    const range = req.headers.range;

    if (isArchive && MODE === 'norange') {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size });
      fs.createReadStream(file).pipe(res);
      return;
    }

    if (isArchive && MODE === 'gzip') {
      const body = fs.readFileSync(file);
      const slice = range
        ? body.subarray(Number(/bytes=(\d+)-(\d*)/.exec(range)[1]),
                        Number(/bytes=(\d+)-(\d*)/.exec(range)[2] || st.size - 1) + 1)
        : body;
      const gz = zlib.gzipSync(slice);
      res.writeHead(range ? 206 : 200, {
        'Content-Type': type,
        'Content-Encoding': 'gzip',
        'Content-Length': gz.length,
        ...(range ? { 'Content-Range': `bytes 0-${slice.length - 1}/${st.size}` } : {})
      });
      res.end(gz);
      return;
    }

    // everything else behaves normally, including ranges
    const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m[1] === '' ? st.size - Number(m[2]) : Number(m[1]);
      let end = m[1] === '' ? st.size - 1 : (m[2] === '' ? st.size - 1 : Number(m[2]));
      start = Math.max(0, start); end = Math.min(st.size - 1, end);
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${st.size}`,
                           'Content-Length': end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { ...head, 'Content-Length': st.size });
      fs.createReadStream(file).pipe(res);
    }
  });
}).listen(PORT, () => console.log(`hostile server (${MODE}) on http://localhost:${PORT}`));
