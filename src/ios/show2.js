// "show" output part 2: routing, OSPF, HSRP, ACL, NAT, DHCP, security, tables, management. As in show.js, each
// exported function prints one show command and is named after it.
import { MODELS, ifType, shortIf, cdpIf, sortIfs } from './ifnames.js';
import { ip2n, n2ip, maskLen, netN, classfulLen, pad, lpad, fmtList, hms, v6str, v6net, hash32, rng, macColon } from '../core/util.js';
import { entryText } from '../net/acl.js';
import { isPassive, lookupRoute } from '../net/net.js';
import { ntpSync } from '../net/fwd.js';
import { LEVELS } from './cmds_util.js';
import { fmtClock, devTime } from './show.js';
const S_ = (c) => c.net.st;
const uptime = (c) => Date.now() - c.dev.rt.boot;
function seen(c, key) { const m = (c.dev.rt.routeSeen = c.dev.rt.routeSeen || {}); if (!m[key]) m[key] = Date.now(); return hms((Date.now() - m[key]) / 1000); }
// ---------------------------------------------------------------- ip route
const CODES = ['Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP', '       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area ', '       N1 - OSPF NSSA external type 1, N2 - OSPF NSSA external type 2', '       E1 - OSPF external type 1, E2 - OSPF external type 2', '       i - IS-IS, su - IS-IS summary, L1 - IS-IS level-1, L2 - IS-IS level-2', '       ia - IS-IS inter area, * - candidate default, U - per-user static route', '       o - ODR, P - periodic downloaded static route, H - NHRP, l - LISP', '       a - application route', '       + - replicated route, % - next hop override, p - overrides from PfR', ''];
function routeText(c, r, indent) {
  const code = r.code;
  const pfx = `${n2ip(r.net)}/${r.len}`;
  const lead = indent ? pad(code, 9) : pad(code, 6);
  if (code === 'C' || code === 'L') return [`${lead}${pfx} is directly connected, ${r.nhs[0].ifn}`];
  if (code[0] === 'S') {
    const h = r.nhs[0];
    if (h.ifn && !h.nh) return [`${lead}${pfx} is directly connected, ${h.ifn}`];
    const lines = [`${lead}${pfx} [${r.ad}/${r.metric}] via ${h.nh}${h.ifn ? ', ' + h.ifn : ''}`];
    for (const x of r.nhs.slice(1)) lines.push(' '.repeat(lead.length + pfx.length + 1) + `[${r.ad}/${r.metric}] via ${x.nh}${x.ifn ? ', ' + x.ifn : ''}`);
    return lines;
  }
  const lines = [];
  r.nhs.forEach((h, k) => {
    const age = seen(c, code + pfx + h.nh);
    const body = `[${r.ad}/${r.metric}] via ${h.nh}, ${age}, ${h.ifn}`;
    lines.push(k === 0 ? `${lead}${pfx} ${body}` : ' '.repeat(lead.length + pfx.length + 1) + body);
  });
  return lines;
}
export function ipRoute(c, a) {
  const d = c.dev;
  if (!d.routing) {
    const L = [`Default gateway is ${d.cfg.defaultGw || 'not set'}`, '', 'Host               Gateway           Last Use    Total Uses  Interface', 'ICMP redirect cache is empty'];
    return L;
  }
  let rib = (d.rib || []).slice();
  if (a.dest) return routeEntry(c, a.dest, a.dmask);
  if (a.static) rib = rib.filter((r) => r.code[0] === 'S');
  if (a.connected) rib = rib.filter((r) => r.code === 'C' || r.code === 'L');
  if (a.ospf) rib = rib.filter((r) => r.code[0] === 'O');
  const L = CODES.slice();
  const def = (d.rib || []).find((r) => r.len === 0);
  if (def) L.push(`Gateway of last resort is ${def.nhs[0].nh || '0.0.0.0'} to network 0.0.0.0`, '');
  else L.push('Gateway of last resort is not set', '');
  // group by classful network
  const groups = {};
  for (const r of rib) {
    if (r.len === 0) continue;
    const cl = classfulLen(r.net);
    const maj = netN(r.net, Math.min(cl, r.len));
    const k = maj + '/' + cl;
    (groups[k] = groups[k] || { maj, cl, list: [] }).list.push(r);
  }
  const defs = rib.filter((r) => r.len === 0);
  for (const r of defs) L.push(...routeText(c, r, false));
  const keys = Object.keys(groups).sort((x, y) => groups[x].maj - groups[y].maj);
  for (const k of keys) {
    const g = groups[k];
    g.list.sort((x, y) => x.net - y.net || x.len - y.len);
    const masks = new Set(g.list.map((r) => r.len));
    const single = g.list.length === 1 && g.list[0].len === g.cl;
    if (single) { L.push(...routeText(c, g.list[0], false)); continue; }
    if (masks.size > 1) L.push(`      ${n2ip(g.maj)}/${g.cl} is variably subnetted, ${g.list.length} subnets, ${masks.size} masks`);
    else L.push(`      ${n2ip(g.maj)}/${[...masks][0]} is subnetted, ${g.list.length} subnet${g.list.length > 1 ? 's' : ''}`);
    for (const r of g.list) L.push(...routeText(c, r, true));
  }
  return L;
}
function routeEntry(c, ip, mask) {
  const d = c.dev;
  const ipn = ip2n(ip);
  let r;
  if (mask) r = (d.rib || []).find((x) => x.net === ipn && x.len === maskLen(mask));
  else r = lookupRoute(d, ipn);
  if (!r || (r.len === 0 && !mask && ipn !== 0)) return ['% Network not in table'];
  const pfx = `${n2ip(r.net)}/${r.len}`;
  const L = [`Routing entry for ${pfx}`];
  if (r.code === 'C' || r.code === 'L') {
    L.push(`  Known via "connected", distance 0, metric 0 (connected, via interface)`, '  Routing Descriptor Blocks:', `  * directly connected, via ${r.nhs[0].ifn}`, '      Route metric is 0, traffic share count is 1');
    return L;
  }
  if (r.code[0] === 'S') {
    L.push(`  Known via "static", distance ${r.ad}, metric 0${r.len === 0 ? ', candidate default path' : ''}`, '  Routing Descriptor Blocks:');
    for (const h of r.nhs) { L.push(h.nh ? `  * ${h.nh}${h.ifn ? ', via ' + h.ifn : ''}` : `  * directly connected, via ${h.ifn}`, '      Route metric is 0, traffic share count is 1'); }
    return L;
  }
  const ext = r.code.includes('E');
  L.push(`  Known via "ospf ${r.pid}", distance ${r.ad}, metric ${r.metric}, type ${ext ? 'extern 2, forward metric 1' : r.code.includes('IA') ? 'inter area' : 'intra area'}`);
  if (r.len === 0) L.push('  Gateway of last resort is ' + r.nhs[0].nh + ' to network 0.0.0.0');
  L.push(`  Last update from ${r.nhs[0].nh} on ${r.nhs[0].ifn}, ${seen(c, r.code + pfx + r.nhs[0].nh)} ago`, '  Routing Descriptor Blocks:');
  r.nhs.forEach((h, k) => {
    const nb = findNbr(c, h.nh);
    L.push(`  ${k === 0 ? '*' : ' '} ${h.nh}, from ${nb || h.nh}, ${seen(c, r.code + pfx + h.nh)} ago, via ${h.ifn}`, `      Route metric is ${r.metric}, traffic share count is 1`);
  });
  return L;
}
function findNbr(c, ip) {
  const P = S_(c).ospf[c.dev.id] || {};
  for (const pid of Object.keys(P)) for (const nb of P[pid].nbrs) if (nb.ip === ip) return nb.rid;
  return null;
}
// ---------------------------------------------------------------- OSPF
function procs(c, pid) { const P = S_(c).ospf[c.dev.id] || {}; return Object.keys(P).filter((k) => !pid || +k === pid).map((k) => P[k]); }
const deadTime = (nb) => { const s = 30 + (hash32(nb.rid + nb.ifn + Math.floor(Date.now() / 1000)) % 10); return `00:00:${s}`; };
export function ospfNeighbor(c, a) {
  const L = [];
  if (a.detail) {
    for (const P of procs(c)) for (const nb of P.nbrs) {
      if (a.if && nb.ifn !== a.if) continue;
      const f = P.ifs[nb.ifn];
      L.push(` Neighbor ${nb.rid}, interface address ${nb.ip}`, `    In the area ${f.area} via interface ${nb.ifn}`, `    Neighbor priority is ${nb.prio}, State is ${nb.state}, 6 state changes`, `    DR is ${f.dr ? f.dr.ip : '0.0.0.0'} BDR is ${f.bdr ? f.bdr.ip : '0.0.0.0'}`, '    Options is 0x12 in Hello (E-bit, L-bit)', '    Options is 0x52 in DBD (E-bit, L-bit, O-bit)', '    LLS Options is 0x1 (LR)', `    Dead timer due in ${deadTime(nb)}`, `    Neighbor is up for ${hms(uptime(c) / 1000)}`, '    Index 1/1/1, retransmission queue length 0, number of retransmission 0', '    First 0x0(0)/0x0(0)/0x0(0) Next 0x0(0)/0x0(0)/0x0(0)', '    Last retransmission scan length is 0, maximum is 0', '    Last retransmission scan time is 0 msec, maximum is 0 msec', '');
    }
    return L;
  }
  L.push('', 'Neighbor ID     Pri   State           Dead Time   Address         Interface');
  for (const P of procs(c)) for (const nb of P.nbrs) {
    if (a.if && nb.ifn !== a.if) continue;
    const st = `${nb.state}/${nb.role === '-' ? '  -' : nb.role}`;
    L.push(`${pad(nb.rid, 15)} ${lpad(nb.prio, 3)}   ${pad(st, 15)} ${pad(deadTime(nb), 11)} ${pad(nb.ip, 15)} ${nb.ifn}`);
  }
  return L;
}
export function ospfInterface(c, a) {
  const d = c.dev, S = S_(c);
  const L = [];
  if (a.brief) {
    L.push('Interface    PID   Area            IP Address/Mask    Cost  State Nbrs F/C');
    for (const P of procs(c)) for (const n of sortIfs(Object.keys(P.ifs))) {
      const f = P.ifs[n];
      const nb = P.nbrs.filter((x) => x.ifn === n);
      const full = nb.filter((x) => x.state === 'FULL').length;
      const state = !f.up ? 'DOWN' : f.role;
      L.push(`${pad(shortIf(n), 13)}${pad(P.pid, 6)}${pad(f.area, 16)}${pad(f.ip + '/' + f.len, 19)}${pad(f.cost, 6)}${pad(state, 6)}${full}/${nb.length}`);
    }
    return L;
  }
  for (const P of procs(c)) for (const n of sortIfs(Object.keys(P.ifs))) {
    if (a.if && n !== a.if) continue;
    const f = P.ifs[n];
    const st = S.ifst[d.id][n];
    L.push(`${n} is ${st.link === 'admin' ? 'administratively down' : st.link === 'up' ? 'up' : 'down'}, line protocol is ${st.proto === 'up' && st.link === 'up' ? 'up' : 'down'} `);
    L.push(`  Internet Address ${f.ip}/${f.len}, Area ${f.area}, Attached via ${f.how === 'if' ? 'Interface Enable' : 'Network Statement'}`);
    const nt = f.net === 'loopback' ? 'LOOPBACK' : f.net === 'point-to-point' ? 'POINT_TO_POINT' : 'BROADCAST';
    L.push(`  Process ID ${P.pid}, Router ID ${P.rid}, Network Type ${nt}, Cost: ${f.cost}`, '  Topology-MTID    Cost    Disabled    Shutdown      Topology Name', `        0           ${pad(f.cost, 8)}no          no            Base`);
    if (f.net === 'loopback') { L.push('  Loopback interface is treated as a stub Host'); continue; }
    if (!f.up) { L.push('  Enabled by interface config, including secondary ip addresses'.replace('Enabled by interface config, including secondary ip addresses', 'State DOWN')); continue; }
    if (f.net === 'point-to-point') L.push(`  Transmit Delay is 1 sec, State POINT_TO_POINT`);
    else {
      L.push(`  Transmit Delay is 1 sec, State ${f.role}, Priority ${f.prio}`);
      L.push(f.dr ? `  Designated Router (ID) ${f.dr.rid}, Interface address ${f.dr.ip}` : '  No designated router on this network');
      L.push(f.bdr ? `  Backup Designated router (ID) ${f.bdr.rid}, Interface address ${f.bdr.ip}` : '  No backup designated router on this network');
    }
    L.push(`  Timer intervals configured, Hello ${f.hello}, Dead ${f.dead}, Wait ${f.dead}, Retransmit 5`, `    oob-resync timeout ${f.dead}`);
    if (f.passive) L.push('    No Hellos (Passive interface) ');
    else L.push(`    Hello due in 00:00:0${(Math.floor(Date.now() / 1000) % 9) + 1}`);
    L.push('  Supports Link-local Signaling (LLS)', '  Cisco NSF helper support enabled', '  IETF NSF helper support enabled', '  Index 1/1/1, flood queue length 0', '  Next 0x0(0)/0x0(0)/0x0(0)', '  Last flood scan length is 1, maximum is 1', '  Last flood scan time is 0 msec, maximum is 0 msec');
    const nbs = P.nbrs.filter((x) => x.ifn === n);
    const adj = nbs.filter((x) => x.state === 'FULL');
    L.push(`  Neighbor Count is ${nbs.length}, Adjacent neighbor count is ${adj.length} `);
    for (const x of adj) L.push(`    Adjacent with neighbor ${x.rid}${x.role === 'DR' ? '  (Designated Router)' : x.role === 'BDR' ? '  (Backup Designated Router)' : ''}`);
    L.push('  Suppress hello for 0 neighbor(s)');
  }
  return L;
}
export function ospfProcess(c, a) {
  const d = c.dev;
  const L = [];
  const pids = Object.keys(d.cfg.ospf).filter((k) => !a.pid || +k === a.pid);
  if (!pids.length) return ['%OSPF: No router process ' + (a.pid || '') + ' configured'.trim()];
  for (const pid of pids) {
    const P = (S_(c).ospf[d.id] || {})[pid];
    const cfg = d.cfg.ospf[pid];
    if (!P) { L.push(` Routing Process "ospf ${pid}" is not running (no router ID)`, ''); continue; }
    const areas = [...new Set(Object.values(P.ifs).map((f) => String(f.area)))];
    L.push(` Routing Process "ospf ${pid}" with ID ${P.rid}`, ` Start time: 00:00:${String(Math.floor(Math.random() * 50) + 10)}.123, Time elapsed: ${hms(uptime(c) / 1000)}.456`, ' Supports only single TOS(TOS0) routes', ' Supports opaque LSA', ' Supports Link-local Signaling (LLS)', ' Supports area transit capability', ' Supports NSSA (compatible with RFC 3101)', ' Event-log enabled, Maximum number of events: 1000, Mode: cyclic');
    if (cfg.defaultInfo) L.push(' It is an autonomous system boundary router', ' Redistributing External Routes from,');
    L.push(' Router is not originating router-LSAs with maximum metric', ' Initial SPF schedule delay 5000 msecs', ' Minimum hold time between two consecutive SPFs 10000 msecs', ' Maximum wait time between two consecutive SPFs 10000 msecs', ' Incremental-SPF disabled', ' Minimum LSA interval 5 secs', ' Minimum LSA arrival 1000 msecs', ' LSA group pacing timer 240 secs', ' Interface flood pacing timer 33 msecs', ' Retransmission pacing timer 66 msecs', ` Number of external LSA ${cfg.defaultInfo ? 1 : 0}. Checksum Sum 0x000000`, ' Number of opaque AS LSA 0. Checksum Sum 0x000000', ' Number of DCbitless external and opaque AS LSA 0', ' Number of DoNotAge external and opaque AS LSA 0', ` Number of areas in this router is ${areas.length}. ${areas.length} normal 0 stub 0 nssa`, ' Number of areas transit capable is 0', ' External flood list length 0', ' IETF NSF helper support enabled', ' Cisco NSF helper support enabled', ` Reference bandwidth unit is ${cfg.refbw} mbps`);
    for (const ar of areas) {
      const ifs = Object.keys(P.ifs).filter((n) => String(P.ifs[n].area) === ar);
      const lo = ifs.filter((n) => ifType(n) === 'Loopback').length;
      L.push(`    Area ${ar === '0' ? 'BACKBONE(0)' : ar}`, `        Number of interfaces in this area is ${ifs.length}${lo ? ` (${lo} loopback)` : ''}`, '        Area has no authentication', '        SPF algorithm last executed 00:00:42.120 ago', '        SPF algorithm executed 5 times', '        Area ranges are', `        Number of LSA ${Object.keys(P.spfDist || {}).length + 1}. Checksum Sum 0x02A0F1`, '        Number of opaque link LSA 0. Checksum Sum 0x000000', '        Number of DCbitless LSA 0', '        Number of indication LSA 0', '        Number of DoNotAge LSA 0', '        Flood list length 0', '');
    }
  }
  return L;
}
export function ospfDatabase(c) {
  const S = S_(c);
  const L = [];
  for (const P of procs(c)) {
    L.push('', `            OSPF Router with ID (${P.rid}) (Process ID ${P.pid})`, '');
    const areas = [...new Set(Object.values(P.ifs).map((f) => String(f.area)))];
    for (const ar of areas) {
      L.push(`                Router Link States (Area ${ar})`, '', 'Link ID         ADV Router      Age         Seq#       Checksum Link count');
      const rids = [];
      for (const id of c.net.order) for (const Q of Object.values(S.ospf[id] || {})) if (Object.values(Q.ifs).some((f) => String(f.area) === ar) && (Q === P || P.spfDist[Q.dev + ':' + Q.pid] !== undefined)) rids.push(Q);
      rids.sort((x, y) => ip2n(x.rid) - ip2n(y.rid));
      for (const Q of rids) {
        const links = Object.values(Q.ifs).filter((f) => f.up && String(f.area) === ar).length + Q.nbrs.filter((n) => Q.ifs[n.ifn].net === 'point-to-point').length;
        const h = hash32(Q.rid);
        L.push(`${pad(Q.rid, 16)}${pad(Q.rid, 16)}${pad(100 + (h % 1500), 12)}0x8000000${(h % 9) + 1} 0x00${(h & 0xffff).toString(16).toUpperCase().padStart(4, '0')} ${links}`);
      }
      const nets = [];
      for (const Q of rids) for (const n of Object.keys(Q.ifs)) { const f = Q.ifs[n]; if (f.role === 'DR' && Q.nbrs.some((x) => x.ifn === n && x.state === 'FULL')) nets.push({ ip: f.ip, rid: Q.rid }); }
      if (nets.length) {
        L.push('', `                Net Link States (Area ${ar})`, '', 'Link ID         ADV Router      Age         Seq#       Checksum');
        for (const x of nets) { const h = hash32(x.ip); L.push(`${pad(x.ip, 16)}${pad(x.rid, 16)}${pad(100 + (h % 1500), 12)}0x80000001 0x00${(h & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`); }
      }
      L.push('');
    }
    const ext = [];
    for (const id of c.net.order) for (const Q of Object.values(S.ospf[id] || {})) if (Q.proc.defaultInfo && (Q === P || P.spfDist[Q.dev + ':' + Q.pid] !== undefined)) {
      const qd = c.net.devs[Q.dev];
      if (Q.proc.defaultInfo.always || (qd.rib || []).some((r) => r.len === 0 && r.code[0] !== 'O')) ext.push(Q);
    }
    if (ext.length) {
      L.push('                Type-5 AS External Link States', '', 'Link ID         ADV Router      Age         Seq#       Checksum Tag');
      for (const Q of ext) { const h = hash32('ext' + Q.rid); L.push(`0.0.0.0         ${pad(Q.rid, 16)}${pad(100 + (h % 900), 12)}0x80000001 0x00${(h & 0xffff).toString(16).toUpperCase().padStart(4, '0')} 1`); }
    }
  }
  return L;
}
export function ipProtocols(c) {
  const d = c.dev;
  const L = ['*** IP Routing is NSF aware ***', ''];
  for (const pid of Object.keys(d.cfg.ospf)) {
    const cfg = d.cfg.ospf[pid];
    const P = (S_(c).ospf[d.id] || {})[pid];
    L.push(`Routing Protocol is "ospf ${pid}"`, '  Outgoing update filter list for all interfaces is not set', '  Incoming update filter list for all interfaces is not set', `  Router ID ${P ? P.rid : '0.0.0.0'}`);
    if (cfg.defaultInfo) L.push('  It is an autonomous system boundary router', '  Redistributing External Routes from,');
    const areas = P ? [...new Set(Object.values(P.ifs).map((f) => String(f.area)))] : [];
    L.push(`  Number of areas in this router is ${areas.length}. ${areas.length} normal 0 stub 0 nssa`, `  Maximum path: ${cfg.maxPaths}`, '  Routing for Networks:');
    for (const ns of cfg.networks) L.push(`    ${ns.addr} ${ns.wc} area ${ns.area}`);
    const explicit = Object.keys(d.cfg.ifaces).filter((n) => d.cfg.ifaces[n].ospf && d.cfg.ifaces[n].ospf.pid === +pid);
    if (explicit.length) {
      const byArea = {};
      for (const n of explicit) (byArea[d.cfg.ifaces[n].ospf.area] = byArea[d.cfg.ifaces[n].ospf.area] || []).push(n);
      for (const ar of Object.keys(byArea)) { L.push(`  Routing on Interfaces Configured Explicitly (Area ${ar}):`); for (const n of sortIfs(byArea[ar])) L.push(`    ${n}`); }
    }
    const pas = Object.keys(d.cfg.ifaces).filter((n) => isPassive(cfg, n));
    if (pas.length) { L.push('  Passive Interface(s):'); for (const n of sortIfs(pas)) L.push(`    ${n}`); }
    L.push('  Routing Information Sources:', '    Gateway         Distance      Last Update');
    if (P) for (const nb of P.nbrs.filter((x) => x.state === 'FULL' || x.state === '2WAY')) L.push(`    ${pad(nb.rid, 15)} ${lpad(cfg.distance || 110, 8)}      ${hms(uptime(c) / 1000 / 2)}`);
    L.push(`  Distance: (default is ${cfg.distance || 110})`, '');
  }
  return L;
}
// ---------------------------------------------------------------- HSRP
export function standby(c, a) {
  const d = c.dev, S = S_(c);
  const recs = Object.values(S.hsrp[d.id] || {}).filter((r) => !a.if || r.ifn === a.if);
  if (a.brief) {
    const L = ['                     P indicates configured to preempt.', '                     |', 'Interface   Grp  Pri P State   Active          Standby         Virtual IP'];
    for (const r of recs) {
      const act = r.state === 'Active' ? 'local' : r.active ? r.active.ip : 'unknown';
      const sb = r.state === 'Standby' ? 'local' : r.standby ? r.standby.ip : 'unknown';
      L.push(`${pad(shortIf(r.ifn), 12)}${pad(r.grp, 5)}${pad(r.prio, 4)}${r.preempt ? 'P' : ' '} ${pad(r.state, 8)}${pad(act, 16)}${pad(sb, 16)}${r.vipLearned || r.vip || 'unknown'}`);
    }
    return L;
  }
  const L = [];
  for (const r of recs) {
    L.push(`${r.ifn} - Group ${r.grp}${r.ver === 2 ? ' (version 2)' : ''}`, `  State is ${r.state}`, `    ${r.state === 'Active' ? 2 : 1} state change${r.state === 'Active' ? 's' : ''}, last state change ${hms(uptime(c) / 1000 / 3)}`);
    L.push(`  Virtual IP address is ${r.vipLearned || r.vip || 'unknown'}`);
    L.push(`  Active virtual MAC address is ${r.active ? r.vmac : 'unknown'}${r.state === 'Active' ? ' (MAC In Use)' : ''}`, `    Local virtual MAC address is ${r.vmac} (v${r.ver} default)`, '  Hello time 3 sec, hold time 10 sec', `    Next hello sent in ${(Math.random() * 3).toFixed(3)} secs`);
    L.push(r.preempt ? '  Preemption enabled' : '  Preemption disabled');
    L.push(`  Active router is ${r.state === 'Active' ? 'local' : r.active ? r.active.ip + ', priority ' + (recPrio(c, r.active) ?? 100) + ' (expires in ' + (8 + Math.random() * 2).toFixed(3) + ' sec)' : 'unknown'}`);
    L.push(`  Standby router is ${r.state === 'Standby' ? 'local' : r.standby ? r.standby.ip + ', priority ' + (recPrio(c, r.standby) ?? 100) + ' (expires in ' + (8 + Math.random() * 2).toFixed(3) + ' sec)' : 'unknown'}`);
    L.push(`  Priority ${r.prio} (${r.prio === 100 ? 'default 100' : 'configured ' + r.prio})`, `  Group name is "hsrp-${shortIf(r.ifn)}-${r.grp}" (default)`);
  }
  return L;
}
function recPrio(c, who) { const S = S_(c); for (const r of Object.values(S.hsrp[who.dev] || {})) if (r.ip === who.ip) return r.prio; return null; }
// ---------------------------------------------------------------- ACL / NAT
export function accessLists(c, a) {
  const d = c.dev;
  const L = [];
  for (const name of Object.keys(d.cfg.acls)) {
    if (a.name && a.name !== name) continue;
    const A = d.cfg.acls[name];
    L.push(`${A.type === 'standard' ? 'Standard' : 'Extended'} IP access list ${name}`);
    for (const e of A.entries) {
      if (e.remark) continue;
      const hits = (d.rt.aclHits || {})[name + '|' + e.seq] || 0;
      L.push(`    ${e.seq} ${entryText(e, A.type, 'show')}${hits ? ` (${hits} match${hits > 1 ? 'es' : ''})` : ''}`);
    }
  }
  return L;
}
export function natTranslations(c, a) {
  const d = c.dev;
  const L = ['Pro  Inside global         Inside local          Outside local         Outside global'];
  const t = d.rt.nat.slice().sort((x, y) => (x.simple === y.simple ? 0 : x.simple ? 1 : -1));
  const fp = (ip, p) => (p != null ? `${ip}:${p}` : ip);
  for (const e of t) {
    if (e.simple) L.push(`---  ${pad(e.ig, 21)} ${pad(e.il, 21)} ${pad('---', 21)} ---`);
    else L.push(`${pad(e.proto, 4)} ${pad(fp(e.ig, e.igp), 21)} ${pad(fp(e.il, e.ilp), 21)} ${pad(fp(e.ol, e.olp), 21)} ${fp(e.og, e.ogp)}`);
    if (a.verbose) L.push(`  create ${hms((Date.now() - e.t) / 1000)}, use ${hms((Date.now() - e.t) / 1000)} timeout:${e.simple && e.type === 'static' ? '0' : '86400000'}, left ${e.type === 'static' ? '0' : '23:59:' + (59 - Math.floor((Date.now() - e.t) / 1000) % 60)}, Map-Id(In): 1, `, '  flags: ', `${e.type === 'static' ? 'static' : 'extended'}, use_count: 0, entry-id: ${hash32(JSON.stringify(e)) % 100}, lc_entries: 0`);
  }
  return L;
}
export function natStatistics(c) {
  const d = c.dev;
  const t = d.rt.nat;
  const st = t.filter((e) => e.type === 'static' && e.simple).length;
  const ext = t.filter((e) => !e.simple).length;
  const dyn = t.length - st;
  const ins = d.ifNames().filter((n) => d.cfg.ifaces[n].nat === 'inside');
  const outs = d.ifNames().filter((n) => d.cfg.ifaces[n].nat === 'outside');
  const L = [`Total active translations: ${t.length} (${st} static, ${dyn} dynamic; ${ext} extended)`, `Peak translations: ${t.length}, occurred ${hms(10)} ago`, `Outside interfaces:`, ...outs.map((n) => `  ${n}`), 'Inside interfaces: ', ...ins.map((n) => `  ${n}`), `Hits: ${d.rt.natStats.hits}  Misses: ${d.rt.natStats.misses}`, `CEF Translated packets: ${d.rt.natStats.hits + d.rt.natStats.misses}, CEF Punted packets: 0`, 'Expired translations: 0', 'Dynamic mappings:', '-- Inside Source'];
  d.cfg.nat.lists.forEach((r, k) => {
    const used = t.filter((e) => !e.simple && (r.ifn ? true : true)).length;
    if (r.ifn) L.push(`[Id: ${k + 1}] access-list ${r.acl} interface ${r.ifn} refcount ${used}`);
    else {
      const p = d.cfg.nat.pools[r.pool];
      L.push(`[Id: ${k + 1}] access-list ${r.acl} pool ${r.pool} refcount ${used}`);
      if (p) {
        const total = ip2n(p.end) - ip2n(p.start) + 1;
        const alloc = r.overload ? (used ? 1 : 0) : t.filter((e) => e.simple && e.type !== 'static').length;
        L.push(` pool ${r.pool}: netmask ${p.mask}`, `\tstart ${p.start} end ${p.end}`, `\ttype generic, total addresses ${total}, allocated ${alloc} (${Math.floor((alloc * 100) / total)}%), misses ${d.rt.natStats.misses && !r.overload ? 0 : 0}`);
      }
    }
  });
  L.push('Total doors: 0', 'Appl doors: 0', 'Normal doors: 0', 'Queued Packets: 0');
  return L;
}
// ---------------------------------------------------------------- DHCP
const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(c, ms) {
  const d = new Date(ms);
  let h = d.getUTCHours();
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${MONS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')} ${d.getUTCFullYear()} ${String(h).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} ${ap}`;
}
export function dhcpBinding(c) {
  const d = c.dev;
  const L = ['Bindings from all pools not associated with VRF:', 'IP address          Client-ID/              Lease expiration        Type', '                    Hardware address/', '                    User name'];
  const now = devTime(c).ms;
  for (const ip of Object.keys(d.rt.dhcpBind).sort((x, y) => ip2n(x) - ip2n(y))) {
    const b = d.rt.dhcpBind[ip];
    const cid = ('01' + b.mac.replace(/\./g, '')).match(/.{1,4}/g).join('.');
    const pool = d.cfg.dhcp.pools[b.pool];
    const lease = pool && pool.lease === 'infinite' ? 'Infinite' : fmtDate(c, now + 86400000 * (pool && pool.lease ? pool.lease[0] || 1 : 1));
    L.push(`${pad(ip, 20)}${pad(cid, 24)}${pad(lease, 24)}Automatic`);
  }
  return L;
}
export function dhcpPool(c, a) {
  const d = c.dev;
  const L = [];
  for (const name of Object.keys(d.cfg.dhcp.pools)) {
    if (a.name && a.name !== name) continue;
    const p = d.cfg.dhcp.pools[name];
    const len = p.net ? maskLen(p.mask) : 0;
    const total = p.net ? Math.max(0, 2 ** (32 - len) - 2) : 0;
    const leased = Object.values(d.rt.dhcpBind).filter((b) => b.pool === name).length;
    L.push('', `Pool ${name} :`, ' Utilization mark (high/low)    : 100 / 0', ' Subnet size (first/next)       : 0 / 0 ', ` Total addresses                : ${total}`, ` Leased addresses               : ${leased}`, ' Pending event                  : none');
    if (p.net) {
      const first = n2ip(ip2n(p.net) + 1), last = n2ip(ip2n(p.net) + total);
      const idx = n2ip(ip2n(p.net) + 1 + leased);
      L.push(' 1 subnet is currently in the pool :', ' Current index        IP address range                    Leased addresses', ` ${pad(idx, 21)}${pad(first, 17)}- ${pad(last, 18)}${leased}`);
    } else L.push(' 0 subnet is currently in the pool :');
  }
  return L;
}
export function dhcpConflict(c) {
  const d = c.dev;
  const L = ['IP address        Detection method   Detection time          VRF'];
  for (const ip of Object.keys(d.rt.dhcpConflict || {})) L.push(`${pad(ip, 18)}${pad('Ping', 19)}${fmtDate(c, devTime(c).ms)}`);
  return L;
}
export function snooping(c) {
  const d = c.dev, sn = d.cfg.snoop;
  const L = [`Switch DHCP snooping is ${sn.on ? 'enabled' : 'disabled'}`, 'Switch DHCP gleaning is disabled', 'DHCP snooping is configured on following VLANs:', sn.vlans.length ? fmtList(sn.vlans) : 'none', 'DHCP snooping is operational on following VLANs:', sn.on && sn.vlans.length ? fmtList(sn.vlans.filter((v) => d.vdb.vlans[v])) || 'none' : 'none', 'DHCP snooping is configured on the following L3 Interfaces:', '', `Insertion of option 82 is ${sn.opt82 === false ? 'disabled' : 'enabled'}`, '   circuit-id default format: vlan-mod-port', `   remote-id: ${d.bridgeMac} (MAC)`, 'Option 82 on untrusted port is not allowed', 'Verification of hwaddr field is enabled', 'Verification of giaddr field is enabled', 'DHCP snooping trust/rate is configured on the following Interfaces:', '', 'Interface                  Trusted    Allow option    Rate limit (pps)', '-----------------------    -------    ------------    ----------------   '];
  for (const n of d.ifNames(true)) {
    const i = d.cfg.ifaces[n];
    if (!i.snoopTrust && !i.snoopRate) continue;
    L.push(`${pad(n, 27)}${pad(i.snoopTrust ? 'yes' : 'no', 11)}${pad(i.snoopTrust ? 'yes' : 'no', 16)}${i.snoopRate || 'unlimited'}`, '  Custom circuit-ids:');
  }
  return L;
}
export function snoopingBinding(c) {
  const d = c.dev;
  const L = ['MacAddress          IpAddress        Lease(sec)  Type           VLAN  Interface', '------------------  ---------------  ----------  -------------  ----  --------------------'];
  const b = d.rt.snoopBind;
  for (const mac of Object.keys(b)) {
    const x = b[mac];
    const left = Math.max(0, x.lease - Math.floor((Date.now() - x.t) / 1000));
    L.push(`${pad(macColon(mac).replace(/-/g, ':'), 20)}${pad(x.ip, 17)}${pad(left, 12)}${pad('dhcp-snooping', 15)}${pad(x.vlan, 6)}${x.port}`);
  }
  L.push(`Total number of bindings: ${Object.keys(b).length}`, '');
  return L;
}
export function daiShow(c, a) {
  const d = c.dev;
  const vl = a.v || d.cfg.dai.vlans;
  const L = [''];
  if (a.ifs) {
    L.push(' Interface        Trust State     Rate (pps)    Burst Interval', ' ---------------  -----------     ----------    --------------');
    for (const n of d.ifNames(true)) { const i = d.cfg.ifaces[n]; if (i.sw !== true) continue; L.push(` ${pad(shortIf(n), 17)}${pad(i.daiTrust ? 'Trusted' : 'Untrusted', 16)}${lpad(i.daiTrust ? 'None' : i.daiRate ?? 15, 10)}    ${lpad(i.daiTrust ? 'N/A' : 1, 14)}`); }
    return L;
  }
  L.push('Source Mac Validation      : Disabled', 'Destination Mac Validation : Disabled', 'IP Address Validation      : Disabled', '', ' Vlan     Configuration    Operation   ACL Match          Static ACL', ' ----     -------------    ---------   ---------          ----------');
  for (const v of vl) L.push(`${lpad(v, 5)}     ${pad(d.cfg.dai.vlans.includes(v) ? 'Enabled' : 'Disabled', 17)}${d.cfg.dai.vlans.includes(v) && d.vdb.vlans[v] ? 'Active' : 'Inactive'}`);
  L.push('', ' Vlan     ACL Logging      DHCP Logging      Probe Logging', ' ----     -----------      ------------      -------------');
  for (const v of vl) L.push(`${lpad(v, 5)}     Deny             Deny              Off`);
  return L;
}
// ---------------------------------------------------------------- port security / MAC table
function psCounts(c, n) {
  const i = c.dev.cfg.ifaces[n];
  const rt = c.dev.rt.psec[n] || { learned: [], viol: 0, last: null };
  return { i, rt, total: (i.ps.macs || []).length + (i.ps.sticky || []).length + rt.learned.length };
}
export function portSecurity(c) {
  const d = c.dev;
  const L = ['Secure Port  MaxSecureAddr  CurrentAddr  SecurityViolation  Security Action', '                (Count)       (Count)          (Count)', '---------------------------------------------------------------------------'];
  for (const n of d.ifNames(true)) {
    const i = d.cfg.ifaces[n];
    if (!i.ps || !i.ps.on) continue;
    const k = psCounts(c, n);
    L.push(`${lpad(shortIf(n), 11)}${lpad(i.ps.max, 15)}${lpad(k.total, 13)}${lpad(k.rt.viol, 19)}${lpad(i.ps.viol[0].toUpperCase() + i.ps.viol.slice(1), 18)}`);
  }
  L.push('---------------------------------------------------------------------------', 'Total Addresses in System (excluding one mac per port)     : 0', 'Max Addresses limit in System (excluding one mac per port) : 4096');
  return L;
}
export function portSecurityIf(c, a) {
  const d = c.dev, n = a.if;
  const i = d.cfg.ifaces[n];
  if (!i || i.sw !== true) return ['% Port-security is not supported on this interface'];
  const on = i.ps && i.ps.on;
  const ps = i.ps || { max: 1, viol: 'shutdown', macs: [], sticky: [] };
  const rt = d.rt.psec[n] || { learned: [], viol: 0, last: null };
  const st = S_(c).ifst[d.id][n];
  const status = !on ? 'Secure-down' : d.rt.errdis[n] ? 'Secure-shutdown' : st.link === 'up' ? 'Secure-up' : 'Secure-down';
  return [`Port Security              : ${on ? 'Enabled' : 'Disabled'}`, `Port Status                : ${status}`, `Violation Mode             : ${ps.viol[0].toUpperCase() + ps.viol.slice(1)}`, `Aging Time                 : ${ps.age || 0} mins`, `Aging Type                 : ${ps.ageType === 'inactivity' ? 'Inactivity' : 'Absolute'}`, 'SecureStatic Address Aging : Disabled', `Maximum MAC Addresses      : ${ps.max}`, `Total MAC Addresses        : ${on ? ps.macs.length + ps.sticky.length + rt.learned.length : 0}`, `Configured MAC Addresses   : ${ps.macs.length}`, `Sticky MAC Addresses       : ${ps.sticky.length}`, `Last Source Address:Vlan   : ${rt.last ? rt.last.mac + ':' + rt.last.vlan : lastSrc(c, n) || '0000.0000.0000:0'}`, `Security Violation Count   : ${rt.viol}`];
}
function lastSrc(c, n) {
  const e = Object.values(c.dev.rt.mac).filter((x) => x.port === n).sort((x, y) => y.t - x.t)[0];
  return e ? `${e.mac}:${e.vlan}` : null;
}
export function portSecurityAddr(c) {
  const d = c.dev;
  const L = ['               Secure Mac Address Table', '-----------------------------------------------------------------------------', 'Vlan    Mac Address       Type                          Ports   Remaining Age', '                                                                   (mins)    ', '----    -----------       ----                          -----   -------------'];
  let total = 0;
  for (const n of d.ifNames(true)) {
    const i = d.cfg.ifaces[n];
    if (!i.ps || !i.ps.on) continue;
    const v = i.acc || 1;
    for (const m of i.ps.macs) { L.push(`${lpad(m.vlan || v, 4)}    ${pad(m.mac, 18)}${pad('SecureConfigured', 30)}${pad(shortIf(n), 8)}${lpad('-', 9)}`); total++; }
    for (const m of i.ps.sticky) { L.push(`${lpad(m.vlan || v, 4)}    ${pad(m.mac, 18)}${pad('SecureSticky', 30)}${pad(shortIf(n), 8)}${lpad('-', 9)}`); total++; }
    for (const m of (d.rt.psec[n] || { learned: [] }).learned) { L.push(`${lpad(v, 4)}    ${pad(m, 18)}${pad('SecureDynamic', 30)}${pad(shortIf(n), 8)}${lpad('-', 9)}`); total++; }
  }
  L.push('-----------------------------------------------------------------------------', `Total Addresses in System (excluding one mac per port)     : ${Math.max(0, total - 1)}`, 'Max Addresses limit in System (excluding one mac per port) : 4096');
  return L;
}
function macEntries(c) {
  const d = c.dev, S = S_(c);
  const list = [];
  const live = (port) => { const lp = S.lp[d.id] && S.lp[d.id][port]; return lp && lp.up; };
  for (const k of Object.keys(d.rt.mac)) { const e = d.rt.mac[k]; if (!live(e.port)) { delete d.rt.mac[k]; continue; } list.push(e); }
  // secure addresses show as STATIC
  for (const n of Object.keys(d.cfg.ifaces)) {
    const i = d.cfg.ifaces[n];
    if (!i.ps || !i.ps.on || !live(n)) continue;
    for (const m of [...i.ps.macs, ...i.ps.sticky]) {
      const ex = list.find((x) => x.mac === m.mac && x.vlan === (m.vlan || i.acc));
      if (ex) ex.type = 'STATIC'; else list.push({ vlan: m.vlan || i.acc, mac: m.mac, port: n, type: 'STATIC' });
    }
    for (const m of (d.rt.psec[n] || { learned: [] }).learned) { const ex = list.find((x) => x.mac === m); if (ex) ex.type = 'STATIC'; }
  }
  for (const s of d.cfg.macStatic) list.push({ vlan: s.vlan, mac: s.mac, port: s.port, type: 'STATIC' });
  return list.sort((x, y) => x.vlan - y.vlan || (x.mac < y.mac ? -1 : 1));
}
export function macTable(c, a) {
  let list = macEntries(c);
  if (a.mtype) list = list.filter((e) => e.type.toLowerCase() === a.mtype);
  if (a.v) list = list.filter((e) => e.vlan === a.v);
  if (a.if) list = list.filter((e) => e.port === a.if);
  if (a.maddr) list = list.filter((e) => e.mac === a.maddr);
  const L = ['          Mac Address Table', '-------------------------------------------', '', 'Vlan    Mac Address       Type        Ports', '----    -----------       --------    -----'];
  const cpu = ['0100.0ccc.cccc', '0100.0ccc.cccd', '0180.c200.0000', '0180.c200.0001', '0180.c200.0002', '0180.c200.0003', '0180.c200.0004', '0180.c200.0005', '0180.c200.0006', '0180.c200.0007', '0180.c200.0008', '0180.c200.0009', '0180.c200.000a', '0180.c200.000b', '0180.c200.000c', '0180.c200.000d', '0180.c200.000e', '0180.c200.000f', '0180.c200.0010', 'ffff.ffff.ffff'];
  let n = 0;
  if (!a.mtype && !a.v && !a.if && !a.maddr) for (const m of cpu) { L.push(` All    ${m}    STATIC      CPU`); n++; }
  else if (a.mtype === 'static' && !a.v && !a.if && !a.maddr) for (const m of cpu) { L.push(` All    ${m}    STATIC      CPU`); n++; }
  for (const e of list) { L.push(`${lpad(e.vlan, 4)}    ${e.mac}    ${pad(e.type, 12)}${shortIf(e.port)}`); n++; }
  L.push(`Total Mac Addresses for this criterion: ${n}`);
  return L;
}
export function macCount(c) {
  const list = macEntries(c);
  const vl = [...new Set(list.map((e) => e.vlan))].sort((x, y) => x - y);
  if (!vl.length) vl.push(1);
  const L = [];
  for (const v of vl) {
    const dyn = list.filter((e) => e.vlan === v && e.type === 'DYNAMIC').length;
    const st = list.filter((e) => e.vlan === v && e.type === 'STATIC').length;
    L.push(`Mac Entries for Vlan ${v}:`, '---------------------------', `Dynamic Address Count  : ${dyn}`, `Static  Address Count  : ${st}`, `Total Mac Addresses    : ${dyn + st}`, '');
  }
  L.push(`Total Mac Address Space Available: ${8189 - list.length}`, '');
  return L;
}
export function arp(c) {
  const d = c.dev, S = S_(c);
  const L = ['Protocol  Address          Age (min)  Hardware Addr   Type   Interface'];
  const rows = [];
  for (const e of S.l3[d.id]) if (e.up) rows.push({ ip: e.ip, age: '-', mac: e.mac, ifn: e.ifn });
  for (const r of Object.values(S.hsrp[d.id] || {})) if (r.state === 'Active' && r.vipLearned) rows.push({ ip: r.vipLearned, age: '-', mac: r.vmac, ifn: r.ifn });
  for (const ip of Object.keys(d.rt.arp)) {
    const x = d.rt.arp[ip];
    const st = S.ifst[d.id][x.ifn];
    if (!st || st.link !== 'up') continue;
    if (rows.some((r) => r.ip === ip)) continue;
    rows.push({ ip, age: String(Math.floor((Date.now() - x.t) / 60000)), mac: x.mac, ifn: x.ifn });
  }
  rows.sort((x, y) => ip2n(x.ip) - ip2n(y.ip));
  for (const r of rows) L.push(`Internet  ${pad(r.ip, 17)}${lpad(r.age, 9)}   ${pad(r.mac, 16)}ARPA   ${r.ifn}`);
  return L;
}
// ---------------------------------------------------------------- CDP / LLDP
const hold = (c, e, base = 180) => base - 1 - (hash32(e.nbr + e.port + Math.floor(Date.now() / 1000)) % 55);
export function cdp(c) {
  const d = c.dev;
  if (!d.cfg.cdp) return ['% CDP is not enabled'];
  return ['Global CDP information:', `        Sending CDP packets every ${d.cfg.cdpTimer || 60} seconds`, `        Sending a holdtime value of ${d.cfg.cdpHold || 180} seconds`, '        Sending CDPv2 advertisements is  enabled'];
}
export function cdpNeighbors(c, a) {
  const d = c.dev;
  if (!d.cfg.cdp) return ['% CDP is not enabled'];
  let list = (S_(c).cdp[d.id] || []).slice();
  if (a.if) list = list.filter((e) => e.local === a.if);
  if (a.detail) return cdpDetail(c, list);
  const L = ['Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge', '                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone, ', '                  D - Remote, C - CVTA, M - Two-port Mac Relay ', '', 'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID'];
  for (const e of list) {
    const row = `${pad(cdpIf(e.local), 18)}${lpad(hold(c, e), 3)}${' '.repeat(14)}${pad(e.caps + ' ', 6)}${pad(e.plat.slice(0, 9), 10)}${cdpIf(e.port)}`;
    if (e.id.length > 16) L.push(e.id, ' '.repeat(17) + row);
    else L.push(pad(e.id, 17) + row);
  }
  L.push('', `Total cdp entries displayed : ${list.length}`);
  return L;
}
function cdpDetail(c, list) {
  const L = [];
  for (const e of list) {
    const capWords = e.caps.split(' ').map((x) => ({ R: 'Router', B: 'Source-Route-Bridge', S: 'Switch', I: 'IGMP', T: 'Trans-Bridge' }[x])).filter(Boolean).join(' ');
    L.push('-------------------------', `Device ID: ${e.id}`, 'Entry address(es): ', ...(e.ip ? [`  IP address: ${e.ip}`] : []), `Platform: cisco ${e.plat},  Capabilities: ${capWords} `, `Interface: ${e.local},  Port ID (outgoing port): ${e.port}`, `Holdtime : ${hold(c, e)} sec`, '', 'Version :', `Cisco IOS Software, ${e.ver}`, 'Compiled Wed 14-Jun-23 05:11 by prod_rel_team', '', 'advertisement version: 2');
    const nd = c.net.devs[e.nbr];
    if (nd.vdb) L.push(`VTP Management Domain: '${nd.vdb.vtp.domain}'`);
    if (e.native != null) L.push(`Native VLAN: ${e.native}`);
    L.push(`Duplex: ${e.duplex}`, 'Management address(es): ', ...(e.ip ? [`  IP address: ${e.ip}`] : []), '');
  }
  L.push('', `Total cdp entries displayed : ${list.length}`);
  return L;
}
export function cdpInterface(c, a) {
  const d = c.dev;
  if (!d.cfg.cdp) return ['% CDP is not enabled'];
  const L = [];
  for (const n of d.ifNames(true)) {
    if (a.if && n !== a.if) continue;
    const i = d.cfg.ifaces[n];
    if (['Vlan', 'Loopback', 'Port-channel'].includes(ifType(n)) || i.cdp === false || n.includes('.')) continue;
    const s = S_(c).ifst[d.id][n];
    L.push(`${n} is ${s.link === 'admin' ? 'administratively down' : s.link === 'up' ? 'up' : 'down'}, line protocol is ${s.proto}`, '  Encapsulation ARPA', `  Sending CDP packets every ${d.cfg.cdpTimer || 60} seconds`, `  Holdtime is ${d.cfg.cdpHold || 180} seconds`);
  }
  return L;
}
export function cdpEntry(c, a) {
  const list = (S_(c).cdp[c.dev.id] || []).filter((e) => a.all || e.id.toLowerCase() === String(a.name).toLowerCase());
  if (!list.length) return [];
  return cdpDetail(c, list).slice(0, -2);
}
export function lldp(c) {
  if (!c.dev.cfg.lldp) return ['% LLDP is not enabled'];
  return ['', 'Global LLDP Information:', '    Status: ACTIVE', `    LLDP advertisements are sent every ${c.dev.cfg.lldpTimer || 30} seconds`, `    LLDP hold time advertised is ${c.dev.cfg.lldpHold || 120} seconds`, '    LLDP interface reinitialisation delay is 2 seconds'];
}
export function lldpNeighbors(c, a) {
  const d = c.dev;
  if (!d.cfg.lldp) return ['% LLDP is not enabled'];
  let list = (S_(c).lldp[d.id] || []).slice();
  if (a.if) list = list.filter((e) => e.local === a.if);
  if (a.detail) {
    const L = [];
    for (const e of list) {
      const nd = c.net.devs[e.nbr];
      L.push('------------------------------------------------', `Local Intf: ${shortIf(e.local)}`, `Chassis id: ${nd.bridgeMac}`, `Port id: ${shortIf(e.port)}`, `Port Description: ${e.port}`, `System Name: ${e.id}`, '', 'System Description: ', `Cisco IOS Software, ${e.sys}`, '', `Time remaining: ${hold(c, e, 120)} seconds`, `System Capabilities: ${e.caps}`, `Enabled Capabilities: ${e.caps}`, 'Management Addresses:', `    IP: ${e.ip || 'not advertised'}`, 'Auto Negotiation - supported, enabled', 'Physical media capabilities:', '    1000baseT(FD)', '    100base-TX(FD)', 'Media Attachment Unit type: 30', 'Vlan ID: 1', '');
    }
    L.push(`Total entries displayed: ${list.length}`);
    return L;
  }
  const L = ['Capability codes:', '    (R) Router, (B) Bridge, (T) Telephone, (C) DOCSIS Cable Device', '    (W) WLAN Access Point, (P) Repeater, (S) Station, (O) Other', '', 'Device ID           Local Intf     Hold-time  Capability      Port ID'];
  for (const e of list) L.push(`${pad(e.id.slice(0, 19), 20)}${pad(shortIf(e.local), 15)}${pad(c.dev.cfg.lldpHold || 120, 11)}${pad(e.caps, 16)}${shortIf(e.port)}`);
  L.push('', `Total entries displayed: ${list.length}`);
  return L;
}
// ---------------------------------------------------------------- NTP / logging / users / ssh
export function ntpStatus(c) {
  const d = c.dev;
  if (d.cfg.ntp.master != null && !d.cfg.ntp.servers.length) return [`Clock is synchronized, stratum ${d.cfg.ntp.master}, reference is 127.127.1.1      `, 'nominal freq is 250.0000 Hz, actual freq is 250.0000 Hz, precision is 2**24', `ntp uptime is ${Math.floor(uptime(c) / 10)} (1/100 of seconds), resolution is 4016`, `reference time is E8A1B2C3.1A2B3C4D (${fmtClock(c).replace('*', '')})`, 'clock offset is 0.0000 msec, root delay is 0.00 msec', 'root dispersion is 2.31 msec, peer dispersion is 1.20 msec', 'loopfilter state is \'CTRL\' (Normal Controlled Loop), drift is 0.000000000 s/s', 'system poll interval is 16, last update was 9 sec ago.'];
  const s = ntpSync(c.net, d);
  if (!s) return ['Clock is unsynchronized, stratum 16, no reference clock', 'nominal freq is 250.0000 Hz, actual freq is 250.0000 Hz, precision is 2**24', `ntp uptime is ${Math.floor(uptime(c) / 10)} (1/100 of seconds), resolution is 4016`, 'reference time is 00000000.00000000 (00:00:00.000 UTC Mon Jan 1 1900)', 'clock offset is 0.0000 msec, root delay is 0.00 msec', 'root dispersion is 0.00 msec, peer dispersion is 0.00 msec', 'loopfilter state is \'FSET\' (Drift set from file), drift is 0.000000000 s/s', 'system poll interval is 8, never updated.'];
  return [`Clock is synchronized, stratum ${s.stratum}, reference is ${s.server}     `, 'nominal freq is 250.0000 Hz, actual freq is 250.0000 Hz, precision is 2**24', `ntp uptime is ${Math.floor(uptime(c) / 10)} (1/100 of seconds), resolution is 4016`, `reference time is E8A1B2C3.1A2B3C4D (${fmtClock(c)})`, 'clock offset is 0.5000 msec, root delay is 1.00 msec', 'root dispersion is 7.48 msec, peer dispersion is 0.12 msec', 'loopfilter state is \'CTRL\' (Normal Controlled Loop), drift is 0.000000000 s/s', `system poll interval is 64, last update was ${10 + (Math.floor(Date.now() / 1000) % 50)} sec ago.`];
}
export function ntpAssoc(c) {
  const d = c.dev;
  const L = ['', '  address         ref clock       st   when   poll reach  delay  offset   disp'];
  if (d.cfg.ntp.master != null) L.push(`*~127.127.1.1     .LOCL.          ${lpad(d.cfg.ntp.master - 1, 2)}     ${lpad(9, 4)}     16   377  0.000   0.000  0.234`);
  const s = ntpSync(c.net, d);
  for (const sv of d.cfg.ntp.servers) {
    const ok = s && s.server === sv.ip;
    L.push(`${ok ? '*' : ' '}~${pad(sv.ip, 16)}${pad(ok ? (c.net.devs[s.dev].isHost ? '.GPS.' : '127.127.1.1') : '.INIT.', 16)}${lpad(ok ? s.stratum - 1 : 16, 2)}   ${lpad(ok ? 21 : '-', 4)}     ${lpad(64, 2)}   ${lpad(ok ? 377 : 0, 3)}  ${ok ? '1.000' : '0.000'}   ${ok ? '0.500' : '0.000'}  ${ok ? '0.120' : '15937.'}`);
  }
  L.push(' * sys.peer, # selected, + candidate, - outlyer, x falseticker, ~ configured');
  return L;
}
export function logging(c) {
  const d = c.dev, lg = d.cfg.logging;
  const msgs = d.rt.log || [];
  const L = [`Syslog logging: ${lg.on ? 'enabled' : 'disabled'} (0 messages dropped, 0 messages rate-limited, 0 flushes, 0 overruns, xml disabled, filtering disabled)`, '', 'No Active Message Discriminator.', '', '', 'No Inactive Message Discriminator.', '', ''];
  L.push(lg.console === false ? '    Console logging: disabled' : `    Console logging: level ${LEVELS[typeof lg.console === 'number' ? lg.console : 7]}, ${msgs.length} messages logged, xml disabled,`, ...(lg.console === false ? [] : ['                     filtering disabled']));
  L.push('    Monitor logging: level debugging, 0 messages logged, xml disabled,', '                     filtering disabled');
  if (lg.buffered) L.push(`    Buffer logging:  level ${LEVELS[lg.buffered.lvl]}, ${msgs.length} messages logged, xml disabled,`, '                    filtering disabled');
  else L.push('    Buffer logging:  disabled, xml disabled,', '                     filtering disabled');
  L.push('    Exception Logging: size (4096 bytes)', '    Count and timestamp logging messages: disabled', '    Persistent logging: disabled', '', 'No active filter modules.', '', `    Trap logging: level ${LEVELS[lg.trap]}, ${msgs.filter((m) => m.sev <= lg.trap).length} message lines logged`);
  for (const h of lg.hosts) L.push(`        Logging to ${h}  (udp port 514, audit disabled,`, '              link up),', `              ${msgs.filter((m) => m.sev <= lg.trap).length} message lines logged, `, '              0 message lines rate-limited, ', '              0 message lines dropped-by-MD, ', '              xml disabled, sequence number disabled', '              filtering disabled');
  L.push('        Logging Source-Interface:       VRF Name:');
  if (lg.buffered) { L.push('', `Log Buffer (${lg.buffered.size} bytes):`, ''); for (const m of msgs.filter((x) => x.sev <= lg.buffered.lvl)) L.push(m.text); }
  return L;
}
export function users(c) {
  const d = c.dev;
  const L = ['    Line       User       Host(s)              Idle       Location'];
  L.push(`${c.s.via === 'console' ? '*' : ' '}  0 con 0                idle                 00:00:00   `);
  (d.rt.vtyUsed || []).forEach((v, k) => { if (v) L.push(`${c.s.via !== 'console' && c.s.vty === k ? '*' : ' '}${lpad(k + 1, 3)} vty ${k}     ${pad(v.user || '', 11)}idle                 00:00:0${k} ${v.from}`); });
  L.push('', '  Interface    User               Mode         Idle     Peer Address', '');
  return L;
}
export function ssh(c) {
  const d = c.dev;
  const L = ['Connection Version Mode Encryption  Hmac         State                 Username'];
  let k = 0;
  (d.rt.vtyUsed || []).forEach((v) => { if (v && v.proto === 'ssh') { L.push(`${pad(k, 11)}2.0     IN   aes256-ctr  hmac-sha2-256 Session started       ${v.user}`, `${pad(k, 11)}2.0     OUT  aes256-ctr  hmac-sha2-256 Session started       ${v.user}`); k++; } });
  if (!k) return ['%No SSHv2 server connections running.'];
  return L;
}
export function ipSsh(c) {
  const d = c.dev;
  const ver = d.cfg.sshVer === 2 ? '2.0' : d.cfg.sshVer === 1 ? '1.5' : d.cfg.rsa && d.cfg.rsa.bits >= 768 ? '1.99' : '1.5';
  if (!d.cfg.rsa) return [`SSH Disabled - version ${d.cfg.sshVer === 2 ? '2.0' : '1.99'}`, '%Please create RSA keys to enable SSH (and of atleast 768 bits for SSH v2).', `Authentication methods:publickey,keyboard-interactive,password`, `Authentication timeout: ${d.cfg.sshTimeout} secs; Authentication retries: ${d.cfg.sshRetries}`, 'Minimum expected Diffie Hellman key size : 2048 bits', 'IOS Keys in SECSH format(ssh-rsa, base64 encoded): NONE'];
  const r = rng(d.cfg.rsa.name);
  const b64 = Array.from({ length: 64 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'[Math.floor(r() * 64)]).join('');
  return [`SSH Enabled - version ${ver}`, 'Authentication methods:publickey,keyboard-interactive,password', 'Authentication Publickey Algorithms:x509v3-ssh-rsa,ssh-rsa', 'Hostkey Algorithms:x509v3-ssh-rsa,ssh-rsa', 'Encryption Algorithms:aes128-ctr,aes192-ctr,aes256-ctr', 'MAC Algorithms:hmac-sha2-256,hmac-sha2-512,hmac-sha1,hmac-sha1-96', 'KEX Algorithms:diffie-hellman-group-exchange-sha1,diffie-hellman-group14-sha1', `Authentication timeout: ${d.cfg.sshTimeout} secs; Authentication retries: ${d.cfg.sshRetries}`, 'Minimum expected Diffie Hellman key size : 2048 bits', `IOS Keys in SECSH format(ssh-rsa, base64 encoded): ${d.cfg.rsa.name}`, `ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQC${b64}...`];
}
export function flash(c) {
  const d = c.dev, m = MODELS[d.model];
  const img = m.image.replace(/^flash\d?:/, '');
  if (d.kind === 'router') return ['Directory of flash0:/', '', `    1  -rw-   107430156  Aug 30 2019 10:02:44 +00:00  ${img}`, '    2  -rw-        3064  Mar 1 1993 00:01:02 +00:00  cpconfig-29xx.cfg', '    3  drw-           0  Mar 1 1993 00:01:02 +00:00  ipsdir', '', '255744000 bytes total (148305920 bytes free)'];
  const L = ['Directory of flash:/', '', `    2  -rwx    ${d.kind === 'mls' ? '467382272' : '26244096 '}  Mar 1 1993 00:02:31 +00:00  ${d.kind === 'mls' ? 'cat3k_caa-universalk9.16.09.08.SPA.bin' : img}`];
  if (d.vdb && !d.vlanDatDeleted) L.push('    3  -rwx         916  Mar 1 1993 00:14:10 +00:00  vlan.dat');
  if (d.startup) L.push(`    4  -rwx        ${String(1900 + (hash32(JSON.stringify(d.startup)) % 900)).padStart(4)}  Mar 1 1993 00:14:10 +00:00  config.text`);
  L.push('', '64016384 bytes total (37771776 bytes free)');
  return L;
}
export function cryptoKey(c) {
  const d = c.dev;
  if (!d.cfg.rsa) return ['% Key pair was not found'];
  const r = rng(d.cfg.rsa.name + d.cfg.rsa.bits);
  const hex = () => Array.from({ length: 8 }, () => '0123456789ABCDEF'[Math.floor(r() * 16)]).join('');
  const L = [`% Key pair was generated at: ${fmtClock(c, d, false).replace('*', '')}`, `Key name: ${d.cfg.rsa.name}`, `Key type: RSA KEYS`, ' Storage Device: private-config', ' Usage: General Purpose Key', ' Key is not exportable.', ' Key Data:'];
  const rows = Math.ceil(d.cfg.rsa.bits / 256) + 1;
  for (let k = 0; k < rows; k++) L.push('  ' + Array.from({ length: 8 }, hex).join(' ') + ' ');
  return L;
}
export function errRecovery(c) {
  const d = c.dev;
  const causes = ['arp-inspection', 'bpduguard', 'channel-misconfig (STP)', 'dhcp-rate-limit', 'link-flap', 'psecure-violation', 'security-violation'];
  const L = ['ErrDisable Reason            Timer Status', '-----------------            --------------'];
  for (const x of causes) L.push(`${pad(x, 29)}${d.cfg.errRec.causes.includes(x.split(' ')[0]) ? 'Enabled' : 'Disabled'}`);
  L.push('', `Timer interval: ${d.cfg.errRec.interval} seconds`, '', 'Interfaces that will be enabled at the next timeout:', '');
  const ed = Object.keys(d.rt.errdis).filter((n) => d.cfg.errRec.causes.includes(d.rt.errdis[n]));
  if (ed.length) {
    L.push('Interface       Errdisable reason       Time left(sec)', '---------       -----------------       --------------');
    for (const n of ed) { const t0 = (d.rt.errdisAt && d.rt.errdisAt[n]) || Date.now(); L.push(`${pad(shortIf(n), 16)}${pad(d.rt.errdis[n], 24)}${lpad(Math.max(0, d.cfg.errRec.interval - Math.floor((Date.now() - t0) / 1000)), 14)}`); }
  }
  return L;
}
export function hosts(c) {
  const d = c.dev;
  const L = ['Name lookup view: Global', `Default domain is ${d.cfg.domainName || 'not set'}`, `Name/address lookup uses ${d.cfg.domainLookup ? 'domain service' : 'static mappings'}`, `Name servers are ${d.cfg.nameServers.length ? d.cfg.nameServers.join(', ') : '255.255.255.255'}`, '', 'Codes: UN - unknown, EX - expired, OK - OK, ?? - revalidate', '       temp - temporary, perm - permanent', '       NA - Not Applicable None - Not defined', '', 'Host                      Port  Flags      Age Type   Address(es)'];
  for (const h of Object.keys(d.cfg.hosts || {})) L.push(`${pad(h, 26)}None  (perm, OK)  0   IP     ${d.cfg.hosts[h]}`);
  return L;
}
export function snmpCommunity(c) {
  const L = [];
  for (const k of Object.keys(c.dev.cfg.snmp.comms)) L.push('', `Community name: ${k}`, 'Community Index: cisco' + L.length, `Community SecurityName: ${k}`, 'storage-type: nonvolatile\t active');
  return L;
}
export function controllers(c, a) {
  const L = [];
  for (const n of a.if ? [a.if] : c.dev.physPorts()) {
    const ph = S_(c).phys[c.dev.id][n];
    L.push(`Interface ${n}`, `Hardware is ${c.dev.kind === 'router' ? 'BCM5709S' : 'Fast Ethernet'}`, `  Link is ${ph && ph.up ? 'up' : 'down'}, Cable ${c.net.linkOf(c.dev.id, n) ? 'connected' : 'not connected'}`, '');
  }
  return L;
}
export function dtpShow(c, a) {
  const S = S_(c);
  const L = ['Global DTP information', '\tSending DTP Hello packets every 30 seconds', '\tDynamic Trunk timeout is 300 seconds', `\t${Object.values(S.lp[c.dev.id] || {}).filter((x) => x.dtpNeg && x.up).length} interfaces using DTP`];
  if (a.if) {
    const lp = S.lp[c.dev.id][S.memberLp[c.dev.id][a.if]];
    const i = c.dev.cfg.ifaces[a.if];
    L.length = 0;
    L.push(`DTP information for ${a.if}:`, `  TOS/TAS/TNS:                              ${i.mode === 'access' ? 'ACCESS' : i.mode === 'trunk' ? 'TRUNK' : i.mode === 'dynamic desirable' ? 'DESIRABLE' : 'AUTO'}/${lp && lp.oper === 'trunk' ? 'TRUNK' : 'ACCESS'}/${lp && lp.oper === 'trunk' ? 'TRUNK' : 'ACCESS'}`, `  TOT/TAT/TNT:                              802.1Q/802.1Q/${lp && lp.oper === 'trunk' ? '802.1Q' : 'NATIVE'}`, `  Neighbor address 1:                       ${lp && lp.peer ? c.net.devs[lp.peer.dev].macOf(lp.peer.name) : '000000000000'}`, '  Neighbor address 2:                       000000000000', `  Hello timer expiration (sec/state):       ${lp && lp.dtpNeg ? '12/RUNNING' : 'never/STOPPED'}`, '  Access timer expiration (sec/state):      never/STOPPED', '  Negotiation timer expiration (sec/state): never/STOPPED', '  Multidrop timer expiration (sec/state):   never/STOPPED', `  FSM state:                                ${lp && lp.oper === 'trunk' ? 'S6:TRUNK' : 'S2:ACCESS'}`, '  # times multi & trunk                     0', '  Enabled:                                  yes', '  In STP:                                   no');
  }
  return L;
}
// ---------------------------------------------------------------- IPv6
function v6IfList(c, n) { return (S_(c).v6[c.dev.id] || []).filter((e) => e.ifn === n); }
export function v6Brief(c) {
  const d = c.dev, S = S_(c);
  const L = [];
  for (const n of d.ifNames(true)) {
    const i = d.cfg.ifaces[n];
    if (i.sw === true && d.kind !== 'router') continue;
    const s = S.ifst[d.id][n];
    const st = `${s.link === 'admin' ? 'administratively down' : s.link === 'up' ? 'up' : 'down'}/${s.proto === 'up' && s.link === 'up' ? 'up' : 'down'}`;
    L.push(`${pad(n, 23)}[${st}]`);
    const list = v6IfList(c, n);
    if (!list.length) L.push('    unassigned');
    for (const e of list) L.push(`    ${v6str(e.g)}`);
  }
  return L;
}
export function v6Interface(c, a) {
  const d = c.dev, S = S_(c);
  const L = [];
  for (const n of a.if ? [a.if] : d.ifNames(true)) {
    const list = v6IfList(c, n);
    if (!list.length) { if (a.if) L.push(`${n} is ${S.ifst[d.id][n].link === 'up' ? 'up' : 'down'}, line protocol is ${S.ifst[d.id][n].proto}`, '  IPv6 is disabled'); continue; }
    const s = S.ifst[d.id][n];
    const ll = list.find((e) => e.ll);
    L.push(`${n} is ${s.link === 'admin' ? 'administratively down' : s.link === 'up' ? 'up' : 'down'}, line protocol is ${s.proto === 'up' && s.link === 'up' ? 'up' : 'down'}`);
    L.push(`  IPv6 is ${s.link === 'up' ? 'enabled' : 'tentative'}, link-local address is ${v6str(ll.g)} `, '  No Virtual link-local address(es):');
    const gl = list.filter((e) => !e.ll);
    if (gl.length) { L.push('  Global unicast address(es):'); for (const e of gl) L.push(`    ${v6str(e.g)}, subnet is ${v6str(v6net(e.g, e.len))}/${e.len}${e.eui ? ' [EUI]' : ''}`); }
    L.push('  Joined group address(es):', '    FF02::1');
    if (d.cfg.ipv6Routing) L.push('    FF02::2');
    const sn = new Set();
    for (const e of list) sn.add('FF02::1:FF' + (e.g[6] & 0xff).toString(16).toUpperCase().padStart(2, '0') + ':' + e.g[7].toString(16).toUpperCase().padStart(4, '0').replace(/^0+(?=.)/, ''));
    for (const x of sn) L.push('    ' + x);
    L.push('  MTU is 1500 bytes', '  ICMP error messages limited to one every 100 milliseconds', '  ICMP redirects are enabled', '  ICMP unreachables are sent', '  ND DAD is enabled, number of DAD attempts: 1', '  ND reachable time is 30000 milliseconds (using 30000)');
    if (d.cfg.ipv6Routing) L.push('  ND advertised reachable time is 0 (unspecified)', '  ND advertised retransmit interval is 0 (unspecified)', '  ND router advertisements are sent every 200 seconds', '  ND router advertisements live for 1800 seconds', '  ND advertised default router preference is Medium', '  Hosts use stateless autoconfig for addresses.');
  }
  return L;
}
export function v6Route(c, a) {
  const d = c.dev;
  let rib = (d.rib6 || []).slice();
  if (a.static) rib = rib.filter((r) => r.code === 'S');
  if (a.connected) rib = rib.filter((r) => r.code === 'C' || r.code === 'L');
  const L = [`IPv6 Routing Table - default - ${rib.length + 1} entries`, 'Codes: C - Connected, L - Local, S - Static, U - Per-user Static route', '       B - BGP, R - RIP, H - NHRP, I1 - ISIS L1', '       I2 - ISIS L2, IA - ISIS interarea, IS - ISIS summary, D - EIGRP', '       EX - EIGRP external, ND - ND Default, NDp - ND Prefix, DCE - Destination', '       NDr - Redirect, O - OSPF Intra, OI - OSPF Inter, OE1 - OSPF ext 1', '       OE2 - OSPF ext 2, ON1 - OSPF NSSA ext 1, ON2 - OSPF NSSA ext 2', '       a - Application'];
  rib.sort((x, y) => (x.code === 'S' && x.len === 0 ? -1 : y.code === 'S' && y.len === 0 ? 1 : v6str(x.g) < v6str(y.g) ? -1 : 1));
  for (const r of rib) {
    L.push(`${pad(r.code, 4)}${v6str(r.g)}/${r.len} [${r.ad}/${r.metric}]`);
    const h = r.nhs[0];
    if (r.code === 'C') L.push(`     via ${h.ifn}, directly connected`);
    else if (r.code === 'L') L.push(`     via ${h.ifn}, receive`);
    else L.push(`     via ${h.nh ? h.nh.toUpperCase() : ''}${h.nh && h.ifn ? ', ' : ''}${h.ifn || ''}${!h.nh && h.ifn ? ', directly connected' : ''}`);
  }
  if (!a.static) L.push('L   FF00::/8 [0/0]', '     via Null0, receive');
  return L;
}
export function v6Neighbors(c) {
  const d = c.dev, S = S_(c);
  const L = ['IPv6 Address                              Age Link-layer Addr State Interface'];
  const mine = (S.v6[d.id] || []).filter((e) => e.up);
  const segs = new Set(mine.map((e) => e.seg));
  for (const id of c.net.order) {
    if (id === d.id) continue;
    for (const e of S.v6[id] || []) {
      if (!e.up || !segs.has(e.seg)) continue;
      const me = mine.find((x) => x.seg === e.seg);
      L.push(`${pad(v6str(e.g), 41)}${lpad(0, 4)} ${pad(e.mac, 15)}${pad('REACH', 6)}${shortIf(me.ifn)}`);
    }
  }
  return L;
}
