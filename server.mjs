// Mac screen: shows the Mac mini's screen in a window of its own. No account, nothing to install on the Mac.
// The picture travels through the existing `ssh macmini` connection to macOS Screen Sharing (port 5900 on the Mac).
// The page is served on 127.0.0.1 only, under a secret address that changes at every start. The password stays in the page:
// it is used to sign in to the Mac and never stored or logged. The app ends 10 s after its window is closed.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import net from 'node:net';
import { randomBytes } from 'node:crypto'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url)), HOST = process.env.MAC_HOST || 'macmini';
const SSH = 'C:/Windows/System32/OpenSSH/ssh.exe', secret = '/' + randomBytes(24).toString('hex') + '/';
const lib = path.join(here, 'node_modules', '@novnc', 'novnc'), types = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8' };

const server = http.createServer((q, r) => {
  const p = decodeURIComponent(q.url.split('?')[0]);
  if (!p.startsWith(secret) || q.headers.host !== own) { r.writeHead(404); return r.end(); }
  const rel = p.slice(secret.length), file = rel === '' ? path.join(here, 'page.html') : path.join(lib, rel.replace(/^lib\//, ''));
  if (rel !== '' && (!rel.startsWith('lib/') || !file.startsWith(lib + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
  // noVNC takes a secret number as long as the Mac's 4096-bit prime, which only makes signing in slower; 512 bits are as safe here and quick
  if (rel === 'lib/core/crypto/dh.js') { const t = fs.readFileSync(file, 'utf8'), short = t.replace('new Uint8Array(this._keyBytes)', 'new Uint8Array(Math.min(this._keyBytes, 64))'); if (short === t) console.error('dh.js has changed: signing in will be slow'); return r.end(short); }
  fs.createReadStream(file).pipe(r);
});

// what carries the screen: ssh's standard input and output, or a plain connection in tests (TARGET=host:port)
function open() {
  if (process.env.TARGET) { const [h, p] = process.env.TARGET.split(':'), s = net.connect(+p, h); return { in: s, out: s, end: () => s.destroy(), on: (f) => { s.on('error', (e) => f(e.message)); s.on('close', () => f('')); } }; }
  const c = spawn(SSH, ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-W', '127.0.0.1:5900', HOST], { windowsHide: true }); let err = '';
  c.stderr.on('data', (d) => { err = (err + d).slice(-400); }); c.stdin.on('error', () => {});
  return { in: c.stdin, out: c.stdout, end: () => c.kill(), on: (f) => { c.on('error', (e) => f(e.message)); c.on('close', () => f(err)); } };
}

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false }); let windows = 0, bye = setTimeout(() => process.exit(0), 90000);
server.on('upgrade', (q, s, head) => {
  const what = q.url === secret + 'screen' ? 'screen' : q.url === secret + 'alive' ? 'alive' : '';
  if (!what || q.headers.host !== own || q.headers.origin !== 'http://' + own) { s.destroy(); return; }
  wss.handleUpgrade(q, s, head, (ws) => {
    ws.on('error', () => {});
    if (what === 'alive') { windows++; clearTimeout(bye); ws.on('close', () => { if (--windows === 0) bye = setTimeout(() => process.exit(0), 10000); }); return; }
    const t = open(); let done = false;
    t.out.on('data', (d) => { if (ws.readyState === 1) { ws.send(d); if (ws.bufferedAmount > 8e6) { t.out.pause(); const i = setInterval(() => { if (ws.bufferedAmount < 1e6 || ws.readyState !== 1) { clearInterval(i); t.out.resume(); } }, 5); } } });
    ws.on('message', (d) => { if (!done) t.in.write(d); }); ws.on('close', () => { done = true; t.end(); });
    t.on((why) => { if (!done) { done = true; ws.close(1011, Buffer.from(why.trim().split('\n').pop() || 'The Mac closed the connection').subarray(0, 120).toString('utf8').replace(/\ufffd+$/, '')); } });
  });
});

let own = ''; server.listen(0, '127.0.0.1', () => {
  own = '127.0.0.1:' + server.address().port; const url = 'http://' + own + secret;
  if (process.env.NO_WINDOW) return console.log(url);
  const browser = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((f) => fs.existsSync(f));
  spawn(browser, ['--app=' + url, '--window-size=1500,950'], { detached: true, stdio: 'ignore' }).unref();
});
