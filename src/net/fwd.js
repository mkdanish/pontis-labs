// Packet forwarding: ARP, MAC learning, port security, DAI, ACLs, NAT, ping, traceroute, TCP, DHCP, DNS.
import { ip2n, n2ip, netN, bcastN, maskLen, rng, v6parse, v6str, v6net, v6eq } from '../core/util.js';
import { l2path, lookupRoute, lookupRoute6, slaacFor } from './net.js';
import { aclCheck } from './acl.js';
const R = rng(Date.now() & 0xffff);
export const shortIf = (n) => n.replace('FastEthernet', 'Fa').replace('GigabitEthernet', 'Gi').replace('Port-channel', 'Po');
// a PC's IPv4 settings: its DHCP lease or its static address, or null
export function hostAddr(d) {
  if (d.cfg.dhcp) return d.rt.lease && d.rt.lease.ip ? d.rt.lease : null;
  return d.cfg.ip ? { ip: d.cfg.ip, mask: d.cfg.mask, gw: d.cfg.gw, dns: d.cfg.dns } : null;
}
// the interface (or HSRP virtual IP) through which a device owns an address, or null
function ownsIp(S, d, ipn) {
  for (const e of S.l3[d.id]) if (e.up && ip2n(e.ip) === ipn) return e;
  for (const r of Object.values(S.hsrp[d.id] || {})) if (r.state === 'Active' && r.vipLearned && ip2n(r.vipLearned) === ipn) return { ifn: r.ifn, ip: r.vipLearned, vip: true };
  return null;
}
// the exit interface and next hop a device uses for an IPv4 address, or null when it has no route
export function route(net, S, d, dstn) {
  if (d.isHost) {
    const h = hostAddr(d);
    if (!h || !h.ip || !S.l3[d.id].length || !S.l3[d.id][0].up) return null;
    const len = maskLen(h.mask);
    if (netN(dstn, len) === netN(ip2n(h.ip), len) || dstn === 0xffffffff) return { ifn: 'FastEthernet0', nh: dstn };
    if (!h.gw) return null;
    return { ifn: 'FastEthernet0', nh: ip2n(h.gw), viaGw: true };
  }
  if (!d.routing) {
    for (const e of S.l3[d.id]) if (e.up && netN(dstn, e.len) === netN(ip2n(e.ip), e.len)) return { ifn: e.ifn, nh: dstn };
    if (d.cfg.defaultGw) {
      const gw = ip2n(d.cfg.defaultGw);
      for (const e of S.l3[d.id]) if (e.up && netN(gw, e.len) === netN(ip2n(e.ip), e.len)) return { ifn: e.ifn, nh: gw, viaGw: true };
    }
    return null;
  }
  const r = lookupRoute(d, dstn);
  if (!r) return null;
  const h = r.nhs[dstn % r.nhs.length];
  if (r.code === 'C') return { ifn: h.ifn, nh: dstn, route: r };
  if (r.code === 'L') return { local: true };
  let nh = h.nh ? ip2n(h.nh) : dstn;
  let ifn = h.ifn;
  for (let k = 0; !ifn && k < 8; k++) {
    const r2 = lookupRoute(d, nh);
    if (!r2 || r2 === r) return null;
    const h2 = r2.nhs[0];
    if (r2.code === 'C') { ifn = h2.ifn; break; }
    if (h2.ifn) { ifn = h2.ifn; if (h2.nh) nh = ip2n(h2.nh); break; }
    nh = ip2n(h2.nh);
  }
  if (!ifn) return null;
  return { ifn, nh, route: r };
}
// ---------------------------------------------------------------- L2 checks / learning
function nodeOf(key) { const m = /^N:(.+)#(\d+)$/.exec(key); return m ? { sw: m[1], v: +m[2] } : null; }
// port security on a switch port: learns the source MAC or counts a violation; false when the frame is dropped
function psCheck(net, sw, port, mac, vlan) {
  const i = sw.cfg.ifaces[port];
  if (!i || !i.ps || !i.ps.on) return true;
  const ps = i.ps;
  const rt = (sw.rt.psec[port] = sw.rt.psec[port] || { learned: [], viol: 0, last: null });
  const allowed = [...(ps.macs || []).map((x) => x.mac), ...(ps.sticky || []).map((x) => x.mac), ...rt.learned];
  if (allowed.includes(mac)) return true;
  if (allowed.length < (ps.max || 1)) { if (ps.stickyOn) (ps.sticky = ps.sticky || []).push({ mac, vlan }); else rt.learned.push(mac); return true; }
  rt.last = { mac, vlan };
  const mode = ps.viol || 'shutdown';
  if (mode === 'protect') return false;
  rt.viol++;
  if (mode === 'shutdown') {
    sw.rt.errdis[port] = 'psecure-violation';
    net.emit(sw.id, `%PM-4-ERR_DISABLE: psecure-violation error detected on ${shortIf(port)}, putting ${shortIf(port)} in err-disable state`, { sev: 4 });
    net.dirty = true;
  }
  net.emit(sw.id, `%PORT_SECURITY-2-PSECURE_VIOLATION: Security violation occurred, caused by MAC address ${mac} on port ${port}.`, { sev: 2 });
  return false;
}
// dynamic ARP inspection: whether an ARP ACL filter for the VLAN permits this MAC and IP pair
function arpAclPermits(sw, v, mac, ip) {
  for (const f of sw.cfg.dai.filters || []) {
    if (!f.vlans.includes(v)) continue;
    const e = ((sw.cfg.arpAcls || {})[f.acl] || []).find((x) => x.ip === ip && x.mac === String(mac).toLowerCase());
    if (e) return e.act === 'permit';
  }
  return false;
}
// whether DHCP snooping has a binding for this MAC and IP address (dynamic ARP inspection checks it)
function snoopBinding(sw, mac, ip) { const b = sw.rt.snoopBind[mac]; return b && b.ip === ip; }
// Walk an L2 path checking port security and DAI; learn MACs on success.
function l2walk(net, S, path, fr) {
  const learn = [];
  for (const hop of path) {
    const nd = nodeOf(hop.e.to);
    if (!nd) continue;
    const sw = net.devs[nd.sw];
    const port = hop.e.theirPort;
    if (!port) continue;
    if (!psCheck(net, sw, port, fr.mac, nd.v)) return { ok: false, reason: 'psec' };
    if (fr.arp && sw.cfg.dai.vlans.includes(nd.v) && !sw.cfg.ifaces[port].daiTrust) {
      if (!snoopBinding(sw, fr.mac, fr.ip) && !arpAclPermits(sw, nd.v, fr.mac, fr.ip)) {
        net.emit(sw.id, `%SW_DAI-4-DHCP_SNOOPING_DENY: 1 Invalid ARPs (${fr.reply ? 'Res' : 'Req'}) on ${shortIf(port)}, vlan ${nd.v}.([${fr.mac}/${fr.ip}/${fr.tmac || '0000.0000.0000'}/${fr.tip}/${clock()}])`, { sev: 4 });
        return { ok: false, reason: 'dai' };
      }
    }
    learn.push([sw, nd.v, fr.mac, port]);
  }
  for (const [sw, v, mac, port] of learn) macLearn(sw, v, mac, port);
  return { ok: true };
}
// the current time as IOS prints it in log messages
function clock() { const d = new Date(); return d.toUTCString().slice(17, 25) + ' UTC ' + d.toUTCString().slice(0, 3) + ' ' + d.toUTCString().slice(8, 11) + ' ' + d.getUTCDate() + ' ' + d.getUTCFullYear(); }
// adds or refreshes an entry in a switch's MAC address table
function macLearn(sw, v, mac, port) {
  const k = v + '|' + mac;
  const cur = sw.rt.mac[k];
  if (cur && cur.type === 'STATIC') return;
  sw.rt.mac[k] = { vlan: v, mac, port, type: 'DYNAMIC', t: Date.now() };
}
// Broadcast from an endpoint: every switch in the segment learns the sender's MAC toward it.
function floodLearn(net, S, fromKey, mac) {
  const seen = new Set([fromKey]);
  const q = [fromKey];
  while (q.length) {
    const x = q.shift();
    for (const e of S.l2adj[x] || []) {
      if (seen.has(e.to) || e.to.startsWith('E:')) continue;
      seen.add(e.to);
      const nd = nodeOf(e.to);
      if (nd && e.theirPort) macLearn(net.devs[nd.sw], nd.v, mac, e.theirPort);
      q.push(e.to);
    }
  }
}
// ARP (or proxy ARP) for ip out of interface ifn of device d
function arpResolve(net, S, d, ifn, ip) {
  const myEp = 'E:' + d.id + '|' + ifn;
  const seg = S.segOf[myEp];
  const me = S.l3[d.id].find((e) => e.ifn === ifn && e.up);
  if (!seg || !me) return { ok: false, reason: 'down' };
  let owners = ((S.ipOwners[seg] || {})[ip] || []).filter((o) => !(o.dev === d.id && o.ifn === ifn));
  if (!owners.length) {
    for (const key of S.segs[seg] || []) {
      if (!key.startsWith('E:')) continue;
      const [did, n] = key.slice(2).split('|');
      const r = net.devs[did];
      if (did === d.id || r.isHost || !r.routing) continue;
      const ic = r.cfg.ifaces[n];
      if (!ic || ic.proxyArp === false || !ic.ip) continue;
      const lenr = maskLen(ic.ip.mask);
      if (netN(ip2n(ip), lenr) === netN(ip2n(ic.ip.addr), lenr)) continue;
      const rr = lookupRoute(r, ip2n(ip));
      if (!rr || rr.code === 'L') continue;
      if (rr.nhs.some((h) => h.ifn === n)) continue;
      const e = S.l3[did].find((x) => x.ifn === n && x.up);
      if (e) { owners = [{ dev: did, ifn: n, mac: e.mac, proxy: true }]; break; }
    }
  }
  if (!owners.length) return { ok: false, reason: 'arp' };
  const owner = owners[0];
  const oEp = 'E:' + owner.dev + '|' + owner.ifn;
  const path = l2path(S, myEp, oEp);
  if (!path) return { ok: false, reason: 'arp' };
  const c1 = l2walk(net, S, path, { mac: me.mac, ip: me.ip, arp: true, tip: ip });
  if (!c1.ok) return c1;
  const rpath = l2path(S, oEp, myEp);
  const c2 = l2walk(net, S, rpath, { mac: owner.mac, ip, arp: true, reply: true, tmac: me.mac, tip: me.ip });
  if (!c2.ok) return c2;
  floodLearn(net, S, myEp, me.mac);
  const had = d.rt.arp[ip] && d.rt.arp[ip].mac === owner.mac;
  d.rt.arp[ip] = { mac: owner.mac, ifn, t: Date.now() };
  const od = net.devs[owner.dev];
  if (!owner.proxy) od.rt.arp[me.ip] = { mac: me.mac, ifn: owner.ifn, t: Date.now() };
  return { ok: true, owner, miss: !had, path, me };
}
// ---------------------------------------------------------------- NAT
function natTable(d) { return d.rt.nat; }
// the part of a packet PAT translates: the ICMP id or the source port
function flowKey(p) { return p.proto === 'icmp' ? p.id : p.sport; }
// NAT for a packet leaving through an outside interface: translates the inside source address (static, pool or
// PAT); false when no translation is possible
function natIn2Out(net, d, pkt) {
  const cfg = d.cfg.nat;
  const tbl = natTable(d);
  const fk = flowKey(pkt);
  // existing flow entry
  const ex = tbl.find((t) => t.proto === pkt.proto && t.il === pkt.src && t.ilp === fk && t.og === pkt.dst);
  if (ex) { pkt.src = ex.ig; setFlow(pkt, ex.igp); ex.t = Date.now(); d.rt.natStats.hits++; return true; }
  const st = cfg.statics.find((s) => s.local === pkt.src);
  if (st) {
    tbl.push({ proto: pkt.proto, il: pkt.src, ig: st.global, ilp: fk, igp: fk, ol: pkt.dst, og: pkt.dst, olp: pktDport(pkt), ogp: pktDport(pkt), type: 'static', t: Date.now() });
    pkt.src = st.global;
    d.rt.natStats.hits++;
    return true;
  }
  for (const rule of cfg.lists) {
    const acl = d.cfg.acls[String(rule.acl)];
    if (!acl) continue;
    const chk = aclCheck(d, rule.acl, pkt, false);
    if (chk.missing || !chk.permit) continue;
    let ig = null;
    if (rule.ifn) { const e = net.st.l3[d.id].find((x) => x.ifn === rule.ifn && x.up && !x.sec); if (!e) return false; ig = e.ip; } else {
      const pool = cfg.pools[rule.pool];
      if (!pool) return false;
      const lo = ip2n(pool.start), hi = ip2n(pool.end);
      if (rule.overload) ig = pool.start;
      else {
        const simple = tbl.find((t) => t.simple && t.il === pkt.src);
        if (simple) ig = simple.ig;
        else {
          for (let x = lo; x <= hi; x++) {
            const s = n2ip(x);
            if (!tbl.some((t) => t.simple && t.ig === s) && !cfg.statics.some((q) => q.global === s)) { ig = s; break; }
          }
          if (!ig) { d.rt.natStats.misses++; return false; }
          tbl.push({ simple: true, il: pkt.src, ig, type: 'dynamic', t: Date.now() });
        }
      }
    }
    let gp = fk;
    if (rule.overload) { while (tbl.some((t) => t.ig === ig && t.igp === gp && t.proto === pkt.proto && t.il !== pkt.src)) gp = (gp || 1024) + 1; }
    tbl.push({ proto: pkt.proto, il: pkt.src, ig, ilp: fk, igp: gp, ol: pkt.dst, og: pkt.dst, olp: pktDport(pkt), ogp: pktDport(pkt), type: rule.overload ? 'pat' : 'dynamic', t: Date.now() });
    pkt.src = ig;
    setFlow(pkt, gp);
    d.rt.natStats.misses++;
    return true;
  }
  return true; // not matched: forwarded untranslated
}
const pktDport = (p) => (p.proto === 'icmp' ? p.id : p.dport);
// sets the ICMP id or the source port of a packet
function setFlow(pkt, v) { if (pkt.proto === 'icmp') pkt.id = v; else pkt.sport = v; }
// NAT for a packet arriving on an outside interface: translates the destination back to the inside address
function natOut2In(d, pkt) {
  const tbl = natTable(d);
  const fk = pkt.proto === 'icmp' ? pkt.id : pkt.dport;
  const ex = tbl.find((t) => !t.simple && t.proto === pkt.proto && t.ig === pkt.dst && t.igp === fk && t.og === pkt.src);
  if (ex) { pkt.dst = ex.il; if (pkt.proto === 'icmp') pkt.id = ex.ilp; else pkt.dport = ex.ilp; d.rt.natStats.hits++; return; }
  const st = d.cfg.nat.statics.find((s) => s.global === pkt.dst);
  if (st) {
    tbl.push({ proto: pkt.proto, il: st.local, ig: st.global, ilp: fk, igp: fk, ol: pkt.src, og: pkt.src, olp: pkt.proto === 'icmp' ? pkt.id : pkt.sport, ogp: pkt.proto === 'icmp' ? pkt.id : pkt.sport, type: 'static', t: Date.now() });
    pkt.dst = st.local;
    d.rt.natStats.hits++;
    return;
  }
  const simple = tbl.find((t) => t.simple && t.ig === pkt.dst);
  if (simple) { pkt.dst = simple.il; d.rt.natStats.hits++; }
}
// ---------------------------------------------------------------- deliver one packet
export function deliver(net, S, pkt0, startId, opts = {}) {
  const pkt = { ...pkt0 };
  let cur = startId, ingress = null;
  const trail = [];
  let arpMiss = false;
  const fail = (reason, at, extra = {}) => ({ ok: false, reason, at, pkt, trail, arpMiss, ...extra });
  for (let hop = 0; hop < 64; hop++) {
    const d = net.devs[cur];
    if (ingress && !d.isHost) {
      const ic = d.cfg.ifaces[ingress];
      if (ic && ic.aclIn != null) {
        const r = aclCheck(d, ic.aclIn, pkt, opts.count !== false);
        if (!r.permit) return fail('acl', cur, { ifn: ingress, dir: 'in', ip: inIp(S, cur, ingress) });
      }
      if (ic && ic.nat === 'outside') natOut2In(d, pkt);
    }
    const own = ownsIp(S, d, ip2n(pkt.dst));
    if (own) return { ok: true, at: cur, ifn: own.ifn, pkt, trail, arpMiss, inIf: ingress };
    if (ingress && (d.isHost || !d.routing)) return fail('drop', cur);
    if (ingress) { pkt.ttl--; if (pkt.ttl <= 0) return fail('ttl', cur, { ifn: ingress, ip: inIp(S, cur, ingress) }); }
    const rt = route(net, S, d, ip2n(pkt.dst));
    if (!rt) return fail(d.isHost && !hostAddr(d) ? 'noip' : 'noroute', cur, { ip: ingress ? inIp(S, cur, ingress) : null, origin: !ingress });
    if (rt.local) return { ok: true, at: cur, pkt, trail, arpMiss };
    if (!ingress && !d.isHost && pkt.srcAuto) { const e = S.l3[d.id].find((x) => x.ifn === rt.ifn && x.up && !x.sec); if (e) pkt.src = e.ip; }
    if (ingress && !d.isHost) {
      const ii = d.cfg.ifaces[ingress], eo = d.cfg.ifaces[rt.ifn];
      if (ii && ii.nat === 'inside' && eo && eo.nat === 'outside') { if (!natIn2Out(net, d, pkt)) return fail('nat', cur); }
      if (eo && eo.aclOut != null) {
        const r = aclCheck(d, eo.aclOut, pkt, opts.count !== false);
        if (!r.permit) return fail('acl', cur, { ifn: rt.ifn, dir: 'out', ip: inIp(S, cur, ingress) });
      }
    }
    const a = arpResolve(net, S, d, rt.ifn, n2ip(rt.nh));
    if (!a.ok) return fail(a.reason === 'arp' || a.reason === 'down' ? 'arp' : a.reason, cur, { viaGw: rt.viaGw });
    if (a.miss && !d.isHost) arpMiss = true;
    trail.push({ dev: cur, in: ingress, out: rt.ifn, nh: n2ip(rt.nh), inIp: ingress ? inIp(S, cur, ingress) : null });
    cur = a.owner.dev;
    ingress = a.owner.ifn;
  }
  return fail('loop', cur);
}
// the primary IPv4 address of an interface
function inIp(S, dev, ifn) { const e = S.l3[dev].find((x) => x.ifn === ifn && !x.sec); return e ? e.ip : null; }
// the source address a device uses toward dst: the address of its exit interface, or of the `source` interface
function srcIpFor(net, S, d, dst, source) {
  if (d.isHost) { const h = hostAddr(d); return h ? h.ip : null; }
  if (source) { if (/^\d+\.\d+\.\d+\.\d+$/.test(source)) return source; const e = S.l3[d.id].find((x) => x.ifn === source && !x.sec); return e ? e.ip : null; }
  const rt = route(net, S, d, ip2n(dst));
  if (!rt || rt.local) { const own = ownsIp(S, d, ip2n(dst)); return own ? own.ip : null; }
  const e = S.l3[d.id].find((x) => x.ifn === rt.ifn && x.up && !x.sec);
  return e ? e.ip : null;
}
const ttlOf = (d) => (d.isHost ? 128 : 255);
// ---------------------------------------------------------------- ping / traceroute
let pingId = 1;
// a page the learner opened in a PC's Web Browser tab: what happened, and a log entry for the tasks
export function webGet(net, d, raw) {
  const m = /^(?:(https?):\/\/)?([^/:\s]+)(?::(\d+))?/i.exec(String(raw || '').trim());
  const log = (r) => { const L = d.rt.web || (d.rt.web = []); L.push({ host: r.host || '', ip: r.ip || null, port: r.port || null, https: !!r.https, ok: !!r.ok, gen: net.gen || 0 }); if (L.length > 40) L.shift(); return r; };
  if (!m || !m[2]) return log({ ok: false, title: 'Invalid address', text: 'Type an address such as http://10.1.1.10 or a host name.' });
  const https = (m[1] || 'http').toLowerCase() === 'https';
  const port = m[3] ? +m[3] : https ? 443 : 80;
  const host = m[2].toLowerCase();
  let ip = m[2];
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const r = resolveName(net, d, ip);
    if (!r.ip) return log({ ok: false, host, port, https, title: 'Host name unresolved', text: r.err === 'none' ? 'This PC has no DNS server configured.' : r.err === 'nx' ? `The DNS server has no record for ${m[2]}.` : 'The DNS server did not answer.' });
    ip = r.ip;
  }
  const c = connect(net, d.id, ip, port, 'tcp');
  if (!c.ok) return log({ ok: false, host, ip, port, https, title: c.reason === 'refused' ? 'Server reset connection' : 'Request timeout', text: c.reason === 'refused' ? `${ip} answered, but nothing is listening on TCP ${port}.` : `No reply from ${ip} on TCP ${port}. Check addressing, routing and ACLs.` });
  const t = net.devs[c.dev];
  return log({ ok: true, host, ip, port, https, title: `${t.cfg.hostname} (${ip})`, text: t.isHost ? `Web page served over ${https ? 'HTTPS' : 'HTTP'} on TCP ${port}. The connection works end to end.` : `${t.cfg.hostname} web interface (ip http server): login required.` });
}
// a ping the learner ran from a console or command prompt: what the ping tasks look for
export function recordPing(net, d, dst, results) {
  const L = d.rt.pings || (d.rt.pings = []);
  const key = String(dst).includes(':') ? v6str(v6parse(dst)) : String(dst);
  L.push({ dst: key, ok: results.some((x) => x.sym === '!'), gen: net.gen || 0 });
  if (L.length > 40) L.shift();
}
// Pings an address from a device. Returns one result per echo ('!' reply, '.' timeout, 'U' unreachable...) and
// the source address used.
export function ping(net, srcId, dst, opts = {}) {
  const S = net.st;
  const d = net.devs[srcId];
  const count = opts.count || (d.isHost ? 4 : 5);
  const results = [];
  const id = pingId++;
  let srcIp = srcIpFor(net, S, d, dst, opts.source);
  for (let k = 0; k < count; k++) {
    const sym = echo(net, S, d, dst, srcIp, id, k, opts);
    results.push(sym);
    if (net.dirty) { net.dirty = false; net.compute(); }
  }
  return { results, srcIp };
}
// one echo request and its reply, followed hop by hop
function echo(net, S0, d, dst, srcIp, id, seq, opts) {
  const S = net.st;
  if (!srcIp) return { sym: '.', why: 'nosrc' };
  const req = { src: srcIp, dst, proto: 'icmp', icmp: 'echo', id, ttl: ttlOf(d), size: opts.size || 100 };
  const r1 = deliver(net, S, req, d.id);
  if (!r1.ok) {
    if (r1.arpMiss) return { sym: '.' };
    if (r1.reason === 'acl') return { sym: 'U', from: r1.ip || r1.pkt.dst, code: 'A' };
    if (r1.reason === 'noroute' && !r1.origin) return { sym: 'U', from: r1.ip, code: 'H' };
    if (r1.reason === 'ttl') return { sym: '.', ttl: true };
    return { sym: '.', why: r1.reason };
  }
  if (r1.arpMiss) return { sym: '.' };
  const dd = net.devs[r1.at];
  const rep = { src: r1.pkt.dst, dst: r1.pkt.src, proto: 'icmp', icmp: 'echo-reply', id: r1.pkt.id, ttl: ttlOf(dd) };
  const r2 = deliver(net, S, rep, r1.at);
  if (!r2.ok || r2.at !== d.id) return { sym: '.', why: 'reply-' + (r2.reason || 'lost') };
  if (r2.arpMiss) return { sym: '.' };
  const hops = r1.trail.length + r2.trail.length;
  return { sym: '!', ttl: r2.pkt.ttl, rtt: Math.max(0, Math.round(hops / 2 + R() * 2 - 0.5)), from: dst };
}
// the hops a packet takes to an address, as traceroute and tracert print them
export function traceroute(net, srcId, dst, opts = {}) {
  const S = net.st;
  const d = net.devs[srcId];
  const srcIp = srcIpFor(net, S, d, dst, opts.source);
  const hops = [];
  const maxTtl = opts.maxTtl || 30;
  const proto = d.isHost ? 'icmp' : 'udp';
  for (let ttl = 1; ttl <= maxTtl; ttl++) {
    const probes = [];
    let done = false;
    for (let p = 0; p < 3; p++) {
      const pkt = proto === 'icmp' ? { src: srcIp, dst, proto: 'icmp', icmp: 'echo', id: 4000 + ttl, ttl } : { src: srcIp, dst, proto: 'udp', sport: 49152 + ttl, dport: 33434 + ttl * 3 + p, ttl };
      if (!srcIp) { probes.push({ t: '*' }); continue; }
      const r = deliver(net, net.st, pkt, d.id);
      if (r.arpMiss) { probes.push({ t: '*' }); continue; }
      if (r.ok) {
        const back = deliver(net, net.st, { src: r.pkt.dst, dst: r.pkt.src, proto: 'icmp', icmp: proto === 'icmp' ? 'echo-reply' : 'unreachable', id: pkt.id, ttl: 255 }, r.at);
        if (back.ok && back.at === d.id) probes.push({ ip: dst, ms: Math.round(ttl * 0.6 + R() * 2) });
        else probes.push({ t: '*' });
        done = true;
        continue;
      }
      if (r.reason === 'ttl' || r.reason === 'acl' || r.reason === 'noroute') {
        const rip = r.ip || (r.trail.length ? r.trail[r.trail.length - 1].nh : null);
        if (!rip) { probes.push({ t: '*' }); continue; }
        const back = deliver(net, net.st, { src: rip, dst: r.pkt.src, proto: 'icmp', icmp: r.reason === 'ttl' ? 'time-exceeded' : 'unreachable', ttl: 255 }, r.at);
        if (back.ok && back.at === d.id) probes.push({ ip: rip, ms: Math.round(ttl * 0.6 + R() * 2), flag: r.reason === 'acl' ? 'A' : r.reason === 'noroute' ? 'H' : null });
        else probes.push({ t: '*' });
        if (r.reason !== 'ttl') done = true;
        continue;
      }
      probes.push({ t: '*' });
    }
    hops.push(probes);
    if (done) break;
    if (net.dirty) { net.dirty = false; net.compute(); }
  }
  return { hops, srcIp };
}
// ---------------------------------------------------------------- TCP / UDP services
export function listening(net, d, port, proto = 'tcp') {
  if (d.isHost) {
    const s = d.cfg.svc;
    if (!s) return false;
    if (proto === 'tcp') return (port === 80 && s.http) || (port === 443 && s.https) || false;
    return (port === 53 && s.dns) || (port === 514 && s.syslog) || (port === 123 && s.ntp) || (port === 69 && s.tftp) || false;
  }
  if (proto === 'tcp' && (port === 23 || port === 22)) {
    const want = port === 23 ? 'telnet' : 'ssh';
    if (port === 22 && !d.cfg.rsa) return false;
    const lines = d.kind === 'router' ? d.cfg.lines.vty.slice(0, 5) : d.cfg.lines.vty;
    return lines.some((l) => !l.transport || l.transport.includes('all') || l.transport.includes(want));
  }
  if (proto === 'tcp' && port === 80) return !!d.cfg.httpServer;
  if (proto === 'udp' && port === 123) return d.cfg.ntp.master != null || d.cfg.ntp.servers.length > 0;
  return false;
}
// whether a TCP or UDP connection would work: routing, ACLs, NAT and a service listening on the port
export function connect(net, srcId, dstIp, port, proto = 'tcp') {
  const S = net.st;
  const d = net.devs[srcId];
  const srcIp = srcIpFor(net, S, d, dstIp);
  if (!srcIp) return { ok: false, reason: 'timeout' };
  const sport = 1025 + Math.floor(R() * 60000);
  let r1;
  for (let t = 0; t < 3; t++) {
    r1 = deliver(net, net.st, { src: srcIp, dst: dstIp, proto, sport, dport: port, ttl: ttlOf(d), ack: false }, d.id);
    if (r1.ok || !r1.arpMiss) break;
  }
  if (!r1.ok) return { ok: false, reason: r1.reason === 'acl' || (r1.reason === 'noroute' && !r1.origin) ? 'unreach' : 'timeout', at: r1.at };
  const td = net.devs[r1.at];
  if (!listening(net, td, port, proto)) return { ok: false, reason: 'refused', dev: td.id };
  let r2;
  for (let t = 0; t < 3; t++) {
    r2 = deliver(net, net.st, { src: r1.pkt.dst, dst: r1.pkt.src, proto, sport: port, dport: r1.pkt.sport, ttl: ttlOf(td), ack: true }, r1.at);
    if (r2.ok || !r2.arpMiss) break;
  }
  if (!r2.ok || r2.at !== d.id) return { ok: false, reason: 'timeout' };
  return { ok: true, dev: td.id, seenSrc: r1.pkt.src, srcIp };
}
// ---------------------------------------------------------------- DNS
export function resolveName(net, d, name) {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return { ip: name };
  const servers = d.isHost ? [hostAddr(d) && hostAddr(d).dns].filter(Boolean) : d.cfg.domainLookup ? d.cfg.nameServers : [];
  // IOS static host table
  if (!d.isHost && d.cfg.hosts && d.cfg.hosts[name.toLowerCase()]) return { ip: d.cfg.hosts[name.toLowerCase()] };
  for (const s of servers) {
    const c = connect(net, d.id, s, 53, 'udp');
    if (!c.ok) continue;
    const sd = net.devs[c.dev];
    const rec = (sd.cfg.svc && sd.cfg.svc.dnsRecs || []).find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (rec) return { ip: rec.ip, server: s };
    return { err: 'nx', server: s };
  }
  return { err: servers.length ? 'timeout' : 'none' };
}
// ---------------------------------------------------------------- DHCP
function excluded(srv, ipn) { for (const [a, b] of srv.cfg.dhcp.excl) if (ipn >= ip2n(a) && ipn <= ip2n(b || a)) return true; return false; }
// whether another device already uses an address
function inUse(net, S, ipn, exceptDev) {
  for (const id of net.order) { if (id === exceptDev) continue; for (const e of S.l3[id]) if (ip2n(e.ip) === ipn) return true; }
  return false;
}
// the DHCP pool whose network contains the relay agent's address (giaddr) or the server's own interface
function poolFor(srv, gi) {
  for (const name of Object.keys(srv.cfg.dhcp.pools)) {
    const p = srv.cfg.dhcp.pools[name];
    if (!p.net) continue;
    const len = maskLen(p.mask);
    if (netN(ip2n(gi), len) === netN(ip2n(p.net), len)) return { name, p };
  }
  return null;
}
// picks a free address of a pool for a client, skipping excluded addresses and addresses in use
function allocate(net, S, srv, pool, mac, clientId) {
  const p = pool.p;
  const len = maskLen(p.mask);
  const base = ip2n(p.net), bc = bcastN(base, len);
  for (const ip of Object.keys(srv.rt.dhcpBind)) { const b = srv.rt.dhcpBind[ip]; if (b.mac === mac && netN(ip2n(ip), len) === base) return ip; }
  srv.rt.dhcpConflict = srv.rt.dhcpConflict || {};
  for (let x = base + 1; x < bc; x++) {
    const s = n2ip(x);
    if (excluded(srv, x) || srv.rt.dhcpBind[s] || srv.rt.dhcpConflict[s]) continue;
    if (inUse(net, S, x, clientId)) { srv.rt.dhcpConflict[s] = { method: 'Ping', t: Date.now() }; continue; }
    srv.rt.dhcpBind[s] = { mac, pool: pool.name, t: Date.now(), lease: p.lease || [1, 0, 0] };
    return s;
  }
  return null;
}
// DHCP snooping along the path of a DHCP message: option 82 and untrusted ports
function snoopPath(net, S, path, dir) {
  // dir 'up' (client->server): option 82 insertion; 'down' (server->client): untrusted ingress drops server messages
  let opt82 = false;
  for (const hop of path) {
    const nd = nodeOf(hop.e.to);
    if (!nd || !hop.e.theirPort) continue;
    const sw = net.devs[nd.sw];
    const sn = sw.cfg.snoop;
    if (!sn.on || !sn.vlans.includes(nd.v)) continue;
    const trusted = sw.cfg.ifaces[hop.e.theirPort] && sw.cfg.ifaces[hop.e.theirPort].snoopTrust;
    if (dir === 'down' && !trusted) return { ok: false, sw: sw.id, port: hop.e.theirPort };
    if (dir === 'up' && !trusted && sn.opt82 !== false) opt82 = true;
  }
  return { ok: true, opt82 };
}
// DHCP for a PC or a router interface: finds a server (directly or through a relay agent), leases an address and
// records snooping bindings on the way
export function dhcpRequest(net, pcId, cifn = 'FastEthernet0') {
  const S = net.st;
  const pc = net.devs[pcId];
  const ep = 'E:' + pcId + '|' + cifn;
  const seg = S.segOf[ep];
  const mac = pc.macOf(cifn);
  // a router interface keeps its lease per interface and never falls back to APIPA
  const keep = (lease) => { if (pc.isHost) pc.rt.lease = lease; else { pc.rt.dhcpIf = pc.rt.dhcpIf || {}; pc.rt.dhcpIf[cifn] = lease; } };
  const fail = () => {
    if (!pc.isHost) { keep(null); return { ok: false }; }
    const r = rng(mac);
    keep({ ip: `169.254.${1 + Math.floor(r() * 253)}.${1 + Math.floor(r() * 253)}`, mask: '255.255.0.0', gw: null, dns: null, apipa: true });
    return { ok: false };
  };
  if (!seg || !S.phys[pcId][cifn] || !S.phys[pcId][cifn].up) return fail();
  const cands = [];
  for (const key of S.segs[seg] || []) {
    if (!key.startsWith('E:') || key === ep) continue;
    const [did, n] = key.slice(2).split('|');
    const d = net.devs[did];
    if (d.isHost) { if (d.cfg.svc && d.cfg.svc.dhcp && d.cfg.svc.dhcp.on) cands.push({ type: 'server', dev: d, ifn: n, key }); continue; }
    const i = d.cfg.ifaces[n];
    if (!i || !i.ip || !d.cfg.dhcp.service) continue;
    const st = S.ifst[did][n];
    if (st.link !== 'up' || st.proto !== 'up') continue;
    if (poolFor(d, i.ip.addr)) cands.push({ type: 'local', dev: d, ifn: n, key, gi: i.ip.addr });
    else if (i.helper && i.helper.length && d.routing) cands.push({ type: 'relay', dev: d, ifn: n, key, gi: i.ip.addr });
  }
  const withPaths = cands.map((c) => ({ c, path: l2path(S, ep, c.key) })).filter((x) => x.path).sort((a, b) => a.path.length - b.path.length);
  for (const { c, path } of withPaths) {
    const up = snoopPath(net, S, path, 'up');
    if (c.type !== 'server' && up.opt82) {
      const trusted = c.dev.cfg.dhcp.trustAll || (c.dev.cfg.ifaces[c.ifn] && c.dev.cfg.ifaces[c.ifn].relayTrust);
      if (!trusted) continue;
    }
    const down = snoopPath(net, S, l2path(S, c.key, ep), 'down');
    if (!down.ok) continue;
    let lease = null;
    if (c.type === 'server') {
      const sv = c.dev.cfg.svc.dhcp;
      const start = ip2n(sv.start);
      let ip = null;
      const mine = Object.keys(c.dev.rt.dhcpBind).find((k) => c.dev.rt.dhcpBind[k].mac === mac);
      if (mine) ip = mine;
      for (let x = start; !ip && x < start + (sv.max || 50); x++) if (!c.dev.rt.dhcpBind[n2ip(x)] && !inUse(net, S, x, pcId)) ip = n2ip(x);
      if (!ip) continue;
      c.dev.rt.dhcpBind[ip] = { mac, t: Date.now() };
      lease = { ip, mask: sv.mask, gw: sv.gw, dns: sv.dns, server: hostAddr(c.dev) ? hostAddr(c.dev).ip : null };
    } else if (c.type === 'local') {
      const pool = poolFor(c.dev, c.gi);
      const ip = allocate(net, S, c.dev, pool, mac, pcId);
      if (!ip) continue;
      lease = { ip, mask: pool.p.mask, gw: (pool.p.router || [])[0] || null, dns: (pool.p.dns || [])[0] || null, domain: pool.p.domain || null, server: c.gi, pool: pool.name, srv: c.dev.id };
    } else {
      for (const h of c.dev.cfg.ifaces[c.ifn].helper) {
        const r1 = deliver(net, S, { src: c.gi, dst: h, proto: 'udp', sport: 67, dport: 67, ttl: 255 }, c.dev.id);
        if (!r1.ok) continue;
        const srv = net.devs[r1.at];
        if (srv.isHost || !srv.cfg.dhcp.service) continue;
        const pool = poolFor(srv, c.gi);
        if (!pool) continue;
        const r2 = deliver(net, S, { src: r1.pkt.dst, dst: c.gi, proto: 'udp', sport: 67, dport: 67, ttl: 255 }, r1.at);
        if (!r2.ok || r2.at !== c.dev.id) continue;
        const ip = allocate(net, S, srv, pool, mac, pcId);
        if (!ip) continue;
        lease = { ip, mask: pool.p.mask, gw: (pool.p.router || [])[0] || null, dns: (pool.p.dns || [])[0] || null, domain: pool.p.domain || null, server: h, pool: pool.name, srv: srv.id };
        break;
      }
      if (!lease) continue;
    }
    // bindings on snooping switches + MAC learning
    for (const hop of path) {
      const nd = nodeOf(hop.e.to);
      if (!nd || !hop.e.theirPort) continue;
      const sw = net.devs[nd.sw];
      macLearn(sw, nd.v, mac, hop.e.theirPort);
      if (sw.cfg.snoop.on && sw.cfg.snoop.vlans.includes(nd.v) && !sw.cfg.ifaces[hop.e.theirPort].snoopTrust) {
        sw.rt.snoopBind[mac] = { ip: lease.ip, vlan: nd.v, port: hop.e.theirPort, t: Date.now(), lease: 86400 };
      }
    }
    // port security sees the client's frames too
    for (const hop of path) {
      const nd = nodeOf(hop.e.to);
      if (nd && hop.e.theirPort) { if (!psCheck(net, net.devs[nd.sw], hop.e.theirPort, mac, nd.v)) return fail(); break; }
    }
    keep({ ...lease, t: Date.now() });
    return { ok: true, lease };
  }
  return fail();
}
// ---------------------------------------------------------------- NTP
export function ntpSync(net, d, depth = 0) {
  if (d.isHost || depth > 8) return null;
  for (const s of d.cfg.ntp.servers) {
    const c = connect(net, d.id, s.ip, 123, 'udp');
    if (!c.ok) continue;
    const src = net.devs[c.dev];
    let st = null;
    if (src.isHost) st = 1;
    else { const up = ntpSync(net, src, depth + 1); st = up ? up.stratum : src.cfg.ntp.master != null ? src.cfg.ntp.master : null; }
    if (st == null) continue;
    return { server: s.ip, stratum: st + 1, dev: c.dev };
  }
  return null;
}
// ---------------------------------------------------------------- syslog to servers
export function syslogOut(net, devId, text, sev) {
  const d = net.devs[devId];
  if (d.isHost || !d.cfg.logging || !d.cfg.logging.hosts.length) return;
  if (sev > (d.cfg.logging.trap ?? 6)) return;
  for (const h of d.cfg.logging.hosts) {
    const c = connect(net, devId, h, 514, 'udp');
    if (c.ok) net.devs[c.dev].rt.syslogRx.push({ t: Date.now(), from: c.seenSrc, host: d.cfg.hostname, msg: text });
  }
}
// ---------------------------------------------------------------- IPv6 forwarding (simplified)
function own6(S, d, g) { return (S.v6[d.id] || []).find((e) => e.up && v6eq(e.g, g)); }
// a PC's global IPv6 address, or null
function hostV6Addr(net, S, d) {
  const list = (S.v6[d.id] || []).filter((e) => !e.ll);
  if (list.length) return list[0];
  if (d.cfg.v6mode === 'auto') { const s = slaacFor(net, S, d.id); if (s) return { g: s.g, len: 64, gw: s.gw, slaac: true }; }
  return null;
}
// pings an IPv6 address from a device
export function ping6(net, srcId, dstStr, opts = {}) {
  const S = net.st;
  const d = net.devs[srcId];
  const dst = v6parse(dstStr);
  const count = opts.count || (d.isHost ? 4 : 5);
  const out = [];
  for (let k = 0; k < count; k++) {
    const r = walk6(net, S, d, dst);
    if (!r.ok) { out.push({ sym: r.reason === 'noroute' && !r.origin ? 'U' : '.' }); continue; }
    const back = walk6(net, S, net.devs[r.at], r.src);
    out.push(back.ok && back.at === d.id ? { sym: '!', ttl: 64 - r.hops, rtt: Math.round(r.hops / 2 + R() * 2) } : { sym: '.' });
  }
  return out;
}
// forwards an IPv6 packet hop by hop and reports where it ended
function walk6(net, S, d0, dst) {
  let d = d0;
  let src = null;
  let hops = 0;
  if (d.isHost) { const a = hostV6Addr(net, S, d); src = a ? a.g : null; } else {
    const r = lookupRoute6(d, dst);
    const e = r && (S.v6[d.id] || []).find((x) => !x.ll && x.up && x.ifn === (r.nhs[0].ifn || x.ifn));
    src = e ? e.g : ((S.v6[d.id] || []).find((x) => !x.ll && x.up) || {}).g;
  }
  if (!src) return { ok: false, reason: 'nosrc', origin: true };
  for (let h = 0; h < 32; h++) {
    if (own6(S, d, dst)) return { ok: true, at: d.id, src, hops };
    let ifn, nh;
    if (d.isHost) {
      const a = hostV6Addr(net, S, d);
      if (!a) return { ok: false, reason: 'noroute', origin: h === 0 };
      if (v6eq(v6net(dst, a.len || 64), v6net(a.g, a.len || 64))) nh = dst;
      else {
        const gw = d.cfg.v6mode === 'auto' ? a.gw : d.cfg.v6gw ? v6parse(d.cfg.v6gw) : null;
        if (!gw) return { ok: false, reason: 'noroute', origin: h === 0 };
        nh = gw;
      }
      ifn = 'FastEthernet0';
    } else {
      if (h > 0 && !d.cfg.ipv6Routing) return { ok: false, reason: 'drop' };
      const r = lookupRoute6(d, dst);
      if (!r) return { ok: false, reason: 'noroute', origin: h === 0 };
      const hp = r.nhs[0];
      nh = hp.nh ? v6parse(hp.nh) : dst;
      ifn = hp.ifn;
      if (!ifn) { const r2 = lookupRoute6(d, nh); if (!r2) return { ok: false, reason: 'noroute', origin: h === 0 }; ifn = r2.nhs[0].ifn; }
    }
    const seg = S.segOf['E:' + d.id + '|' + ifn];
    let owner = null;
    for (const id of net.order) for (const e of S.v6[id] || []) if (e.up && e.seg === seg && v6eq(e.g, nh) && !(id === d.id && e.ifn === ifn)) owner = { dev: id, ifn: e.ifn };
    if (!owner) {
      // SLAAC hosts
      for (const id of net.order) {
        const x = net.devs[id];
        if (!x.isHost || x.cfg.v6mode !== 'auto') continue;
        const a = hostV6Addr(net, S, x);
        if (a && v6eq(a.g, nh) && S.segOf['E:' + id + '|FastEthernet0'] === seg) owner = { dev: id, ifn: 'FastEthernet0' };
      }
    }
    if (!owner) return { ok: false, reason: 'nd' };
    hops++;
    d = net.devs[owner.dev];
    if (d.isHost && d.cfg.v6mode === 'auto') { const a = hostV6Addr(net, S, d); if (a && v6eq(a.g, dst)) return { ok: true, at: d.id, src, hops }; }
  }
  return { ok: false, reason: 'loop' };
}
export { hostV6Addr };
