// The monthly code and the encrypted device list.
// The code is a TOTP (like a bank token) whose "month" is 30 days instead of 30 seconds:
// every authenticator app can show it, and it renews by itself at each month boundary.
// The device list (with the remembered screen-sharing passwords) is encrypted with a key
// derived from the current code, so the file on disk is useless without this month's code.
import crypto from 'node:crypto'; import fs from 'node:fs';

export const PERIOD = 2592000; // 30 days, in seconds
export const STEP = 30; // what a normal authenticator app counts in
export const monthIndex = (t = Date.now()) => Math.floor(t / 1000 / PERIOD);

const digits = (secret, counter) => {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secret).update(buf).digest();
  const o = h[19] & 15;
  return String(((h[o] & 127) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1e6).padStart(6, '0');
};

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function base32decode(s) {
  let bits = 0, val = 0; const out = [];
  for (const c of s.toUpperCase().replace(/=+$/, '')) { const i = B32.indexOf(c); if (i < 0) continue; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}

export function totp(secret, m = monthIndex()) { return digits(secret, m); }
// what a normal authenticator app shows: a code that renews every 30 seconds
export function totp30(secret, t = Date.now()) { return digits(secret, Math.floor(t / 1000 / STEP)); }

const eq = (a, b) => crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// accepts what the phone shows: the 30-second code (the previous and next one too, for clock drift),
// or this month's code with its neighbours, for an app that did honour the 30-day period in the QR
export function verify(secret, code, t = Date.now()) {
  const c = String(code || '').padStart(6, '0').slice(-6);
  const m = monthIndex(t), s = Math.floor(t / 1000 / STEP);
  return [-1, 0, 1].some((d) => eq(totp30(secret, t + d * STEP * 1000), c)) ||
         [-1, 0, 1].some((d) => eq(totp(secret, m + d), c));
}

const keyFor = (secret, code) => Buffer.from(crypto.hkdfSync('sha256', Buffer.concat([Buffer.from(String(code)), Buffer.from(secret)]), Buffer.from('mac-screen-monthly'), Buffer.from('device passwords'), 32));

export function loadDevices(file, secret) {
  if (!fs.existsSync(file)) return { devices: [], month: null };
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const key = keyFor(secret, totp(secret, j.month));
    const dec = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(j.iv, 'hex'));
    dec.setAuthTag(Buffer.from(j.tag, 'hex'));
    return { devices: JSON.parse(Buffer.concat([dec.update(Buffer.from(j.data, 'hex')), dec.final()])), month: j.month };
  } catch { return { devices: null, month: null }; } // wrong secret, tampered file, or unreadable
}

export function saveDevices(file, secret, m, devices) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', keyFor(secret, totp(secret, m)), iv);
  const data = Buffer.concat([c.update(JSON.stringify(devices)), c.final()]);
  fs.writeFileSync(file, JSON.stringify({ v: 1, month: m, iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex'), data: data.toString('hex') }, null, 1));
}
