// Unit checks for the monthly code and the encrypted device list. `node test-gate.mjs`
import assert from 'node:assert'; import fs from 'node:fs'; import crypto from 'node:crypto';
import { base32, base32decode, totp, totp30, verify, monthIndex, loadDevices, saveDevices, PERIOD } from './gate.mjs';
let bad = 0; const ok = (n, v, i = '') => { console.log((v ? 'ok    ' : 'FAIL  ') + n, i); if (!v) bad = 1; };
const sec = crypto.randomBytes(20);
ok('base32 round-trip', base32decode(base32(sec)).equals(sec) && base32decode(base32(crypto.randomBytes(37))).length === 37);
const m = monthIndex();
ok('code is stable within the month and changes across months', totp(sec, m) === totp(sec, m) && totp(sec, m) !== totp(sec, m + 1) && /^\d{6}$/.test(totp(sec, m)));
ok('this month and its neighbours are accepted, others are not', verify(sec, totp(sec, m)) && verify(sec, totp(sec, m - 1)) && !verify(sec, totp(sec, m + 7)) && !verify(sec, '000000') && !verify(sec, 'garbage'));
ok('the phone\'s 30-second code is accepted, a stale one is not', verify(sec, totp30(sec)) && verify(sec, totp30(sec, Date.now() - 25000)) && !verify(sec, totp30(sec, Date.now() - 200000)));
const f = 'test-devices.json'; fs.rmSync(f, { force: true });
ok('no file yet means an empty list', loadDevices(f, sec).devices.length === 0);
const devs = [{ id: 'a1', name: 'Mac mini', host: 'macmini', user: 'eze', port: 5900, vuser: 'Ezequiel', pass: 's3cret!' }];
saveDevices(f, sec, m, devs);
ok('round-trip through the file', JSON.stringify(loadDevices(f, sec).devices) === JSON.stringify(devs));
const saved = JSON.parse(fs.readFileSync(f, 'utf8'));
ok('the file holds no readable password', !fs.readFileSync(f, 'utf8').includes('s3cret!') && saved.data.length > 64);
saveDevices(f, sec, m - 2, devs); // a file from two months ago still opens (its own month's key)
ok('an older file still opens with its own month', JSON.stringify(loadDevices(f, sec).devices) === JSON.stringify(devs));
const other = crypto.randomBytes(20);
ok('a different secret cannot open the file', loadDevices(f, other).devices === null);
saved.tag = 'ff'.repeat(16); fs.writeFileSync(f, JSON.stringify(saved));
ok('a tampered file is refused', loadDevices(f, sec).devices === null);
fs.rmSync(f); process.exit(bad);
