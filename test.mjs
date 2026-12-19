// A stand-in for the Mac: shows coloured quarters and writes down keys and mouse. Runs headless, opens no window. `node test.mjs mac` asks the real Mac for its sign-in only.
import net from 'node:net'; import { spawn } from 'node:child_process'; import { createRequire } from 'node:module';
const real = process.argv[2] === 'mac', W = 320, H = 200, got = { keys: [], mouse: [] };
const fake = net.createServer((s) => { let st = 0, b = Buffer.alloc(0); s.on('error', () => {}); s.write('RFB 003.008\n');
  const need = (n) => b.length >= n && ((x) => (b = b.subarray(n), x))(b.subarray(0, n));
  s.on('data', (d) => { b = Buffer.concat([b, d]); for (let x; ;) {
    if (st === 0) { if (!need(12)) return; s.write(Buffer.from([1, 1])); st = 1; }
    else if (st === 1) { if (!need(1)) return; s.write(Buffer.alloc(4)); st = 2; }
    else if (st === 2) { if (!need(1)) return; const h = Buffer.alloc(24 + 4); h.writeUInt16BE(W, 0); h.writeUInt16BE(H, 2); Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16, 0, 0, 0]).copy(h, 4); h.writeUInt32BE(4, 20); h.write('fake', 24); s.write(h); st = 3; }
    else { if (!b.length) return; const t = b[0], n = t === 0 ? 20 : t === 2 ? (b.length < 4 ? 1e9 : 4 + 4 * b.readUInt16BE(2)) : t === 3 ? 10 : t === 4 ? 8 : t === 5 ? 6 : t === 6 ? (b.length < 8 ? 1e9 : 8 + Math.abs(b.readInt32BE(4))) : 1; if (!(x = need(n))) return;
      if (t === 4 && x[1]) got.keys.push(x.readUInt32BE(4)); if (t === 5) got.mouse.push([x[1], x.readUInt16BE(2), x.readUInt16BE(4)]);
      if (t === 3 && !x[1]) { const r = Buffer.alloc(16 + W * H * 4); r[3] = 1; r.writeUInt16BE(W, 8); r.writeUInt16BE(H, 10); for (let i = 0; i < W * H; i++) { const c = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]][(i % W >= W / 2 ? 1 : 0) + (i >= W * H / 2 ? 2 : 0)]; r[16 + i * 4] = c[0]; r[17 + i * 4] = c[1]; r[18 + i * 4] = c[2]; } s.write(r); } } } }); });
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const app = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, NO_WINDOW: '1', ...(real ? {} : { TARGET: '127.0.0.1:' + fake.address().port }) } });
const url = await new Promise((r) => app.stdout.once('data', (d) => r(String(d).trim()))), gone = new Promise((r) => app.on('exit', r)); let bad = 0;
const ok = (n, v, i = '') => { console.log((v ? 'ok    ' : 'FAIL  ') + n + ' ' + i); if (!v) bad = 1; };
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright"), br = await pw.chromium.launch({ headless: true }), pg = await br.newPage({ viewport: { width: 960, height: 600 } }); pg.on('pageerror', (e) => ok('page error', false, e.message));
await pg.goto(url);
if (real) { await pg.waitForFunction(() => !/Connecting/.test(document.getElementById('msg').textContent), null, { timeout: 40000 }); const m = await pg.textContent('#msg'); ok('the Mac asks to sign in', /Sign in with/.test(m), JSON.stringify(m)); }
else { await pg.waitForFunction(() => document.getElementById('box').hidden, null, { timeout: 15000 }); await pg.waitForTimeout(700);
  const c = await pg.evaluate(() => { const k = document.querySelector('#screen canvas'), g = k.getContext('2d'), p = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3).join(); return [k.width + 'x' + k.height, p(10, 10), p(310, 10), p(10, 190), p(310, 190)]; });
  ok('picture', c.join(' ') === '320x200 255,0,0 0,255,0 0,0,255 255,255,255', c.join(' '));
  const cur = await pg.evaluate(() => document.querySelector('#screen canvas').style.cursor); ok('a pointer shows when the Mac sends no cursor', /^url\(/.test(cur), cur.slice(0, 40));
  await pg.mouse.click(480, 300); await pg.keyboard.type('aB1'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(400);
  ok('mouse', got.mouse.some((m) => m[0] === 1 && Math.abs(m[1] - 160) < 2 && Math.abs(m[2] - 100) < 2), JSON.stringify(got.mouse.at(-1)));
  ok('keys', [97, 66, 49, 65293].every((k) => got.keys.includes(k)), got.keys.join());
  ok('other addresses are refused', (await fetch(new URL('/', url))).status === 404 && (await fetch(url + 'lib/../../../../server.mjs')).status === 404 && (await fetch(url + 'lib/..%2f..%2f..%2fserver.mjs')).status === 404);
  const { WebSocket: WS } = await import('ws'); ok('other websites are refused', await new Promise((r) => { const w = new WS(url.replace('http', 'ws') + 'screen', { origin: 'https://example.com' }); w.on('open', () => r(false)); w.on('error', () => r(true)); })); }
if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT });
await br.close(); ok('ends by itself after the window closes', await Promise.race([gone.then(() => true), new Promise((r) => setTimeout(r, 15000, false))])); app.kill(); fake.close(); process.exit(bad);
