// Helpers shared by configuration command handlers.
import { fakeMd5Crypt, type7, hash32, ip2n, n2ip, wcMatch, fmtList } from '../core/util.js';
import { MODELS, resolveIfType } from './ifnames.js';
import { PORTS, UPORTS } from './grammar.js';
// a secret as IOS stores it: hashed (the plain text is kept only so the simulator can check logins)
export function secretObj(pw) { return { pw, hash: fakeMd5Crypt(pw) }; }
// a password as IOS stores it: plain text, or type 7 when service password-encryption is on
export function pwObj(cfg, pw) { const o = { pw }; if (cfg.pwEnc) o.enc7 = type7(pw, hash32(pw) % 16); return o; }
// service password-encryption: turns every plain-text password into type 7
export function encryptAll(cfg) {
  const enc = (o) => { if (o && o.pw != null && !o.enc7) o.enc7 = type7(o.pw, hash32(o.pw) % 16); };
  enc(cfg.enablePassword);
  enc(cfg.lines.con.pw);
  for (const l of cfg.lines.vty) enc(l.pw);
  for (const u of Object.values(cfg.users)) enc(u.password);
}
// VLAN database changes
export function vtpBlocked(c) {
  if (c.dev.vdb.vtp.mode === 'client') { c.out('VTP VLAN configuration not allowed when device is in CLIENT mode.'); return true; }
  return false;
}
// a VLAN change on a VTP server raises the configuration revision
export function vlanTouch(dev) {
  const v = dev.vdb.vtp;
  if (v.mode === 'server') {
    v.rev++;
    const e = dev.net.st && dev.net.st.l3[dev.id] && dev.net.st.l3[dev.id].find((x) => x.up);
    v.updater = e ? e.ip : '0.0.0.0';
    v.updated = Date.now();
  }
}
// the priority `spanning-tree vlan X root primary` sets (24576, or 4096 below the current root's) and the one
// `root secondary` sets (28672)
export function stpRootMacro(dev, S, v, which) {
  if (which === 'secondary') return 28672;
  const inst = S && S.stp && S.stp[dev.id] && S.stp[dev.id][v];
  const cur = dev.cfg.stp.prio[v] == null ? 32768 : dev.cfg.stp.prio[v];
  if (!inst || inst.isRoot) return Math.min(24576, cur);
  const rootBase = inst.root.prio - v;
  if (rootBase > 24576) return 24576;
  return Math.max(0, rootBase - 4096);
}
// ACL entry from parsed args
const portVal = (v, proto) => { if (typeof v === 'number') return v; const t = proto === 'udp' ? UPORTS : PORTS; return t[v] ?? PORTS[v] ?? UPORTS[v]; };
// the source or destination of an ACL entry from what the parser captured: any, host, or address and wildcard
function addr(a, pre) {
  if (a[pre + 'any']) return { any: true };
  if (a[pre + 'host']) return { ip: a[pre === 's' ? 'sh' : 'dh'], wc: '0.0.0.0' };
  const ip = a[pre === 's' ? 'sip' : 'dip'];
  const wc = a[pre === 's' ? 'swc' : 'dwc'] || '0.0.0.0';
  if (!ip) return { any: true };
  const nip = n2ip((ip2n(ip) & ~ip2n(wc)) >>> 0);
  if (wc === '255.255.255.255') return { any: true };
  return { ip: nip, wc };
}
// the port match of an ACL entry: eq, gt, lt, neq or range
function portSpec(a, side, proto) {
  const ops = ['eq', 'gt', 'lt', 'neq', 'range'];
  for (const op of ops) if (a[side + op]) {
    const x = portVal(a[side + 'a'], proto);
    if (op === 'range') return { op, a: x, b: portVal(a[side + 'b'], proto) };
    return { op, a: x };
  }
  return null;
}
// one ACL entry (permit or deny) built from a parsed command
export function aclEntry(a, type) {
  const e = { act: a.act, log: !!a.log };
  e.src = addr(a, 's');
  if (type === 'standard') return e;
  e.proto = a.ptcp ? 'tcp' : a.pudp ? 'udp' : a.proto != null ? (typeof a.proto === 'number' ? a.proto : a.proto) : 'ip';
  if (a.pnum != null) e.proto = a.pnum;
  e.dst = addr(a, 'd');
  if (e.proto === 'tcp' || e.proto === 'udp') { e.sp = portSpec(a, 's', e.proto); e.dp = portSpec(a, 'd', e.proto); }
  if (a.icmpt) e.icmp = a.icmpt;
  if (a.established) e.est = true;
  return e;
}
// whether an earlier standard ACL entry already matches everything a new entry would
export function covers(prev, e) {
  // standard ACL: does prev (same action or not) already match everything e matches?
  if (prev.remark) return false;
  if (prev.src.any) return true;
  if (e.src.any) return false;
  const pw = ip2n(prev.src.wc || '0.0.0.0'), ew = ip2n(e.src.wc || '0.0.0.0');
  if ((pw & ew) >>> 0 !== ew) return false;
  return wcMatch(ip2n(e.src.ip), ip2n(prev.src.ip), pw);
}
// adds an entry to an ACL; without a sequence number it gets the next multiple of 10 after the last entry
export function addAclEntry(acl, e, seq) {
  if (seq == null) { const last = acl.entries.length ? Math.max(...acl.entries.map((x) => x.seq)) : 0; seq = Math.floor(last / 10) * 10 + 10; }
  e.seq = seq;
  acl.entries.push(e);
  acl.entries.sort((x, y) => x.seq - y.seq);
  return e;
}
// whether two ACL entries are the same apart from their sequence numbers
export function sameEntry(x, y) { const strip = (o) => JSON.stringify({ ...o, seq: 0 }); return strip(x) === strip(y); }
// interface range "f0/1 - 5, g0/1-2"
export function parseIfRange(dev, spec) {
  const out = [];
  const types = MODELS[dev.model].types;
  for (const part of spec.split(',')) {
    const m = /^\s*([a-z][a-z-]*)\s*(\d+(?:\/\d+)*)\s*(?:-\s*(\d+))?\s*$/i.exec(part);
    if (!m) return null;
    const t = resolveIfType(m[1], types);
    if (!t) return null;
    const base = m[2];
    const segs = base.split('/');
    const lastStart = +segs[segs.length - 1];
    const end = m[3] ? +m[3] : lastStart;
    if (end < lastStart) return null;
    for (let k = lastStart; k <= end; k++) {
      const num = [...segs.slice(0, -1), k].join('/');
      const name = t + num;
      if (t === 'Vlan') { if (k < 1 || k > 4094) return null; out.push(name); continue; }
      if (!dev.cfg.ifaces[name]) return null;
      out.push(name);
    }
  }
  return out.length ? out : null;
}
export const LEVELS = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'];
export { fmtList };
