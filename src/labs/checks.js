// Grading helpers: each lab task check receives `t` and returns true/false.
import { ip2n, maskLen, stable, clone, v6parse, v6str } from '../core/util.js';
import { MODELS, parseIfName } from '../ios/ifnames.js';
import { ping, connect, hostAddr, ping6, ntpSync, resolveName } from '../net/fwd.js';
import { isPassive } from '../net/net.js';
import { aclCheck as aclCheckFn } from '../net/acl.js';
import { buildLab, loadState, tick } from '../sim.js';
import { sameText } from './helpers.js';
// The object every task check receives (`t`): short questions about the network, such as t.ifUp('R1', 'g0/1')
// or t.ping('PC1', '10.0.0.1').
export function makeT(net) {
  const S = () => net.st;
  const dev = (id) => net.devs[id];
  const ifn = (id, s) => { const d = dev(id); if (d.cfg.ifaces[s]) return s; return parseIfName(s, MODELS[d.model].types) || s; };
  const icfg = (id, s) => dev(id).cfg.ifaces[ifn(id, s)] || null;
  // Run fn with side effects suppressed and runtime restored afterwards.
  function quiet(fn) {
    if (net.quiet) return fn();
    const saved = {};
    for (const id of net.order) {
      const d = dev(id);
      saved[id] = { rt: clone({ ...d.rt, cmds: [] }), cfg: stable(d.cfg) ? clone(d.cfg) : null, cmds: d.rt.cmds };
    }
    const pend = net.pending.slice();
    const prev = net.prev;
    const memDr = clone(net.mem);
    net.quiet = true;
    let r;
    try { r = fn(); } finally {
      net.quiet = false;
      for (const id of net.order) { const d = dev(id); d.rt = saved[id].rt; d.rt.cmds = saved[id].cmds; d.cfg = saved[id].cfg; }
      net.pending = pend;
      net.mem = memDr;
      net.compute();
      net.prev = prev;
      net.pending = pend;
    }
    return r;
  }
  const t = {
    net, dev, S, ifn, icfg, quiet,
    cfg: (id) => dev(id).cfg,
    // A name the learner typed matches the task's name apart from case. With `defs` (a device's ACLs or pools), it must
    // also be one of their names exactly, because IOS links an ACL or pool to where it is used by exact name.
    sameName: (typed, name, defs) => typed != null && sameText(typed, name) && (!defs || Object.hasOwn(defs, String(typed))),
    // the key of `defs` (a device's ACLs or pools) that matches a name apart from case, or null
    findName: (defs, name) => (Object.hasOwn(defs, String(name)) ? String(name) : Object.keys(defs).find((k) => sameText(k, name)) || null),
    hostname: (id, h) => sameText(dev(id).cfg.hostname, h),
    ntpStratum: (id) => quiet(() => { const d = dev(id); if (d.cfg.ntp.master != null && !d.cfg.ntp.servers.length) return d.cfg.ntp.master; const s = ntpSync(net, d); return s ? s.stratum : 16; }),
    resolves: (id, name) => quiet(() => !!resolveName(net, dev(id), name).ip),
    secret: (id, pw) => { const s = dev(id).cfg.enableSecret; return !!s && (pw == null || s.pw === pw); },
    enablePw: (id) => !!dev(id).cfg.enablePassword,
    pwEnc: (id) => !!dev(id).cfg.pwEnc,
    banner: (id, re) => { const b = dev(id).cfg.banner.motd; return !!b && (!re || re.test(b)); },
    conLogin: (id, pw) => { const l = dev(id).cfg.lines.con; return l.login === 'line' && !!l.pw && (pw == null || l.pw.pw === pw); },
    vty: (id, from = 0, to = 4) => dev(id).cfg.lines.vty.slice(from, to + 1),
    user: (id, u, priv) => { const r = dev(id).cfg.users[u]; return !!r && (priv == null || r.priv === priv) && !!(r.secret || r.password); },
    userSecret: (id, u) => { const r = dev(id).cfg.users[u]; return !!r && !!r.secret; },
    saved: (id) => !!dev(id).startup && stable(dev(id).startup) === stable(dev(id).cfg),
    ran: (id, prefix) => (dev(id).rt.cmds || []).some((c) => c.cmd.startsWith(prefix) || c.line.toLowerCase().startsWith(prefix)),
    ifIp: (id, s, ip, mask) => { const i = icfg(id, s); return !!i && !!i.ip && i.ip.addr === ip && (!mask || i.ip.mask === mask); },
    ifUp: (id, s) => { const st = S().ifst[id][ifn(id, s)]; return !!st && st.link === 'up' && st.proto === 'up'; },
    ifShut: (id, s) => !!icfg(id, s) && !!icfg(id, s).shut,
    ifDesc: (id, s, re) => { const i = icfg(id, s); return !!i && !!i.desc && (!re || re.test(i.desc)); },
    errdis: (id, s) => !!dev(id).rt.errdis[ifn(id, s)],
    pcIp: (id, ip) => { const h = hostAddr(dev(id)); return !!h && (ip == null ? !h.apipa : h.ip === ip); },
    pcLease: (id, prefix) => { const d = dev(id); return !!d.cfg.dhcp && !!d.rt.lease && !d.rt.lease.apipa && (!prefix || d.rt.lease.ip.startsWith(prefix)); },
    ping: (from, ip, n = 4) => quiet(() => { const r = ping(net, from, ip, { count: n }); return r.results.some((x) => x.sym === '!'); }),
    noPing: (from, ip) => !t.ping(from, ip),
    // pings the learner ran: the latest one from `from` to `ip` worked (or failed) and nothing changed since
    lastPing: (from, ip) => {
      const L = dev(from).rt.pings || [];
      const k = String(ip).includes(':') ? v6str(v6parse(ip)) : String(ip);
      for (let i = L.length - 1; i >= 0; i--) if (L[i].dst === k) return L[i].gen === (net.gen || 0) ? L[i] : null;
      return null;
    },
    pinged: (from, ip) => { const r = t.lastPing(from, ip); return !!r && r.ok; },
    pingFailed: (from, ip) => { const r = t.lastPing(from, ip); return !!r && !r.ok; },
    // a page opened in the PC's Web Browser tab (by name or address), and a name looked up with nslookup
    browsed: (from, host, port) => (dev(from).rt.web || []).some((w) => w.ok && (w.host === String(host).toLowerCase() || w.ip === host) && (port == null || w.port === port)),
    // a remote login that reached the device (ssh or telnet), optionally from one source address
    loggedIn: (id, proto, from) => (dev(id).rt.logins || []).some((l) => l.proto === proto && (!from || l.from === from)),
    looked: (from, name) => (dev(from).rt.dnsq || []).some((q) => q.ok && q.name === String(name).toLowerCase()),
    // a ping from at least one of `froms` since the last change, and all of them can reach ip
    tested: (froms, ip) => froms.some((f) => t.pinged(f, ip)) && froms.every((f) => (String(ip).includes(':') ? t.ping6(f, ip) : t.ping(f, ip))),
    ping6: (from, ip) => quiet(() => ping6(net, from, ip, { count: 3 }).some((x) => x.sym === '!')),
    tcp: (from, ip, port) => quiet(() => connect(net, from, ip, port, 'tcp').ok),
    // a remote login would be accepted: TCP reachable, transport allowed, access-class permits the source
    remote: (from, ip, proto = 'telnet') => quiet(() => {
      const c = connect(net, from, ip, proto === 'ssh' ? 22 : 23, 'tcp');
      if (!c.ok) return false;
      const rd = net.devs[c.dev];
      const ln = rd.cfg.lines.vty[0];
      if (ln.transport && !ln.transport.includes('all') && !ln.transport.includes(proto)) return false;
      if (ln.acIn != null) { const r = aclCheckFn(rd, ln.acIn, { src: c.seenSrc, dst: ip, proto: 'tcp', dport: proto === 'ssh' ? 22 : 23 }, false); if (!r.permit) return false; }
      if (proto === 'ssh' && ln.login !== 'local') return false;
      if (proto === 'telnet' && ln.login === 'line' && !ln.pw) return false;
      return true;
    }),
    // switching
    vlanExists: (id, v) => !!dev(id).vdb.vlans[v],
    vlanName: (id, v, name) => !!dev(id).vdb.vlans[v] && sameText(dev(id).vdb.vlans[v].name, name),
    accessPort: (id, s, v) => { const i = icfg(id, s); return !!i && i.mode === 'access' && (i.acc || 1) === v; },
    lp: (id, s) => { const st = S(); const n = ifn(id, s); const m = st.memberLp[id] && st.memberLp[id][n]; return m ? st.lp[id][m] : (st.lp[id] || {})[n]; },
    trunk: (id, s) => { const lp = t.lp(id, s); return !!lp && lp.up && lp.oper === 'trunk'; },
    trunkMode: (id, s) => { const i = icfg(id, s); return !!i && i.mode === 'trunk'; },
    native: (id, s, v) => { const lp = t.lp(id, s); return !!lp && lp.native === v; },
    allowedHas: (id, s, list) => { const lp = t.lp(id, s); return !!lp && list.every((v) => lp.active.includes(v)); },
    allowedOnly: (id, s, list) => { const i = icfg(id, s); if (!i || i.allowed == null) return false; const a = new Set(String(i.allowed).split(',').flatMap((p) => { const [x, y] = p.split('-').map(Number); const o = []; for (let k = x; k <= (y || x); k++) o.push(k); return o; })); return list.every((v) => a.has(v)) && a.size === list.length; },
    noneg: (id, s) => !!icfg(id, s) && !!icfg(id, s).noneg,
    vtp: (id) => dev(id).vdb.vtp,
    stpMode: (id, m) => dev(id).cfg.stp.mode === m,
    stpRoot: (id, v) => { const i = S().stp[id] && S().stp[id][v]; return !!i && i.isRoot; },
    // the port that has an STP role ('Root', 'Desg', 'Altn') for a VLAN, or null
    stpPort: (id, v, role) => { const i = S().stp[id] && S().stp[id][v]; return (i && Object.keys(i.ports).find((p) => i.ports[p].role === role)) || null; },
    stpRole: (id, s, v) => { const i = S().stp[id] && S().stp[id][v]; const lp = t.lp(id, s); return i && lp && i.ports[lp.name] ? i.ports[lp.name].role : null; },
    stpState: (id, s, v) => { const i = S().stp[id] && S().stp[id][v]; const lp = t.lp(id, s); return i && lp && i.ports[lp.name] ? i.ports[lp.name].state : null; },
    portfast: (id, s) => { const i = icfg(id, s); return !!i && (i.stp.pf === true || i.stp.pf === 'edge' || (dev(id).cfg.stp.pfDefault && i.stp.pf !== 'disable')); },
    bpduguard: (id, s) => { const i = icfg(id, s); return !!i && (i.stp.bg === true || (i.stp.bg !== false && dev(id).cfg.stp.bgDefault && t.portfast(id, s))); },
    ec: (id, g) => (S().ec[id] || {})[g] || null,
    ecUp: (id, g, n = 2) => { const r = t.ec(id, g); return !!r && r.up && Object.values(r.members).filter((f) => f === 'P').length >= n; },
    ecMode: (id, g, modes) => Object.values(dev(id).cfg.ifaces).some((i) => i.cg && i.cg.id === g && modes.includes(i.cg.mode)),
    portSec: (id, s) => { const i = icfg(id, s); return !!i && !!i.ps && i.ps.on; },
    // routing
    route: (id, prefix, code) => {
      const [net0, len] = prefix.split('/');
      return (dev(id).rib || []).some((r) => r.net === ip2n(net0) && r.len === +len && (!code || r.code === code || (code === 'S' && r.code === 'S*') || (code === 'O' && r.code.startsWith('O'))));
    },
    routeVia: (id, prefix, nh) => {
      const [net0, len] = prefix.split('/');
      const r = (dev(id).rib || []).find((x) => x.net === ip2n(net0) && x.len === +len);
      return !!r && r.nhs.some((h) => h.nh === nh || h.ifn === nh);
    },
    routeAd: (id, prefix) => { const [net0, len] = prefix.split('/'); const r = (dev(id).rib || []).find((x) => x.net === ip2n(net0) && x.len === +len); return r ? r.ad : null; },
    staticCfg: (id, prefix, adMin) => { const [net0, len] = prefix.split('/'); return dev(id).cfg.routes.some((r) => r.net === net0 && maskLen(r.mask) === +len && (adMin == null || (r.ad || 1) >= adMin)); },
    ospfRid: (id, rid) => Object.values(S().ospf[id] || {}).some((P) => P.rid === rid),
    ospfFull: (id, n = 1) => Object.values(S().ospf[id] || {}).reduce((a, P) => a + P.nbrs.filter((x) => x.state === 'FULL').length, 0) >= n,
    ospfNbr: (id, rid, state = 'FULL') => Object.values(S().ospf[id] || {}).some((P) => P.nbrs.some((x) => x.rid === rid && x.state === state)),
    ospfRole: (id, s) => { for (const P of Object.values(S().ospf[id] || {})) { const f = P.ifs[ifn(id, s)]; if (f) return f.role; } return null; },
    ospfCost: (id, s) => { for (const P of Object.values(S().ospf[id] || {})) { const f = P.ifs[ifn(id, s)]; if (f) return f.cost; } return null; },
    ospfOn: (id, s) => Object.values(S().ospf[id] || {}).some((P) => !!P.ifs[ifn(id, s)]),
    passive: (id, s) => { const d = dev(id); return Object.values(d.cfg.ospf).some((p) => isPassive(p, ifn(id, s))); },
    hsrp: (id, s, grp) => { const r = (S().hsrp[id] || {})[ifn(id, s) + '|' + grp]; return r ? r.state : null; },
    // services
    natStatic: (id, local, global) => dev(id).cfg.nat.statics.some((x) => x.local === local && (!global || x.global === global)),
    natRule: (id, pred) => dev(id).cfg.nat.lists.some(pred),
    natSide: (id, s, side) => !!icfg(id, s) && icfg(id, s).nat === side,
    pool: (id, pred) => Object.values(dev(id).cfg.dhcp.pools).some(pred),
    excluded: (id, ip) => dev(id).cfg.dhcp.excl.some(([a, b]) => ip2n(ip) >= ip2n(a) && ip2n(ip) <= ip2n(b || a)),
    helper: (id, s, ip) => { const i = icfg(id, s); return !!i && (i.helper || []).includes(ip); },
    // an ACL applied to an interface in one direction; with a name, the ACL of that name (any case)
    aclOn: (id, s, dir, name) => {
      const i = icfg(id, s);
      const applied = i && (dir === 'in' ? i.aclIn : i.aclOut);
      return applied != null && (name == null || t.sameName(applied, name, dev(id).cfg.acls));
    },
    // what an ACL (by number or name, any case) does with a test packet { src, dst, proto, dport, icmp }
    aclPermits: (id, name, pkt) => { const key = t.findName(dev(id).cfg.acls, name); return !!key && aclCheckFn(dev(id), key, pkt, false).permit; },
    // an ACL by number or name (any case)
    acl: (id, name) => { const key = t.findName(dev(id).cfg.acls, name); return key ? dev(id).cfg.acls[key] : null; },
    accessClass: (id) => dev(id).cfg.lines.vty.slice(0, 5).every((l) => l.acIn != null),
  };
  return t;
}
// runs every task check of a lab: true, false, or null for a task without a check. Checks never change the network.
export function runChecks(net, lab, answers = {}) {
  const t = makeT(net);
  return t.quiet(() => lab.tasks.map((task, i) => { if (!task.check) return null; try { return !!task.check(t, answers[i]); } catch (e) { return false; } }));
}
// Scores a lab from the state saved while the learner worked on it (the exam labs): true or false per graded task,
// null for a task without a check.
export function gradeSaved(lab, state) {
  const net = buildLab(lab);
  if (state) loadState(net, state);
  // PCs still waiting for a DHCP lease ask again, as they would in the seconds before grading
  tick(net, Date.now() + 5000);
  net.compute();
  return runChecks(net, lab, {}).map((ok, i) => (lab.tasks[i].check ? !!ok : null));
}
