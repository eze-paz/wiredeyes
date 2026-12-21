// Wiredeyes: shows a device's screen in a window of its own. No account, nothing to install on the Mac.
// The picture travels through an existing `ssh` key connection to the device's screen sharing (port 5900).
// Opening the app needs a code that renews once a month (scan the QR on first start with an authenticator
// app). The code also encrypts the remembered usernames and passwords in devices.json. The page is served
// on 127.0.0.1 only, under a secret address that changes at every start. The app ends 10 s after its window closes.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import net from 'node:net'; import crypto from 'node:crypto';
import { randomBytes } from 'node:crypto'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { base32, base32decode, totp, totp30, verify, monthIndex, loadDevices, saveDevices } from './gate.mjs';
import { Bonjour } from 'bonjour-service';

const here = path.dirname(fileURLToPath(import.meta.url)), SSH = 'C:/Windows/System32/OpenSSH/ssh.exe';
const GATE = path.join(here, 'gate.json'), STORE = path.join(here, 'devices.json');
const lib = path.join(here, 'node_modules', '@novnc', 'novnc'), types = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8' };
const NAME = /^[A-Za-z0-9 ._\-]{1,40}$/, WORD = /^[A-Za-z0-9._\-]{1,80}$/, PORT = /^(6[0-5][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3})$/;
const secretPath = '/' + randomBytes(24).toString('hex') + '/';

// Devices are identities, not addresses: each one keeps a list of ways to reach it. A direct or tunnel
// endpoint is probed with a quick TCP connect (first answer wins, so same-LAN traffic skips the hub);
// if none answers, the ssh tunnel is the fallback. Nearby devices are found by browsing the LAN's
// screen-sharing advertisements (mDNS); they only ever suggest, and a device's endpoints say where it was seen.
const lastSeenPick = {}; let mDNS = new Map();
try { const bon = new Bonjour(); bon.find({ type: 'rfb' }, (svc) => { const a = (svc.addresses || []).find((x) => net.isIP(x)) || svc.host; if (a) mDNS.set(a + ':' + svc.port, { name: svc.name || 'Device', host: a, port: svc.port, seen: Date.now() }); });
  setInterval(() => { const cut = Date.now() - 120000; for (const [k, v] of mDNS) if (v.seen < cut) mDNS.delete(k); }, 30000).unref(); } catch {}

function pick(d) {
  const eps = (d.endpoints || []).filter((e) => e.kind !== 'ssh'), tried = new Set(); let left = eps.length;
  return new Promise((res) => {
    const live = new Set(); let done = false;
    const finish = (ep) => { if (done) return; done = true; for (const s of live) s.destroy(); res(ep); };
    const timer = setTimeout(() => finish(null), 1200);
    if (!left) { clearTimeout(timer); return finish(null); }
    for (const e of eps) { const k = e.addr + ':' + e.port; if (tried.has(k)) { if (--left <= 0) { clearTimeout(timer); finish(null); } continue; } tried.add(k);
      const s = net.connect(+e.port, e.addr); live.add(s);
      s.on('connect', () => { clearTimeout(timer); finish(e); });
      s.on('error', () => {});
      s.on('close', () => { live.delete(s); if (--left <= 0 && !done) { clearTimeout(timer); finish(null); } });
      s.setTimeout(1200, () => s.destroy()); } });
}

// the monthly code's secret: created on the first start and kept in gate.json (deleting it starts over)
let gate;
if (fs.existsSync(GATE)) gate = JSON.parse(fs.readFileSync(GATE, 'utf8'));
else { gate = { secret: base32(randomBytes(20)), pending: true }; fs.writeFileSync(GATE, JSON.stringify(gate, null, 1)); }
const totpSecret = base32decode(gate.secret);
let session = null; // { devices, month } once this month's code has been entered
const find = (id) => session && session.devices.find((d) => d.id === id);
const save = () => saveDevices(STORE, totpSecret, session.month, session.devices);
const uri = 'otpauth://totp/' + encodeURIComponent('Wiredeyes monthly code') + '?secret=' + gate.secret + '&period=2592000&digits=6&algorithm=SHA1';

const server = http.createServer(async (q, r) => {
  const p = decodeURIComponent(q.url.split('?')[0]);
  if (!p.startsWith(secretPath) || q.headers.host !== own) { r.writeHead(404); return r.end(); }
  const rel = p.slice(secretPath.length);
  const json = (code, o) => { r.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); r.end(JSON.stringify(o)); };
  try {
    if (rel === 'api/state') return json(200, session
      ? { mode: 'ok', devices: session.devices.map(({ id, name, host, user, port, vuser, pass, endpoints }) => ({ id, name, host, user, port, vuser, hasPass: !!pass, endpoints: (endpoints || []).filter((e) => e.kind !== 'ssh').map(({ kind, addr, port, seen }) => ({ kind, addr, port, seen })) })), nearby: [...mDNS.values()] }
      : { mode: gate.pending ? 'setup' : 'gate' });
    if (rel === 'api/nearby') return json(200, [...mDNS.values()]);
    if (rel === 'qr.png') { if (gate.pending && !session) return r.end(await QRCode.toBuffer(uri, { margin: 1, width: 232 })); r.writeHead(404); return r.end(); }
    // static files: the page, and noVNC from its folder; anything else falls through to the API below
    if (rel === '' || rel.startsWith('lib/')) {
      const file = rel === '' ? path.join(here, 'page.html') : path.join(lib, rel.slice(4));
      if (rel !== '' && (!file.startsWith(lib + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
      // noVNC takes a secret number as long as the Mac's 4096-bit prime, which only makes signing in slower; 512 bits are as safe here and quick
      if (rel === 'lib/core/crypto/dh.js') { const t = fs.readFileSync(file, 'utf8'), short = t.replace('new Uint8Array(this._keyBytes)', 'new Uint8Array(Math.min(this._keyBytes, 64))'); if (short === t) console.error('dh.js has changed: signing in will be slow'); return r.end(short); }
      return fs.createReadStream(file).pipe(r);
    }
    if (rel === 'api/unlock') {
      const { code } = await body(q);
      if (!verify(totpSecret, code)) return json(403, { error: 'That code did not work.' });
      const loaded = loadDevices(STORE, totpSecret);
      if (loaded.devices === null) return json(500, { error: 'The saved device list could not be opened. Deleting devices.json resets it.' });
      session = { devices: loaded.devices, month: monthIndex() };
      let moved = false;
      for (const d of session.devices) if (!d.endpoints) { d.endpoints = [{ kind: 'ssh', addr: d.host, port: d.port, seen: 0 }]; moved = true; }
      if (moved || loaded.month !== session.month) save(); // re-encrypt with this month's key
      if (gate.pending) { gate.pending = false; fs.writeFileSync(GATE, JSON.stringify(gate, null, 1)); }
      return json(200, { ok: true });
    }
    if (!session) return json(403, { error: 'Locked.' });
    if (rel === 'api/lock') { session = null; return json(200, { ok: true }); }
    if (rel === 'api/pick') {
      const d = find((await body(q)).id); if (!d) return json(404, { error: 'No such device.' });
      const ep = await pick(d);
      if (ep) { ep.seen = Date.now(); save(); }
      lastSeenPick[d.id] = { ep, until: Date.now() + 5000 };
      return json(200, { kind: ep ? ep.kind : 'ssh' });
    }
    if (rel === 'api/device') {
      const { id, name, host, user, port } = await body(q);
      if (!NAME.test(name || '') || !WORD.test(host || '') || !WORD.test(user || '') || !PORT.test(String(port || ''))) return json(400, { error: 'Check the fields: name, address, user and port.' });
      if (id) { const d = find(id); if (!d) return json(404, { error: 'No such device.' }); Object.assign(d, { name, host, user, port: +port }); }
      else session.devices.push({ id: randomBytes(4).toString('hex'), name, host, user, port: +port, vuser: '', pass: '', endpoints: [{ kind: 'direct', addr: host, port: +port, seen: 0 }, { kind: 'ssh', addr: host, port: +port, seen: 0 }] });
      save(); return json(200, { ok: true });
    }
    if (rel === 'api/device/remove') { const { id } = await body(q); const i = session.devices.findIndex((d) => d.id === id); if (i < 0) return json(404, { error: 'No such device.' }); session.devices.splice(i, 1); save(); return json(200, { ok: true }); }
    if (rel === 'api/forget') { const d = find((await body(q)).id); if (!d) return json(404, { error: 'No such device.' }); d.vuser = ''; d.pass = ''; save(); return json(200, { ok: true }); }
    if (rel === 'api/creds') {
      const b = q.method === 'POST' ? await body(q) : {}, d = find(q.method === 'POST' ? b.id : new URL(q.url, 'http://x').searchParams.get('id'));
      if (!d) return json(404, { error: 'No such device.' });
      if (q.method === 'POST') { d.vuser = String(b.user || '').slice(0, 80); d.pass = String(b.pass || '').slice(0, 80); save(); return json(200, { ok: true }); }
      return json(200, { user: d.vuser || '', pass: d.pass || '' });
    }
  } catch (e) { json(500, { error: 'Something went wrong.' }); }
});

async function body(q) { const d = await new Promise((res) => { let s = ''; q.on('data', (c) => { if ((s += c).length > 1e5) q.destroy(); }); q.on('end', () => res(s)); }); try { return JSON.parse(d || '{}'); } catch { return {}; } }

// what carries the screen: ssh's standard input and output to the device's port 5900, or a plain connection in tests (TARGET=host:port)
function open(d, ep) {
  if (ep && ep.kind !== 'ssh') { const s = net.connect(+ep.port, ep.addr); return { in: s, out: s, end: () => s.destroy(), on: (f) => { s.on('error', (e) => f(e.message)); s.on('close', () => f('')); } }; }
  if (process.env.TARGET) { const [h, p] = process.env.TARGET.split(':'), s = net.connect(+p, h); return { in: s, out: s, end: () => s.destroy(), on: (f) => { s.on('error', (e) => f(e.message)); s.on('close', () => f('')); } }; }
  const c = spawn(SSH, ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-W', '127.0.0.1:' + (ep ? ep.port : d.port), d.user + '@' + (ep ? ep.addr : d.host)], { windowsHide: true });
  let err = ''; c.stderr.on('data', (x) => { err = (err + x).slice(-400); }); c.stdin.on('error', () => {});
  return { in: c.stdin, out: c.stdout, end: () => c.kill(), on: (f) => { c.on('error', (e) => f(e.message)); c.on('close', () => f(err)); } };
}

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false }); let windows = 0, bye = setTimeout(() => process.exit(0), 90000);
server.on('upgrade', (q, s, head) => {
  const u = new URL(q.url, 'http://x');
  const what = u.pathname === secretPath + 'screen' ? 'screen' : u.pathname === secretPath + 'alive' ? 'alive' : '';
  if (!what || q.headers.host !== own || q.headers.origin !== 'http://' + own) { s.destroy(); return; }
  wss.handleUpgrade(q, s, head, (ws) => {
    ws.on('error', () => {});
    if (what === 'alive') { windows++; clearTimeout(bye); ws.on('close', () => { if (--windows === 0) bye = setTimeout(() => process.exit(0), 10000); }); return; }
    const d = find(u.searchParams.get('d'));
    if (!d) return ws.close(1011, 'Unknown device');
    const cached = lastSeenPick[d.id];
    const t = open(d, cached && cached.until > Date.now() ? cached.ep : null); let done = false;
    t.out.on('data', (x) => { if (ws.readyState === 1) { ws.send(x); if (ws.bufferedAmount > 8e6) { t.out.pause(); const i = setInterval(() => { if (ws.bufferedAmount < 1e6 || ws.readyState !== 1) { clearInterval(i); t.out.resume(); } }, 5); } } });
    ws.on('message', (x) => { if (!done) t.in.write(x); }); ws.on('close', () => { done = true; t.end(); });
    t.on((why) => { if (!done) { done = true; ws.close(1011, Buffer.from(why.trim().split('\n').pop() || 'The device closed the connection').subarray(0, 120).toString('utf8').replace(/\ufffd+$/, '')); } });
  });
});

if (process.argv[2] === '--code') { console.log('Code now (renews every 30 s): ' + totp30(totpSecret)); console.log("This month's code: " + totp(totpSecret)); console.log(uri); process.exit(0); }

let own = ''; server.listen(0, '127.0.0.1', () => {
  own = '127.0.0.1:' + server.address().port; const url = 'http://' + own + secretPath;
  if (process.env.NO_WINDOW) return console.log(url);
  const browser = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((f) => fs.existsSync(f));
  spawn(browser, ['--app=' + url, '--window-size=1500,950'], { detached: true, stdio: 'ignore' }).unref();
});
