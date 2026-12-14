// IOS-style command grammar: a small DSL compiled to an NFA per (device kind, mode).
//
// DSL:  word            keyword  (a[word] = true)
//       word@cap        keyword  (a[cap] = true)
//       @name:TYPE      parameter (a[name] = value)
//       [ ... ]         optional
//       { a | b }=cap   alternatives (a[cap] = matched keyword / value)
// Interface parameters (@x:IFACE / @x:IFNEW) expand to the device's interface-type keywords
// followed by the interface number, so "g0/1", "gi 0/1" and "GigabitEthernet0/1" all work.
import { isIp, normMac, isV6, v6prefix, parseList } from '../core/util.js';
import { IFT, MODELS } from './ifnames.js';
import { HELP, PHELP } from './help.js';
const CMDS = [];
// modes: comma list. dev: letters R (router) S (2960) M (3650) P (pc). opt.no: false | true | 'syntax'
export function def(modes, dev, s, h, opt = {}) {
  const ms = modes.split(',');
  const cfgMode = !ms.some((m) => m === 'user' || m === 'priv');
  CMDS.push({ modes: ms, dev, s, h, no: opt.no === undefined ? cfgMode : opt.no, opt });
}
// ---------- DSL parse ----------
function parse(src) {
  const toks = src.match(/\[|\]|\{|\}(?:=[\w-]+)?|\||[^\s[\]{}|]+/g) || [];
  let i = 0;
  function seq() {
    const out = [];
    while (i < toks.length) {
      const t = toks[i];
      if (t === ']' || t === '|' || t[0] === '}') break;
      i++;
      if (t === '[') { const s = seq(); if (toks[i++] !== ']') throw new Error('expected ] in ' + src); out.push({ t: 'opt', s }); } else if (t === '{') {
        const br = [seq()];
        while (toks[i] === '|') { i++; br.push(seq()); }
        const close = toks[i++];
        if (!close || close[0] !== '}') throw new Error('expected } in ' + src);
        let rep = false;
        if (toks[i] === '*') { rep = true; i++; }
        out.push({ t: 'alt', br, cap: close.length > 1 ? close.slice(2) : null, rep });
      } else if (t[0] === '@') { const k = t.indexOf(':'); out.push({ t: 'p', name: t.slice(1, k), type: t.slice(k + 1) }); } else {
        const k = t.indexOf('@');
        const w = k > 0 ? t.slice(0, k) : t;
        out.push({ t: 'kw', w: w.toLowerCase(), d: w, cap: k > 0 ? t.slice(k + 1) : w.toLowerCase() });
      }
    }
    return out;
  }
  const s = seq();
  if (i !== toks.length) throw new Error('bad syntax ' + src);
  return s;
}
// ---------- NFA ----------
// A nondeterministic finite automaton: states with keyword or parameter edges (out), empty edges (eps), and the
// command a state accepts (acc). Every command of a mode goes into one automaton, so a typed line is matched
// against all of them at once.
class Nfa {
  constructor() { this.out = [[]]; this.eps = [[]]; this.acc = [null]; }
  // adds a state and returns its number
  st() { this.out.push([]); this.eps.push([]); this.acc.push(null); return this.out.length - 1; }
}
// adds the states and edges for one parsed syntax, starting at state `from`; returns the state it ends in
function build(n, seq, from, capv, path, ifTypes) {
  let cur = from;
  seq.forEach((el, idx) => {
    const cv = idx === 0 ? capv : null;
    if (el.t === 'kw') {
      const s = n.st();
      const p = [...path, el.w];
      n.out[cur].push({ k: 'kw', w: el.w, d: el.d, cap: el.cap, capv: cv, to: s, path: p.join(' ') });
      path = p;
      cur = s;
    } else if (el.t === 'p' && (el.type === 'IFACE' || el.type === 'IFNEW')) {
      const end = n.st();
      for (const t of ifTypes) {
        if (el.type === 'IFACE' && t === 'Vlan' && el.name === 'nosvi') continue;
        const s1 = n.st();
        n.out[cur].push({ k: 'kw', w: t.toLowerCase(), d: t, cap: el.name + '_t', ift: true, capv: null, to: s1, path: t.toLowerCase(), help: IFT[t].help });
        n.out[s1].push({ k: 'p', type: el.type === 'IFNEW' ? 'IFNEW' : 'IFNUM', name: el.name, ifType: t, capv: cv, to: end });
      }
      cur = end;
    } else if (el.t === 'p') {
      const s = n.st();
      n.out[cur].push({ k: 'p', type: el.type, name: el.name, capv: cv, to: s });
      cur = s;
    } else if (el.t === 'opt') { const end = build(n, el.s, cur, cv, path, ifTypes); n.eps[cur].push(end); cur = end; } else if (el.t === 'alt' && el.rep) {
      const loop = n.st();
      n.eps[cur].push(loop);
      for (const b of el.br) { const e = build(n, b, loop, el.cap || cv, path, ifTypes); n.eps[e].push(loop); }
      cur = loop;
    } else if (el.t === 'alt') {
      const end = n.st();
      for (const b of el.br) { const e = build(n, b, cur, el.cap || cv, path, ifTypes); n.eps[e].push(end); }
      cur = end;
    }
  });
  return cur;
}
const cache = new Map();
// the automaton of every command a device model accepts in a mode (built once, then cached)
export function nfaFor(model, mode) {
  const code = MODELS[model].code;
  const key = model + ':' + mode;
  if (cache.has(key)) return cache.get(key);
  const n = new Nfa();
  const types = MODELS[model].types;
  let noStart = null;
  for (const c of CMDS) {
    if (!c.modes.includes(mode) || !c.dev.includes(code)) continue;
    if (c.opt.model && !c.opt.model.includes(model)) continue;
    const st = n.st();
    n.eps[0].push(st);
    const end = build(n, parse(c.s), st, null, [], types);
    if (!n.acc[end]) n.acc[end] = { cmd: c, neg: false };
    if (c.no) {
      if (noStart === null) { noStart = n.st(); n.out[0].push({ k: 'kw', w: 'no', d: 'no', cap: '_no', capv: null, to: noStart, path: 'no' }); }
      const st2 = n.st();
      n.eps[noStart].push(st2);
      const e2 = build(n, parse(c.no === true ? c.s : c.no), st2, null, [], types);
      if (!n.acc[e2]) n.acc[e2] = { cmd: c, neg: true };
    }
  }
  n.mode = mode;
  n.model = model;
  cache.set(key, n);
  return n;
}
// ---------- parameter types ----------
const ifRanges = { Loopback: [0, 2147483647], Vlan: [1, 4094], 'Port-channel': [1, 48] };
// the ? help for an interface number: its range for the interface type
function ifNumHelp(edge, ctx) {
  const t = edge.ifType;
  if (ifRanges[t]) return [`<${ifRanges[t][0]}-${ifRanges[t][1]}>`, `${t} interface number`];
  const ports = MODELS[ctx.dev.model].ports.filter((p) => p.startsWith(t));
  const first = ports.length ? ports[0].slice(t.length).split('/')[0] : '0';
  return [`<${first}-${first}>`, `${t} interface number`];
}
// whether typed text is a valid interface number of the type (allowNew: also one that does not exist yet)
function testIf(edge, text, ctx, allowNew) {
  const t = edge.ifType;
  if (!/^\d[\d/.]*$/.test(text)) return undefined;
  const name = t + text;
  const dev = ctx.dev;
  if (dev.cfg.ifaces[name]) return name;
  if (!allowNew) return undefined;
  if (ifRanges[t]) {
    if (!/^\d+$/.test(text)) return undefined;
    const v = +text;
    if (v < ifRanges[t][0] || v > ifRanges[t][1]) return undefined;
    if (t === 'Vlan' && dev.kind === 'router') return undefined;
    return name;
  }
  const m = /^(.+)\.(\d+)$/.exec(name);
  if (m && dev.kind === 'router' && dev.cfg.ifaces[m[1]] && +m[2] >= 1 && +m[2] <= 4294967295) return name;
  return undefined;
}
const PORTS = { bgp: 179, chargen: 19, cmd: 514, daytime: 13, discard: 9, domain: 53, echo: 7, exec: 512, finger: 79, ftp: 21, 'ftp-data': 20, gopher: 70, hostname: 101, ident: 113, irc: 194, klogin: 543, kshell: 544, login: 513, lpd: 515, nntp: 119, 'pim-auto-rp': 496, pop2: 109, pop3: 110, smtp: 25, sunrpc: 111, tacacs: 49, talk: 517, telnet: 23, time: 37, uucp: 540, whois: 43, www: 80 };
const UPORTS = { biff: 512, bootpc: 68, bootps: 67, discard: 9, dnsix: 195, domain: 53, echo: 7, isakmp: 500, 'mobile-ip': 434, nameserver: 42, 'netbios-dgm': 138, 'netbios-ns': 137, 'netbios-ss': 139, ntp: 123, 'pim-auto-rp': 496, rip: 520, snmp: 161, snmptrap: 162, sunrpc: 111, syslog: 514, tacacs: 49, talk: 517, tftp: 69, time: 37, who: 513, xdmcp: 177 };
export { PORTS, UPORTS };
export const TYPES = {
  'A.B.C.D': { test: (t) => (isIp(t) ? t : undefined) },
  WORD: { test: (t) => (t.length && !/^(__proto__|constructor|prototype)$/.test(t) ? t : undefined) },
  LINE: { line: true },
  IFRANGE: { line: true },
  'H.H.H': { test: (t) => (/^[0-9a-f]{1,4}\.[0-9a-f]{1,4}\.[0-9a-f]{1,4}$/i.test(t) ? normMac(t.split('.').map((x) => x.padStart(4, '0')).join('.')) : undefined) },
  'X:X:X:X::X': { test: (t) => (isV6(t) ? t : undefined) },
  'X:X:X:X::X/<0-128>': { test: (t) => (v6prefix(t) ? t : undefined) },
  VLANLIST: { disp: 'WORD', test: (t) => parseList(t) || undefined },
  PORT: { disp: '<0-65535>', test: (t) => (/^\d+$/.test(t) && +t <= 65535 ? +t : undefined) },
  'hh:mm:ss': { test: (t) => (/^\d{1,2}:\d{1,2}:\d{1,2}$/.test(t) && t.split(':').every((x, i) => +x < [24, 60, 60][i]) ? t : undefined) },
  IFNUM: { test: (t, e, a, ctx) => testIf(e, t, ctx, false) },
  IFNEW: { test: (t, e, a, ctx) => testIf(e, t, ctx, true) },
};
// a <1-4094> style number range as a parameter type
function rangeType(type) {
  const m = /^<(\d+)-(\d+)>$/.exec(type);
  if (!m) return null;
  const lo = +m[1], hi = +m[2];
  return { test: (t) => (/^\d+$/.test(t) && +t >= lo && +t <= hi ? +t : undefined) };
}
// the parameter type named in a syntax: A.B.C.D, WORD, LINE, <1-99>...
function typeOf(type) { return TYPES[type] || rangeType(type) || TYPES.WORD; }
// ---------- walking ----------
function closure(threads, n) {
  const out = [];
  const seen = new Set();
  const stack = threads.slice().reverse();
  while (stack.length) {
    const th = stack.pop();
    if (seen.has(th.s)) continue;
    seen.add(th.s);
    out.push(th);
    const e = n.eps[th.s];
    for (let i = e.length - 1; i >= 0; i--) stack.push({ s: e[i], a: th.a });
  }
  return out;
}
// splits a typed line into words, remembering where each word starts (for the ^ marker)
const tokenize = (line) => { const out = []; const re = /\S+/g; let m; while ((m = re.exec(line))) out.push({ t: m[0], pos: m.index }); return out; };
export { tokenize };
// records what a word matched (a keyword or a parameter value) in a copy of the captures
function setCap(a, e, val) {
  const b = Object.assign({}, a);
  if (e.k === 'kw') { b[e.cap] = e.ift ? e.d : true; if (e.capv) b[e.capv] = e.w; } else { b[e.name] = val; if (e.capv) b[e.capv] = val; }
  return b;
}
// Advance threads by one token. Returns {threads, done, err, names}
function step(n, threads, toks, i, ctx, line) {
  const tok = toks[i];
  const low = tok.t.toLowerCase();
  const kw = [], ps = [];
  for (const th of threads) for (const e of n.out[th.s]) (e.k === 'kw' ? kw : ps).push([th, e]);
  let cands = kw.filter(([, e]) => e.w.startsWith(low));
  if (cands.length) {
    const exact = cands.filter(([, e]) => e.w === low);
    if (exact.length) cands = exact;
    else { const names = [...new Set(cands.map(([, e]) => e.w))]; if (names.length > 1) return { err: 'ambiguous', names }; }
    return { threads: closure(cands.map(([th, e]) => ({ s: e.to, a: setCap(th.a, e) })), n), done: [] };
  }
  // "g0/1" style: split alpha prefix from the number when an interface-type keyword fits
  const ift = kw.filter(([, e]) => e.ift);
  if (ift.length) {
    const m = /^([a-z][a-z-]*?)(\d[\d/.:]*)$/i.exec(tok.t);
    if (m) {
      const al = m[1].toLowerCase();
      let hit = ift.filter(([, e]) => e.w.startsWith(al));
      const ex = hit.filter(([, e]) => e.w === al);
      if (ex.length) hit = ex;
      if (new Set(hit.map(([, e]) => e.w)).size === 1) {
        toks.splice(i, 1, { t: m[1], pos: tok.pos }, { t: m[2], pos: tok.pos + m[1].length });
        return step(n, threads, toks, i, ctx, line);
      }
    }
  }
  const next = [], done = [];
  for (const [th, e] of ps) {
    const ty = typeOf(e.type);
    if (ty.line) { const raw = line.slice(tok.pos).replace(/\s+$/, ''); done.push(...closure([{ s: e.to, a: setCap(th.a, e, raw) }], n)); continue; }
    const v = ty.test(tok.t, e, th.a, ctx);
    if (v !== undefined) next.push({ s: e.to, a: setCap(th.a, e, v) });
  }
  return { threads: closure(next, n), done };
}
// Runs a typed line through the automaton. Returns the matching command and what it captured, or where and why
// the line failed (unknown word, ambiguous abbreviation, incomplete command).
export function walk(n, line, ctx) {
  const toks = tokenize(line);
  let threads = closure([{ s: 0, a: {} }], n);
  let done = [];
  for (let i = 0; i < toks.length; i++) {
    const r = step(n, threads, toks, i, ctx, line);
    if (r.err === 'ambiguous') return { err: 'ambiguous', pos: toks[i].pos, toks };
    done = done.concat(r.done);
    threads = r.threads;
    if (!threads.length) { if (done.length) break; return { err: 'invalid', pos: toks[i].pos, at: i, toks }; }
  }
  const pick = (ths) => ths.find((th) => n.acc[th.s]);
  const hit = pick(threads) || pick(done);
  if (!hit) return { err: toks.length ? 'incomplete' : 'empty', toks };
  const acc = n.acc[hit.s];
  return { ok: true, cmd: acc.cmd, neg: acc.neg, a: hit.a, toks };
}
// Threads after all complete tokens (for help / completion)
function threadsBefore(n, toks, upto, ctx, line) {
  let threads = closure([{ s: 0, a: {} }], n);
  for (let i = 0; i < upto && i < toks.length; i++) {
    const before = toks.length;
    const r = step(n, threads, toks, i, ctx, line);
    if (toks.length !== before) upto += toks.length - before;
    if (r.err) return { err: r.err, pos: toks[i].pos };
    if (r.done.length && !r.threads.length) return { line: true, threads: r.done };
    threads = r.threads;
    if (!threads.length) return { err: 'invalid', pos: toks[i].pos };
  }
  return { threads };
}
// the ? help text for a keyword
function kwHelp(mode, e) { if (e.help) return e.help; return HELP[mode + '|' + e.path] ?? HELP[e.path] ?? HELP[e.w] ?? ''; }
// the ? help for a parameter: its format and meaning
function paramHelp(e, ctx) {
  if (e.type === 'IFNUM' || e.type === 'IFNEW') return ifNumHelp(e, ctx);
  const ty = TYPES[e.type];
  const disp = ty && ty.disp ? ty.disp : e.type === 'IFRANGE' ? 'LINE' : e.type;
  return [disp, PHELP[e.name] || PHELP[e.type] || ''];
}
// "?" help. Returns {lines} or {err, pos}
export function help(n, line, ctx, extra) {
  const toks = tokenize(line);
  const partial = line.length && !/\s$/.test(line);
  const upto = partial ? toks.length - 1 : toks.length;
  const r = threadsBefore(n, toks, upto, ctx, line);
  if (r.err) return r;
  if (r.line) return { lines: [] };
  const threads = r.threads;
  if (partial) {
    const pre = toks[toks.length - 1].t.toLowerCase();
    const words = new Set();
    for (const th of threads) for (const e of n.out[th.s]) if (e.k === 'kw' && e.w.startsWith(pre)) words.add(e.d);
    if (!words.size) {
      // a number/param being typed: show the param form if it could match
      const ps = [];
      for (const th of threads) for (const e of n.out[th.s]) if (e.k === 'p') ps.push(paramHelp(e, ctx)[0]);
      if (ps.length) return { words: [...new Set(ps)] };
      return { err: 'unrecognized' };
    }
    return { words: [...words].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())) };
  }
  const kws = new Map(), ps = new Map();
  let cr = false;
  for (const th of threads) {
    if (n.acc[th.s]) cr = true;
    for (const e of n.out[th.s]) {
      if (e.k === 'kw') { if (!kws.has(e.d)) kws.set(e.d, kwHelp(n.mode, e)); }
      else { const [d, h] = paramHelp(e, ctx); if (!ps.has(d)) ps.set(d, h); }
    }
  }
  const rows = [...kws.entries()].sort((a, b) => a[0].toLowerCase().localeCompare(b[0].toLowerCase()));
  for (const [d, h] of ps) rows.push([d, h]);
  if (extra) for (const x of extra(cr, toks)) rows.push(x);
  if (cr) rows.push(['<cr>', '<cr>']);
  return { rows };
}
// Tab completion: returns new line or null
export function complete(n, line, ctx) {
  if (!line.length || /\s$/.test(line)) return null;
  const toks = tokenize(line);
  const r = threadsBefore(n, toks, toks.length - 1, ctx, line);
  if (r.err || r.line) return null;
  const last = toks[toks.length - 1];
  const pre = last.t.toLowerCase();
  const words = new Set();
  for (const th of r.threads) for (const e of n.out[th.s]) if (e.k === 'kw' && e.w.startsWith(pre)) words.add(e.d);
  if (words.size === 1) { const w = [...words][0]; return line.slice(0, last.pos) + w + ' '; }
  // interface shorthand "g0/1" -> "GigabitEthernet0/1"
  const m = /^([a-z][a-z-]*?)(\d[\d/.:]*)$/i.exec(last.t);
  if (m) {
    const hits = new Set();
    for (const th of r.threads) for (const e of n.out[th.s]) if (e.ift && e.w.startsWith(m[1].toLowerCase())) hits.add(e.d);
    if (hits.size === 1) return line.slice(0, last.pos) + [...hits][0] + m[2] + ' ';
  }
  return null;
}
// help rows as IOS prints them: the word, padded, then its description
export function fmtRows(rows) {
  const w = Math.max(...rows.map((r) => r[0].length));
  return rows.map(([d, h]) => ('  ' + d.padEnd(w) + '  ' + (h || '')).replace(/\s+$/, ''));
}
// keywords printed in columns, as IOS does for an abbreviation such as `sh?`
export function fmtWords(words) {
  // IOS prints matching keywords in columns
  const w = Math.max(...words.map((x) => x.length)) + 2;
  const per = Math.max(1, Math.floor(78 / w));
  const lines = [];
  for (let i = 0; i < words.length; i += per) lines.push(words.slice(i, i + per).map((x) => x.padEnd(w)).join('').replace(/\s+$/, ''));
  return lines;
}
