// Shared helpers: IPv4/IPv6 math, MACs, hashing, formatting, VLAN lists.
export const ip2n = (s) => {
  if (typeof s !== 'string') return null;
  const p = s.split('.');
  if (p.length !== 4) return null;
  let n = 0;
  for (const x of p) { if (!/^\d{1,3}$/.test(x)) return null; const v = +x; if (v > 255) return null; n = n * 256 + v; }
  return n;
};
export const n2ip = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
export const isIp = (s) => ip2n(s) !== null;
export const lenToMaskN = (l) => (l <= 0 ? 0 : (0xffffffff << (32 - l)) >>> 0);
export const lenToMask = (l) => n2ip(lenToMaskN(l));
const pop = (n) => { let c = 0; while (n) { c += n & 1; n >>>= 1; } return c; };
export const maskLen = (m) => {
  const n = typeof m === 'number' ? m : ip2n(m);
  if (n === null) return null;
  const inv = (~n) >>> 0;
  if (((inv & (inv + 1)) >>> 0) !== 0 && inv !== 0xffffffff) return null;
  return 32 - pop(inv);
};
export const isMask = (m) => maskLen(m) !== null;
export const netN = (ipn, len) => (ipn & lenToMaskN(len)) >>> 0;
export const bcastN = (ipn, len) => (netN(ipn, len) | (~lenToMaskN(len) >>> 0)) >>> 0;
export const netStr = (ip, mask) => n2ip(netN(ip2n(ip), maskLen(mask)));
export const wcMatch = (ipn, addrn, wcn) => (((ipn ^ addrn) & (~wcn >>> 0)) >>> 0) === 0;
export const classfulLen = (ipn) => { const a = ipn >>> 24; return a < 128 ? 8 : a < 192 ? 16 : a < 224 ? 24 : 32; };
// ---------- MAC ----------
export const normMac = (s) => {
  if (!s) return null;
  const h = s.toLowerCase().replace(/[^0-9a-f]/g, '');
  if (h.length !== 12) return null;
  if (!/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$|^[0-9a-f]{2}([:-][0-9a-f]{2}){5}$|^[0-9a-f]{12}$/i.test(s)) return null;
  return h.slice(0, 4) + '.' + h.slice(4, 8) + '.' + h.slice(8);
};
export const mac2n = (m) => parseInt(m.replace(/\./g, ''), 16);
export const n2mac = (n) => { const h = n.toString(16).padStart(12, '0'); return h.slice(0, 4) + '.' + h.slice(4, 8) + '.' + h.slice(8, 12); };
export const macColon = (m) => m.replace(/\./g, '').match(/../g).join('-').toUpperCase();
// ---------- IPv6 ----------
export function v6parse(s) {
  if (typeof s !== 'string' || !s.length) return null;
  s = s.toLowerCase();
  if (!/^[0-9a-f:.]+$/.test(s)) return null;
  const dbl = s.split('::');
  if (dbl.length > 2) return null;
  const part = (x) => (x === '' ? [] : x.split(':'));
  const head = part(dbl[0]), tail = dbl.length === 2 ? part(dbl[1]) : [];
  const all = [...head, ...tail];
  for (const g of all) if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
  if (dbl.length === 1 && head.length !== 8) return null;
  if (dbl.length === 2 && all.length > 7) return null;
  const fill = 8 - all.length;
  const groups = [...head.map((g) => parseInt(g, 16)), ...Array(dbl.length === 2 ? fill : 0).fill(0), ...tail.map((g) => parseInt(g, 16))];
  return groups.length === 8 ? groups : null;
}
export function v6str(g, upper = true) {
  // RFC 5952 compression; IOS prints upper case
  let bs = -1, bl = 0;
  for (let i = 0; i < 8; ) {
    if (g[i] === 0) { let j = i; while (j < 8 && g[j] === 0) j++; if (j - i > bl && j - i >= 2) { bs = i; bl = j - i; } i = j; } else i++;
  }
  const h = g.map((x) => x.toString(16));
  let s;
  if (bs < 0) s = h.join(':');
  else s = h.slice(0, bs).join(':') + '::' + h.slice(bs + bl).join(':');
  return upper ? s.toUpperCase() : s;
}
export const v6full = (g) => g.map((x) => x.toString(16).padStart(4, '0')).join(':');
export const isV6 = (s) => v6parse(s) !== null;
export function v6prefix(s) {
  const m = /^(.+)\/(\d{1,3})$/.exec(s || '');
  if (!m) return null;
  const g = v6parse(m[1]);
  const len = +m[2];
  if (!g || len > 128) return null;
  return { g, len };
}
export function v6net(g, len) {
  const out = g.slice();
  for (let i = 0; i < 8; i++) { const bits = Math.max(0, Math.min(16, len - i * 16)); out[i] = bits === 0 ? 0 : out[i] & ((0xffff << (16 - bits)) & 0xffff); }
  return out;
}
export const v6eq = (a, b) => a.every((x, i) => x === b[i]);
export function eui64(mac) {
  const h = mac.replace(/\./g, '');
  const b = h.match(/../g).map((x) => parseInt(x, 16));
  b[0] ^= 0x02;
  const id = [b[0], b[1], b[2], 0xff, 0xfe, b[3], b[4], b[5]];
  return [(id[0] << 8) | id[1], (id[2] << 8) | id[3], (id[4] << 8) | id[5], (id[6] << 8) | id[7]];
}
export const linkLocal = (mac) => [0xfe80, 0, 0, 0, ...eui64(mac)];
// ---------- hashing / PRNG ----------
// Math.imul multiplies as 32-bit integers (like C), and `>>> 0` turns a result into an unsigned 32-bit number.
// a 32-bit hash of a string (cyrb53): the same text always gives the same number, for stable password hashes,
// seeds and show-command details
export function hash32(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  return h1 >>> 0;
}
// a seeded random number generator (mulberry32): the same seed gives the same numbers every time
export function rng(seed) {
  let a = typeof seed === 'string' ? hash32(seed) : seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const CRYPT = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export function fakeMd5Crypt(pw) {
  const r = rng(hash32('salt' + pw));
  const pick = (n, rr) => Array.from({ length: n }, () => CRYPT[Math.floor(rr() * 64)]).join('');
  const salt = pick(4, r);
  const r2 = rng(hash32(salt + '$' + pw));
  return '$1$' + salt + '$' + pick(22, r2);
}
const XLAT = 'dsfd;kfoA,.iyewrkldJKDHSUBsgvca69834ncxv9873254k;fg87';
export function type7(pw, seed) {
  if (seed === undefined) seed = hash32(pw) % 16;
  let out = String(seed).padStart(2, '0');
  for (let i = 0; i < pw.length; i++) out += (pw.charCodeAt(i) ^ XLAT.charCodeAt((seed + i) % 53)).toString(16).toUpperCase().padStart(2, '0');
  return out;
}
// ---------- data helpers ----------
export const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
export function stable(o) {
  if (o === null || typeof o !== 'object') return JSON.stringify(o);
  if (Array.isArray(o)) return '[' + o.map(stable).join(',') + ']';
  return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}';
}
export const uniq = (a) => [...new Set(a)];
const byNum = (a, b) => a - b;
// VLAN list "1-5,10" <-> [1,2,3,4,5,10]
export function parseList(s, lo = 1, hi = 4094) {
  if (typeof s !== 'string' || !/^[\d,-]+$/.test(s)) return null;
  const out = new Set();
  for (const part of s.split(',')) {
    if (!part) return null;
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) return null;
    const a = +m[1], b = m[2] ? +m[2] : a;
    if (a < lo || b > hi || b < a) return null;
    for (let v = a; v <= b; v++) out.add(v);
  }
  return [...out].sort(byNum);
}
export function fmtList(arr, sep = ',') {
  const a = [...new Set(arr)].sort(byNum);
  const out = [];
  for (let i = 0; i < a.length; ) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j > i ? `${a[i]}-${a[j]}` : `${a[i]}`);
    i = j + 1;
  }
  return out.join(sep);
}
// IOS wraps long vlan lists in show interfaces trunk at ~ 55 chars
export function wrapList(s, w = 56) {
  if (s.length <= w) return [s];
  const parts = s.split(',');
  const lines = [];
  let cur = '';
  for (const p of parts) { const add = (cur ? ',' : '') + p; if ((cur + add).length > w) { lines.push(cur + ','); cur = p; } else cur += add; }
  if (cur) lines.push(cur);
  return lines;
}
export const pad = (s, n) => { s = String(s ?? ''); return s.length >= n ? s : s + ' '.repeat(n - s.length); };
export const lpad = (s, n) => { s = String(s ?? ''); return s.length >= n ? s : ' '.repeat(n - s.length) + s; };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function fmtUptime(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  const parts = [];
  if (d) parts.push(`${d} day${d > 1 ? 's' : ''}`);
  if (h) parts.push(`${h} hour${h > 1 ? 's' : ''}`);
  parts.push(`${m} minute${m === 1 ? '' : 's'}`);
  return parts.join(', ');
}
export const hms = (sec) => { sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return [h, m, s].map((x) => String(x).padStart(2, '0')).join(':'); };
// the pattern of `show … | include PATTERN`: a regular expression, or plain text when it is not a valid one.
// Long patterns and nested quantifiers such as (a+)+ (which can take forever to fail) are matched as plain text.
export function regexOrLiteral(p) {
  const literal = () => new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (p.length > 80 || /\([^)]*[+*}][^)]*\)\s*[+*{]/.test(p)) return literal();
  try { return new RegExp(p); } catch { return literal(); }
}
