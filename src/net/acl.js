// Access-list evaluation and text rendering.
import { ip2n, wcMatch } from '../core/util.js';
import { PORTS, UPORTS } from '../ios/grammar.js';
const PROTO_NUM = { icmp: 1, tcp: 6, udp: 17, ospf: 89, ip: 0 };
const ICMP_NAMES = { 'echo': 8, 'echo-reply': 0, 'unreachable': 3, 'time-exceeded': 11, 'host-unreachable': 3 };
// whether an address matches an ACL address and wildcard
function addrMatch(a, ipStr) {
  if (!a || a.any) return true;
  const ipn = typeof ipStr === 'number' ? ipStr : ip2n(ipStr);
  return wcMatch(ipn, ip2n(a.ip), ip2n(a.wc || '0.0.0.0'));
}
// whether a port number matches an ACL port test (eq, gt, lt, neq, range)
function portMatch(p, v) {
  if (!p) return true;
  if (v == null) return false;
  switch (p.op) {
    case 'eq': return v === p.a;
    case 'neq': return v !== p.a;
    case 'gt': return v > p.a;
    case 'lt': return v < p.a;
    case 'range': return v >= p.a && v <= p.b;
  }
  return false;
}
// whether one ACL entry matches a packet
function entryMatch(e, pkt, type) {
  if (e.remark) return false;
  if (type === 'standard') return addrMatch(e.src, pkt.src);
  const pp = pkt.proto;
  if (e.proto !== 'ip') { const want = typeof e.proto === 'number' ? e.proto : PROTO_NUM[e.proto]; if (want !== PROTO_NUM[pp]) return false; }
  if (!addrMatch(e.src, pkt.src) || !addrMatch(e.dst, pkt.dst)) return false;
  if (e.sp && !portMatch(e.sp, pkt.sport)) return false;
  if (e.dp && !portMatch(e.dp, pkt.dport)) return false;
  if (e.icmp && pp === 'icmp' && ICMP_NAMES[e.icmp] !== ICMP_NAMES[pkt.icmp]) return false;
  if (e.icmp && pp !== 'icmp') return false;
  if (e.est && !(pp === 'tcp' && pkt.ack)) return false;
  return true;
}
// Returns {permit, entry}. A missing or empty ACL permits everything.
export function aclCheck(dev, name, pkt, count = true) {
  if (name == null) return { permit: true };
  const acl = dev.cfg.acls[String(name)];
  if (!acl || !acl.entries.some((e) => !e.remark)) return { permit: true, missing: true };
  for (const e of acl.entries) {
    if (entryMatch(e, pkt, acl.type)) {
      if (count) { const h = (dev.rt.aclHits = dev.rt.aclHits || {}); const k = String(name) + '|' + e.seq; h[k] = (h[k] || 0) + 1; }
      return { permit: e.act === 'permit', entry: e };
    }
  }
  return { permit: false, implicit: true };
}
// ---------- rendering ----------
const portName = (n, proto) => {
  const tbl = proto === 'udp' ? UPORTS : PORTS;
  for (const k of Object.keys(tbl)) if (tbl[k] === n) return k;
  return String(n);
};
// an ACL address as show access-lists prints it: any, host A.B.C.D, or address and wildcard
function addrText(a, std) {
  if (!a || a.any) return 'any';
  if (!a.wc || a.wc === '0.0.0.0') return std ? a.ip : 'host ' + a.ip;
  return a.ip + (std ? ', wildcard bits ' : ' ') + a.wc;
}
// an ACL port test as IOS prints it, using names such as www where IOS does
function portText(p, proto) {
  if (!p) return '';
  if (p.op === 'range') return ` range ${portName(p.a, proto)} ${portName(p.b, proto)}`;
  return ` ${p.op} ${portName(p.a, proto)}`;
}
// form: 'show' (show access-lists), 'run' (running-config numbered), 'named' (inside ip access-list)
export function entryText(e, type, form) {
  if (e.remark) return 'remark ' + e.remark;
  let s = e.act + ' ';
  if (type === 'standard') {
    if (form === 'show') s += addrText(e.src, true);
    else s += e.src.any ? 'any' : !e.src.wc || e.src.wc === '0.0.0.0' ? 'host ' + e.src.ip : e.src.ip + ' ' + e.src.wc;
  } else {
    s += (typeof e.proto === 'number' ? e.proto : e.proto) + ' ' + addrText(e.src) + portText(e.sp, e.proto) + ' ' + addrText(e.dst) + portText(e.dp, e.proto);
    if (e.icmp) s += ' ' + e.icmp;
    if (e.est) s += ' established';
  }
  if (e.log) s += ' log';
  return s;
}
export const isStdNum = (n) => (n >= 1 && n <= 99) || (n >= 1300 && n <= 1999);
export const isExtNum = (n) => (n >= 100 && n <= 199) || (n >= 2000 && n <= 2699);
