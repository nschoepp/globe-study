import http.server, ssl, io, re, sys, json
from PIL import Image, ImageDraw
LOG = []
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path == '/__log':
            b = json.dumps(LOG).encode(); self.send_response(200)
            self.send_header('Content-Type','application/json'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b); return
        m = re.search(r'/g/(\d+)/(\d+)/(\d+)\.jpg', self.path)
        if not m: self.send_response(404); self.end_headers(); return
        z, y, x = map(int, m.groups()); LOG.append([z, x, y])
        im = Image.new('RGB', (256, 256), (150, 40, 150))
        d = ImageDraw.Draw(im)
        for i in range(0, 256, 32):
            for j in range(0, 256, 32):
                if (i//32 + j//32) % 2: d.rectangle([i, j, i+31, j+31], fill=(190, 80, 190))
        d.rectangle([0,0,255,255], outline=(255,255,0), width=2)
        d.text((10, 10), f"EOX z{z}/{x}/{y}", fill=(255,255,255))
        buf = io.BytesIO(); im.save(buf, 'JPEG', quality=80); b = buf.getvalue()
        self.send_response(200)
        self.send_header('Content-Type', 'image/jpeg'); self.send_header('Content-Length', str(len(b)))
        self.send_header('Access-Control-Allow-Origin', '*'); self.end_headers(); self.wfile.write(b)
"""Stand-in for tiles.maps.eox.at used by test-imagery.js: labelled magenta
checkerboard tiles on 127.0.0.1:443, plus /__log listing every tile served."""
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 443), H)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); import os, subprocess, tempfile
d = tempfile.mkdtemp()
subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', d + '/k.pem',
                '-out', d + '/c.pem', '-days', '2', '-subj', '/CN=tiles.maps.eox.at'],
               check=True, capture_output=True)
ctx.load_cert_chain(d + '/c.pem', d + '/k.pem')
srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
print('fake eox on 443', flush=True); srv.serve_forever()
