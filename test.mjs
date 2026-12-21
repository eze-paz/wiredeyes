// Drives the real page in a headless browser against a stand-in device: shows coloured quarters and writes
// down keys and mouse. Ends by deleting gate.json and devices.json, so the next start is a fresh setup.
import net from 'node:net'; import fs from 'node:fs'; import { spawn } from 'node:child_process'; import { createRequire } from 'node:module';
import { base32decode, totp } from './gate.mjs';
const W = 320, H = 200, got = { keys: [], mouse: [] };
const fake = net.createServer((s) => { let st = 0, b = Buffer.alloc(0); s.on('error', () => {}); s.write('RFB 003.008\n');
  const need = (n) => b.length >= n && ((x) => (b = b.subarray(n), x))(b.subarray(0, n));
  s.on('data', (d) => { b = Buffer.concat([b, d]); for (let x; ;) {
    if (st === 0) { if (!need(12)) return; s.write(Buffer.from([1, 2])); st = 1; }
    else if (st === 1) { const c = need(1); if (!c) return; if (c[0] === 2) { s.write(Buffer.alloc(16, 1)); st = 2; } else { s.write(Buffer.alloc(4)); st = 3; } }
    else if (st === 2) { if (!need(16)) return; s.write(Buffer.alloc(4)); st = 3; }
    else if (st === 3) { if (!need(1)) return; const h = Buffer.alloc(24 + 4); h.writeUInt16BE(W, 0); h.writeUInt16BE(H, 2); Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16, 0, 0, 0]).copy(h, 4); h.writeUInt32BE(4, 20); h.write('fake', 24); s.write(h); st = 4; }
    else { if (!b.length) return; const t = b[0], n = t === 0 ? 20 : t === 2 ? (b.length < 4 ? 1e9 : 4 + 4 * b.readUInt16BE(2)) : t === 3 ? 10 : t === 4 ? 8 : t === 5 ? 6 : t === 6 ? (b.length < 8 ? 1e9 : 8 + Math.abs(b.readInt32BE(4))) : 1; if (!(x = need(n))) return;
      if (t === 4 && x[1]) got.keys.push(x.readUInt32BE(4)); if (t === 5) got.mouse.push([x[1], x.readUInt16BE(2), x.readUInt16BE(4)]);
      if (t === 3 && !x[1]) { const r = Buffer.alloc(16 + W * H * 4); r[3] = 1; r.writeUInt16BE(W, 8); r.writeUInt16BE(H, 10); for (let i = 0; i < W * H; i++) { const c = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]][(i % W >= W / 2 ? 1 : 0) + (i >= W * H / 2 ? 2 : 0)]; r[16 + i * 4] = c[0]; r[17 + i * 4] = c[1]; r[18 + i * 4] = c[2]; }
s.write(r); } } } }); });
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
for (const f of ['gate.json', 'devices.json']) fs.rmSync(f, { force: true });
const app = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, NO_WINDOW: '1', TARGET: '127.0.0.1:' + fake.address().port } });
app.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
const url = await new Promise((r) => app.stdout.once('data', (d) => r(String(d).trim()))), FPORT = fake.address().port;
const code = totp(base32decode(JSON.parse(fs.readFileSync('gate.json', 'utf8')).secret));
const gone = new Promise((r) => app.on('exit', r)); let bad = 0;
const ok = (n, v, i = '') => { console.log((v ? 'ok    ' : 'FAIL  ') + n + ' ' + i); if (!v) bad = 1; };
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright'), br = await pw.chromium.launch({ headless: true });
const ctx = await br.newContext({ viewport: { width: 960, height: 600 } }), pg = await ctx.newPage(); pg.on('pageerror', (e) => ok('page error', false, e.message));
await pg.goto(url);
await pg.waitForSelector('#v-setup:not([hidden])');
ok('first start shows the QR to scan', await pg.isVisible('#qr'));
await pg.fill('#setup-code', '000000'); await pg.click('#activate');
await pg.waitForFunction(() => /did not work/.test(document.getElementById('m-setup').textContent), null, { timeout: 8000 });
ok('a wrong code is refused', true);
await pg.fill('#setup-code', code); await pg.click('#activate');
await pg.waitForSelector('#v-devices:not([hidden])');
ok('the right code opens the app', true);
await pg.screenshot({ path: 'shot-devices.png' });
await pg.reload(); await pg.waitForSelector('#v-devices:not([hidden])');
ok('a reload stays open: the code is asked once per start', true);
await pg.click('#lock'); await pg.waitForSelector('#v-gate:not([hidden])');
ok('Lock asks for the code again', await pg.isVisible('#gate-code'));
await pg.fill('#gate-code', '999999'); await pg.click('#unlock');
await pg.waitForFunction(() => /did not work/.test(document.getElementById('m-gate').textContent), null, { timeout: 8000 });
ok('a wrong code is refused at the door too', true);
await pg.fill('#gate-code', code); await pg.click('#unlock'); await pg.waitForSelector('#v-devices:not([hidden])');
await pg.click('#v-devices summary');
await pg.fill('#nd-name', 'Test PC'); await pg.fill('#nd-host', '127.0.0.1'); await pg.fill('#nd-user', 'tester'); await pg.fill('#nd-port', String(FPORT));
await pg.click('#nd-add'); await pg.waitForSelector('#list li');
const id = await pg.evaluate(() => fetch(location.pathname + 'api/state').then((r) => r.json()).then((s) => s.devices[0].id));
ok('a device can be added', /^[0-9a-f]{8}$/.test(id), id);
await pg.fill('#nd-name', 'x'); await pg.fill('#nd-host', '../bad host'); await pg.fill('#nd-user', 'tester'); await pg.click('#nd-add');
await pg.waitForFunction(() => /Check the fields/.test(document.getElementById('m-devices').textContent), null, { timeout: 8000 });
ok('a bad address is refused', (await pg.locator('#list li').count()) === 1);
ok('nearby is a list', Array.isArray(await pg.evaluate(() => fetch(location.pathname + 'api/nearby').then((r) => r.json()))));
const eps = await pg.evaluate((i) => fetch(location.pathname + 'api/state').then((r) => r.json()).then((st) => st.devices[0].endpoints), id);
ok('a new device remembers a direct endpoint', eps.length === 1 && eps[0].kind === 'direct' && eps[0].seen === 0, JSON.stringify(eps));
await pg.click('#list li button'); await pg.waitForFunction(() => /via local network/.test(document.getElementById('via').textContent), null, { timeout: 15000 });
ok('a reachable LAN endpoint is picked and named', true);
await pg.fill('#user', 'Ezequiel'); await pg.fill('#pass', 's3cret!');
await pg.click('#go'); // the button enables when the device asks to sign in
await pg.waitForSelector('#box[hidden]', { state: 'attached', timeout: 15000 }); await pg.waitForTimeout(700);
const c = await pg.evaluate(() => { const k = document.querySelector('#screen canvas'), g = k.getContext('2d'), p = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3).join(); return [k.width + 'x' + k.height, p(10, 10), p(310, 10), p(10, 190), p(310, 190)]; });
ok('picture', c.join(' ') === '320x200 255,0,0 0,255,0 0,0,255 255,255,255', c.join(' '));
ok('the page replaces a missing pointer with its own arrow', await pg.evaluate(() => window.__rfb()?.showDotCursor === true));
await pg.mouse.click(480, 300); await pg.keyboard.type('aB1'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(400);
ok('mouse', got.mouse.some((m) => m[0] === 1 && Math.abs(m[1] - 160) < 2 && Math.abs(m[2] - 100) < 2), JSON.stringify(got.mouse.at(-1)));
ok('keys', [97, 66, 49, 65293].every((k) => got.keys.includes(k)), got.keys.join());
await pg.click('#back-live'); await pg.waitForSelector('#v-devices:not([hidden])'); // leave the live screen first
if (!await pg.isVisible('#nd-name')) await pg.click('#v-devices summary'); // open the panel only if closed
await pg.fill('#nd-name', 'SSH only'); await pg.fill('#nd-host', '127.0.0.1'); await pg.fill('#nd-user', 'tester'); await pg.fill('#nd-port', '59999');
await pg.click('#nd-add'); await pg.waitForFunction(() => document.querySelectorAll('#list li').length === 2, null, { timeout: 8000 });
await pg.locator('#list li').nth(1).locator('button').first().click();
await pg.waitForFunction(() => /via SSH tunnel/.test(document.getElementById('via').textContent), null, { timeout: 15000 });
await pg.fill('#user', 'Ezequiel'); await pg.fill('#pass', 's3cret!'); // first sign-in on this device is manual
await pg.click('#go');
await pg.waitForSelector('#box[hidden]', { state: 'attached', timeout: 15000 });
ok('a dead LAN endpoint falls back to the ssh tunnel', true);
const creds = await pg.evaluate((i) => fetch(location.pathname + 'api/creds?id=' + i).then((r) => r.json()), id);
ok('the password is remembered after a working sign-in', creds.user === 'Ezequiel' && creds.pass === 's3cret!', JSON.stringify(creds));
await pg.click('#back-live'); await pg.waitForSelector('#v-devices:not([hidden])');
ok('the list shows the saved password', /password saved/.test(await pg.textContent('#list li')));
await pg.click('#list li button'); await pg.waitForSelector('#box[hidden]', { state: 'attached', timeout: 15000 });
ok('the next connection signs in by itself', true);
await pg.screenshot({ path: 'shot-view.png' });
ok('other addresses are refused', (await fetch(new URL('/', url))).status === 404 && (await fetch(url + 'lib/../../../../server.mjs')).status === 404 && (await fetch(url + 'lib/..%2f..%2f..%2fserver.mjs')).status === 404);
const { WebSocket: WS } = await import('ws'); ok('other websites are refused', await new Promise((r) => { const w = new WS(url.replace('http', 'ws') + 'screen?d=' + id, { origin: 'https://example.com' }); w.on('open', () => r(false)); w.on('error', () => r(true)); }));
await fetch(url + 'api/lock', { method: 'POST' });
ok('locking hides the devices again', (await (await fetch(url + 'api/state')).json()).mode === 'gate' && (await fetch(url + 'api/creds?id=' + id)).status === 403);
await br.close(); ok('ends by itself after the window closes', await Promise.race([gone.then(() => true), new Promise((r) => setTimeout(r, 15000, false))]));
app.kill(); fake.close();
for (const f of ['gate.json', 'devices.json']) fs.rmSync(f, { force: true });
process.exit(bad);
