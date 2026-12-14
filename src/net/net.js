// Network simulator: topology + full recomputation of L1/L2/L3 state after every change.
import { Device } from '../ios/device.js';
import { MODELS, IFT, parseIfName, ifType, ifNum, isSub, parentOf, portIndex } from '../ios/ifnames.js';
import { ip2n, n2ip, maskLen, netN, parseList, wcMatch, v6parse, v6net, v6eq, linkLocal, eui64, stable } from '../core/util.js';
const swKinds = new Set(['switch', 'mls']);
// A lab's network: its devices, the cables between them, and `st`, the state worked out from every device's
// configuration (links, spanning tree, addresses, routing tables...). Every change runs compute() again.
export class Network {
  constructor(spec, opts = {}) {
    this.seed = opts.seed || spec.id || 'lab';
    this.devs = {};
    this.order = [];
    for (const d of spec.devices) { const dev = new Device(this, d); this.devs[d.id] = dev; this.order.push(d.id); }
    this.links = [];
    this.byEnd = {};
    for (const l of spec.links || []) this.addLink(l[0], l[1], l[2]);
    this.mem = { dr: {}, hsrp: {}, ospfUp: {}, cdpMis: {} };
    // counts the learner's changes (config, PC settings, lab events): a ping proves the network as it was when it ran
    this.gen = 0;
    this.prev = null;
    this.st = null;
    this.listeners = [];
    this.pending = [];
    this.t0 = Date.now();
  }
  // 'R1:g0/1' (or just 'PC1' for a PC's only port) -> the device and the full interface name
  resolveEnd(s) {
    const [id, ifs] = s.split(':');
    const dev = this.devs[id];
    if (!dev) throw new Error('no device ' + id);
    if (!ifs) return { dev: id, ifn: MODELS[dev.model].ports[0] };
    const ifn = parseIfName(ifs, MODELS[dev.model].types);
    if (!ifn || !MODELS[dev.model].ports.includes(ifn)) throw new Error('bad port ' + s);
    return { dev: id, ifn };
  }
  // connects two interfaces with a cable
  addLink(a, b, kind) {
    const A = this.resolveEnd(a), B = this.resolveEnd(b);
    const L = { id: this.links.length, a: A, b: B, kind: kind || 'copper' };
    this.links.push(L);
    this.byEnd[A.dev + '|' + A.ifn] = { L, peer: B };
    this.byEnd[B.dev + '|' + B.ifn] = { L, peer: A };
    return L;
  }
  // removes the cable between two interfaces
  removeLink(a, b) {
    const A = this.resolveEnd(a), B = this.resolveEnd(b);
    this.links = this.links.filter((L) => !((L.a.dev === A.dev && L.a.ifn === A.ifn) || (L.b.dev === A.dev && L.b.ifn === A.ifn)));
    delete this.byEnd[A.dev + '|' + A.ifn];
    delete this.byEnd[B.dev + '|' + B.ifn];
  }
  // the device and interface at the other end of the cable, or null
  peerOf(dev, ifn) { const e = this.byEnd[dev + '|' + ifn]; return e ? e.peer : null; }
  // the cable plugged into an interface, or null
  linkOf(dev, ifn) { const e = this.byEnd[dev + '|' + ifn]; return e ? e.L : null; }
  // a device by its id
  dev(id) { return this.devs[id]; }
  // a device by its hostname, ignoring case
  byName(host) { const h = String(host).toLowerCase(); return Object.values(this.devs).find((d) => d.cfg.hostname.toLowerCase() === h) || null; }
  // queues a console message from a device, such as a %LINK-3-UPDOWN log
  emit(dev, text, opts = {}) { if (this.quiet) return; this.pending.push({ dev, text, sev: opts.sev ?? 5, delay: opts.delay ?? 0 }); }
  // hands over the queued console messages and empties the queue
  takeEvents() { const p = this.pending; this.pending = []; return p; }
  bump() { this.gen = (this.gen || 0) + 1; }
  // ------------------------------------------------------------------ compute
  // Works out the whole network state from the configurations, one layer at a time: cables and EtherChannels,
  // switch ports, DTP, VTP and trunks (again until port guards settle), spanning tree, Layer 2 segments, IP
  // interfaces, routing tables, OSPF and HSRP, then CDP and LLDP. Finally it compares with the previous state to
  // log the changes.
  compute() {
    let S;
    for (let iter = 0; iter < 4; iter++) {
      S = { phys: {}, ec: {}, lp: {}, memberLp: {}, vlansActive: {} };
      physical(this, S);
      etherchannel(this, S);
      logical(this, S);
      dtp(this, S);
      vtp(this, S);
      for (const id of this.order) {
        const d = this.devs[id];
        if (d.vdb) S.vlansActive[id] = new Set(Object.keys(d.vdb.vlans).filter((v) => !d.vdb.vlans[v].susp).map(Number));
      }
      trunkVlans(this, S);
      if (!guards(this, S)) break;
    }
    stp(this, S);
    segments(this, S);
    l3ifaces(this, S);
    S.ospf = {};
    for (const id of this.order) if (!this.devs[id].isHost) rib(this, S, this.devs[id]);
    ospf(this, S);
    hsrp(this, S);
    for (const id of this.order) if (!this.devs[id].isHost) rib(this, S, this.devs[id]);
    discovery(this, S);
    this.st = S;
    diffEvents(this, S);
    return S;
  }
}
// ---------------------------------------------------------------- physical
function speedOf(dev, ifn) { const t = ifType(ifn); if (dev.isHost) return 100; return IFT[t] ? IFT[t].speed : 1000; }
// IEEE autonegotiation as Cisco ports do it. Hard-coding both speed and duplex turns negotiation off on that end.
// The end that still negotiates senses the speed, but cannot learn the duplex: it falls back to half duplex at
// 10/100 Mb/s and full at 1000. Two fixed, different speeds never come up.
function negotiate(d, p, i, pd, pp, pi) {
  const fs = (x) => (x.speed && x.speed !== 'auto' ? +x.speed : null);
  const fd = (x) => (x.duplex && x.duplex !== 'auto' ? x.duplex : null);
  const capA = speedOf(d, p), capB = speedOf(pd, pp);
  const sA = fs(i), sB = fs(pi), dA = fd(i), dB = fd(pi);
  const offA = !!(sA && dA), offB = !!(sB && dB);
  if (sA && sB && sA !== sB) return null;
  if ((sA && sA > capB) || (sB && sB > capA)) return null;
  const speed = sA || sB || Math.min(capA, capB);
  const fallback = speed >= 1000 ? 'full' : 'half';
  if (offA && offB) return { speed, mine: dA, theirs: dB };
  if (offA) return { speed, mine: dA, theirs: dB || fallback };
  if (offB) return { speed, mine: dA || fallback, theirs: dB };
  // both negotiate: an end fixed to half advertises half only
  const dup = dA === 'half' || dB === 'half' ? 'half' : 'full';
  return { speed, mine: dup, theirs: dup };
}
// Layer 1: which cables are up, and at what speed and duplex
function physical(net, S) {
  for (const id of net.order) {
    const d = net.devs[id];
    S.phys[id] = {};
    for (const p of MODELS[d.model].ports) {
      const i = d.cfg.ifaces[p];
      const e = net.byEnd[id + '|' + p];
      const r = { up: false, why: 'nolink', peer: e ? e.peer : null, speed: speedOf(d, p), duplex: 'full' };
      if (i.shut) r.why = 'admin';
      else if (d.rt.errdis[p]) r.why = 'err';
      else if (!e) r.why = 'nolink';
      else {
        const pd = net.devs[e.peer.dev], pi = pd.cfg.ifaces[e.peer.ifn];
        if (pi.shut || pd.rt.errdis[e.peer.ifn]) r.why = 'down';
        else {
          const n = negotiate(d, p, i, pd, e.peer.ifn, pi);
          if (!n) r.why = 'down';
          else { r.up = true; r.why = 'up'; r.speed = n.speed; r.duplex = n.mine; r.peerDuplex = n.theirs; r.duplexMismatch = n.mine !== n.theirs; }
        }
      }
      S.phys[id][p] = r;
    }
  }
}
// ---------------------------------------------------------------- etherchannel
const LACP = new Set(['active', 'passive']), PAGP = new Set(['desirable', 'auto']);
// whether two EtherChannel modes form a bundle: on with on, LACP with an active end, PAgP with a desirable end
function ecCompatible(a, b) {
  if (!a || !b) return false;
  if (a === 'on' || b === 'on') return a === 'on' && b === 'on';
  if (LACP.has(a) && LACP.has(b)) return a === 'active' || b === 'active';
  if (PAGP.has(a) && PAGP.has(b)) return a === 'desirable' || b === 'desirable';
  return false;
}
const l2sig = (i) => i.sw === false ? 'L3' : stable({ sw: i.sw, mode: i.mode, acc: i.acc, native: i.native, allowed: i.allowed, noneg: i.noneg });
// the STP cost of a port-channel, from the speeds of its bundled links
function ecCost(speeds, method) {
  const total = speeds.reduce((a, b) => a + b, 0);
  if (method === 'long') return Math.max(1, Math.round(20000000 / total));
  if (speeds.length === 1) return stpCostShort(speeds[0]);
  const s = speeds[0];
  if (s >= 10000) return 1;
  if (s >= 1000) return 3;
  return speeds.length >= 4 ? 8 : speeds.length === 3 ? 9 : 12;
}
// the short-method STP cost of a speed in Mb/s: 10G = 2, 1G = 4, 100M = 19, 10M = 100
function stpCostShort(sp) { return sp >= 10000 ? 2 : sp >= 1000 ? 4 : sp >= 100 ? 19 : 100; }
// bundles the ports of each channel group whose far ends agree
function etherchannel(net, S) {
  for (const id of net.order) {
    const d = net.devs[id];
    if (!swKinds.has(d.kind)) continue;
    const groups = {};
    for (const p of MODELS[d.model].ports) { const i = d.cfg.ifaces[p]; if (i.cg) (groups[i.cg.id] = groups[i.cg.id] || []).push(p); }
    S.ec[id] = {};
    for (const g of Object.keys(groups)) {
      const po = 'Port-channel' + g;
      const pi = d.cfg.ifaces[po];
      const res = { po, members: {}, proto: null, up: false, neighbor: null, l3: pi && pi.sw === false };
      for (const p of groups[g]) {
        const i = d.cfg.ifaces[p];
        const ph = S.phys[id][p];
        res.proto = i.cg.mode === 'on' ? '-' : LACP.has(i.cg.mode) ? 'LACP' : 'PAgP';
        if (!ph.up) { res.members[p] = 'D'; continue; }
        if (pi && l2sig(i) !== l2sig(pi)) { res.members[p] = 's'; continue; }
        const peer = ph.peer;
        const pd = net.devs[peer.dev];
        const rcg = swKinds.has(pd.kind) ? pd.cfg.ifaces[peer.ifn].cg : null;
        if (i.cg.mode === 'on' && !(rcg && rcg.mode === 'on')) {
          if (swKinds.has(pd.kind) && pd.cfg.ifaces[peer.ifn].sw !== false) { res.misconfig = true; res.members[p] = 'D'; continue; }
          res.members[p] = 'P';
        } else if (!ecCompatible(i.cg.mode, rcg && rcg.mode)) { res.members[p] = 'I'; continue; }
        else {
          const rpo = pd.cfg.ifaces['Port-channel' + rcg.id];
          const rpi = pd.cfg.ifaces[peer.ifn];
          if (rpo && l2sig(rpi) !== l2sig(rpo)) { res.members[p] = 'I'; continue; }
          res.members[p] = 'P';
        }
        if (res.neighbor && res.neighbor !== peer.dev) res.members[p] = 's';
        else res.neighbor = peer.dev;
      }
      res.up = !!pi && !pi.shut && Object.values(res.members).includes('P');
      S.ec[id][g] = res;
    }
  }
}
// ---------------------------------------------------------------- logical ports
function logical(net, S) {
  for (const id of net.order) {
    const d = net.devs[id];
    if (!swKinds.has(d.kind)) continue;
    S.lp[id] = {};
    S.memberLp[id] = {};
    for (const g of Object.keys(S.ec[id])) {
      const r = S.ec[id][g];
      const pi = d.cfg.ifaces[r.po];
      if (!pi) continue;
      const members = Object.keys(r.members).filter((p) => r.members[p] === 'P');
      const lp = { dev: id, name: r.po, members, up: r.up, cfg: pi, speed: 0, speeds: [] };
      for (const m of members) { lp.speeds.push(S.phys[id][m].speed); S.memberLp[id][m] = r.po; }
      lp.speed = lp.speeds.reduce((a, b) => a + b, 0);
      S.lp[id][r.po] = lp;
    }
    for (const p of MODELS[d.model].ports) {
      if (S.memberLp[id][p]) continue;
      const i = d.cfg.ifaces[p];
      let fl = null;
      if (i.cg) { const r = S.ec[id][i.cg.id]; fl = r ? r.members[p] : null; }
      const lp = { dev: id, name: p, members: [p], up: S.phys[id][p].up && (!i.cg || fl === 'I'), cfg: i, speed: S.phys[id][p].speed, speeds: [S.phys[id][p].speed] };
      S.lp[id][p] = lp;
      S.memberLp[id][p] = p;
    }
  }
  // peers
  for (const id of Object.keys(S.lp)) {
    for (const lp of Object.values(S.lp[id])) {
      lp.peer = null;
      lp.remote = null;
      if (!lp.up) continue;
      const m = lp.members[0];
      const peer = S.phys[id][m].peer;
      if (!peer) continue;
      lp.remote = peer;
      if (S.lp[peer.dev]) { const rn = S.memberLp[peer.dev][peer.ifn]; if (rn && S.lp[peer.dev][rn] && S.lp[peer.dev][rn].up) lp.peer = S.lp[peer.dev][rn]; }
    }
  }
}
// ---------------------------------------------------------------- DTP
function dtp(net, S) {
  for (const id of Object.keys(S.lp)) {
    const d = net.devs[id];
    for (const lp of Object.values(S.lp[id])) {
      const i = lp.cfg;
      if (i.sw === false) { lp.oper = 'routed'; continue; }
      if (!lp.up) { lp.oper = 'down'; continue; }
      if (i.mode === 'access') lp.oper = 'access';
      else if (i.mode === 'trunk') lp.oper = 'trunk';
      else {
        const p = lp.peer;
        let tr = false;
        if (p && p.cfg.sw !== false && !p.cfg.noneg && !i.noneg) {
          const pd = net.devs[p.dev];
          const dA = d.vdb.vtp.domain, dB = pd.vdb.vtp.domain;
          const domOk = !dA || !dB || dA === dB;
          const R = p.cfg.mode;
          if (domOk) {
            if (i.mode === 'dynamic desirable') tr = R === 'trunk' || R === 'dynamic desirable' || R === 'dynamic auto';
            else tr = R === 'trunk' || R === 'dynamic desirable';
          }
          lp.domMismatch = !domOk;
        }
        lp.oper = tr ? 'trunk' : 'access';
      }
      lp.dtpNeg = i.mode !== 'access' && !i.noneg;
    }
  }
}
// ---------------------------------------------------------------- VTP
function vtp(net, S) {
  const sws = Object.keys(S.lp).filter((id) => net.devs[id].vdb);
  const trunkNbrs = (id) => {
    const out = [];
    for (const lp of Object.values(S.lp[id])) if (lp.oper === 'trunk' && lp.peer && lp.peer.oper === 'trunk') out.push(lp.peer.dev);
    return out;
  };
  // learn domain names (null-domain switches in server/client mode)
  for (let k = 0; k < sws.length; k++) {
    let changed = false;
    for (const id of sws) {
      const v = net.devs[id].vdb.vtp;
      if (v.domain || v.mode === 'transparent' || v.mode === 'off') continue;
      for (const n of trunkNbrs(id)) {
        const nv = net.devs[n].vdb.vtp;
        if (nv.domain && (nv.mode === 'server' || nv.mode === 'client')) {
          v.domain = nv.domain; v.learned = true; changed = true;
          net.emit(id, `%SW_VLAN-6-VTP_DOMAIN_NAME_CHG: VTP domain name changed to ${nv.domain}.`, { sev: 6 });
          break;
        }
      }
    }
    if (!changed) break;
  }
  // components of server/client switches (transparent switches relay)
  const seen = new Set();
  for (const id of sws) {
    const v0 = net.devs[id].vdb.vtp;
    if (seen.has(id) || !(v0.mode === 'server' || v0.mode === 'client') || !v0.domain) continue;
    const comp = [];
    const stack = [id];
    const vis = new Set([id]);
    while (stack.length) {
      const x = stack.pop();
      const vx = net.devs[x].vdb.vtp;
      if ((vx.mode === 'server' || vx.mode === 'client') && vx.domain === v0.domain && vx.pw === v0.pw) { comp.push(x); seen.add(x); }
      else if (vx.mode !== 'transparent') continue;
      for (const n of trunkNbrs(x)) if (!vis.has(n)) { vis.add(n); stack.push(n); }
    }
    let best = comp[0];
    for (const x of comp) if (net.devs[x].vdb.vtp.rev > net.devs[best].vdb.vtp.rev) best = x;
    const bv = net.devs[best].vdb;
    for (const x of comp) {
      const xv = net.devs[x].vdb;
      if (x === best || xv.vtp.rev >= bv.vtp.rev) continue;
      xv.vlans = JSON.parse(JSON.stringify(bv.vlans));
      xv.vtp.rev = bv.vtp.rev;
      xv.vtp.updater = bv.vtp.updater;
      xv.vtp.ver = Math.max(xv.vtp.ver, bv.vtp.ver);
    }
  }
}
// allowed ∩ existing VLANs per trunk; access VLAN activity
function trunkVlans(net, S) {
  for (const id of Object.keys(S.lp)) {
    const act = S.vlansActive[id];
    for (const lp of Object.values(S.lp[id])) {
      const i = lp.cfg;
      lp.native = i.native || 1;
      lp.acc = i.acc || 1;
      if (lp.oper === 'trunk') {
        const allowed = i.allowed == null ? null : new Set(parseList(i.allowed, 1, 4094) || []);
        lp.allowedCfg = allowed;
        lp.active = [...act].filter((v) => v < 1002 && (!allowed || allowed.has(v))).sort((a, b) => a - b);
      } else if (lp.oper === 'access') { lp.active = act.has(lp.acc) ? [lp.acc] : []; lp.accInactive = !act.has(lp.acc); } else lp.active = [];
    }
  }
}
// ---------------------------------------------------------------- guards (err-disable side effects)
function guards(net, S) {
  let changed = false;
  for (const id of Object.keys(S.lp)) {
    const d = net.devs[id];
    for (const g of Object.keys(S.ec[id] || {})) {
      const r = S.ec[id][g];
      if (r.misconfig) {
        for (const p of Object.keys(r.members)) if (!d.rt.errdis[p] && S.phys[id][p].up !== false) { d.rt.errdis[p] = 'channel-misconfig'; changed = true; }
        if (changed) net.emit(id, `%PM-4-ERR_DISABLE: channel-misconfig (STP) error detected on ${r.po}, putting ${Object.keys(r.members).map((p) => p.replace('FastEthernet', 'Fa').replace('GigabitEthernet', 'Gi')).join(', ')} in err-disable state`, { sev: 4 });
      }
    }
    for (const lp of Object.values(S.lp[id])) {
      if (!lp.up || lp.oper === 'routed') continue;
      const i = lp.cfg;
      const pf = portfastOn(d, lp);
      const bg = i.stp.bg === true || (i.stp.bg !== false && d.cfg.stp.bgDefault && pf);
      if (!bg) continue;
      const peer = lp.remote && net.devs[lp.remote.dev];
      if (!peer || !swKinds.has(peer.kind)) continue;
      const rp = peer.cfg.ifaces[lp.remote.ifn];
      if (rp.sw === false || rp.stp.bf === true) continue;
      for (const m of lp.members) d.rt.errdis[m] = 'bpduguard';
      net.emit(id, `%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port ${lp.name} with BPDU Guard enabled. Disabling port.`, { sev: 2 });
      net.emit(id, `%PM-4-ERR_DISABLE: bpduguard error detected on ${shortName(lp.name)}, putting ${shortName(lp.name)} in err-disable state`, { sev: 4 });
      changed = true;
    }
  }
  return changed;
}
const shortName = (n) => n.replace('FastEthernet', 'Fa').replace('GigabitEthernet', 'Gi').replace('Port-channel', 'Po');
// whether PortFast is on for a port: its own setting, else the global default
export function portfastOn(d, lp) {
  const s = lp.cfg.stp || {};
  if (s.pf === 'disable') return false;
  if (s.pf === 'trunk') return true;
  if (lp.oper !== 'access') return false;
  return s.pf === 'edge' || s.pf === true || !!d.cfg.stp.pfDefault;
}
// ---------------------------------------------------------------- STP
const bidCmp = (a, b) => (a.prio - b.prio) || (a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0);
// the STP cost of a port in a VLAN: the configured cost, else the cost of its speed
function stpPortCost(d, lp, v) {
  const s = lp.cfg.stp || {};
  if (s.vcost && s.vcost[v] != null) return s.vcost[v];
  if (s.cost != null) return s.cost;
  const method = d.cfg.stp.pathcost;
  if (ifType(lp.name) === 'Port-channel') return ecCost(lp.speeds.length ? lp.speeds : [lp.speed], method);
  return method === 'long' ? Math.round(20000000 / lp.speed) : stpCostShort(lp.speed);
}
// the STP port ID: port priority, then port number
function portId(d, lp, v) {
  const s = lp.cfg.stp || {};
  const pr = s.vprio && s.vprio[v] != null ? s.vprio[v] : s.prio != null ? s.prio : 128;
  return { pr, num: portIndex(d.model, lp.name) };
}
const pidCmp = (a, b) => (a.pr - b.pr) || (a.num - b.num);
// the priority a switch uses in a VLAN: the configured priority plus the VLAN number (extended system ID)
function bridgePrio(d, v) { const p = d.cfg.stp.prio[v]; return (p == null ? 32768 : p) + v; }
// Spanning tree for every VLAN: elects the root bridge and gives every port a role and a state
function stp(net, S) {
  S.stp = {};
  const nodes = {};
  const key = (id, v) => id + '#' + v;
  const getNode = (id, v) => {
    const k = key(id, v);
    if (!nodes[k]) { const d = net.devs[id]; nodes[k] = { k, id, v, bid: { prio: bridgePrio(d, v), mac: d.bridgeMac }, ports: [] }; }
    return nodes[k];
  };
  // ports per node
  for (const id of Object.keys(S.lp)) {
    const d = net.devs[id];
    for (const lp of Object.values(S.lp[id])) {
      if (!lp.up || (lp.oper !== 'access' && lp.oper !== 'trunk')) continue;
      for (const v of lp.active) {
        const n = getNode(id, v);
        n.ports.push({ lp, v, cost: stpPortCost(d, lp, v), pid: portId(d, lp, v), far: null, incon: null, edge: false });
      }
    }
  }
  // far sides
  for (const n of Object.values(nodes)) {
    for (const p of n.ports) {
      const lp = p.lp, pe = lp.peer;
      if (pe && pe.cfg.sw !== false && (pe.oper === 'access' || pe.oper === 'trunk')) {
        if (lp.oper === 'trunk' && pe.oper === 'trunk') {
          if (lp.native !== pe.native && (p.v === lp.native || p.v === pe.native)) { p.incon = 'PVID_Inc'; continue; }
          if (pe.active.includes(p.v)) p.far = { k: key(pe.dev, p.v), lp: pe };
        } else if (lp.oper === 'access' && pe.oper === 'access') {
          if (pe.active.length) p.far = { k: key(pe.dev, pe.acc), lp: pe };
        } else p.incon = lp.oper === 'access' ? 'TYPE_Inc' : 'PVID_Inc';
      }
    }
  }
  // resolve far port records
  for (const n of Object.values(nodes)) for (const p of n.ports) if (p.far) {
    const fn = nodes[p.far.k];
    p.farPort = fn ? fn.ports.find((q) => q.lp === p.far.lp) : null;
    if (!p.farPort) p.far = null;
  }
  // components
  const comp = {};
  let cid = 0;
  for (const n of Object.values(nodes)) {
    if (comp[n.k] != null) continue;
    const st = [n.k];
    comp[n.k] = cid;
    while (st.length) {
      const x = nodes[st.pop()];
      for (const p of x.ports) if (p.far && !p.rgBlock && comp[p.far.k] == null) { comp[p.far.k] = cid; st.push(p.far.k); }
    }
    cid++;
  }
  const solve = (members) => {
    let root = members[0];
    for (const m of members) if (bidCmp(m.bid, root.bid) < 0) root = m;
    const dist = {};
    for (const m of members) dist[m.k] = Infinity;
    dist[root.k] = 0;
    const done = new Set();
    for (;;) {
      let x = null;
      for (const m of members) if (!done.has(m.k) && dist[m.k] < Infinity && (!x || dist[m.k] < dist[x.k] || (dist[m.k] === dist[x.k] && bidCmp(m.bid, x.bid) < 0))) x = m;
      if (!x) break;
      done.add(x.k);
      for (const p of x.ports) {
        if (!p.far || p.rgBlock || !p.farPort || p.farPort.rgBlock) continue;
        const y = p.far.k;
        const c = dist[x.k] + p.farPort.cost;
        if (c < dist[y]) dist[y] = c;
      }
    }
    for (const m of members) {
      m.root = root;
      m.cost = dist[m.k];
      m.rootPort = null;
      if (m === root || m.cost === Infinity) continue;
      let best = null, bestKey = null;
      for (const p of m.ports) {
        if (!p.far || p.rgBlock || !p.farPort || p.farPort.rgBlock) continue;
        const x = nodes[p.far.k];
        const kk = [dist[x.k] + p.cost, x.bid, p.farPort.pid, p.pid];
        if (!best || kk[0] < bestKey[0] || (kk[0] === bestKey[0] && (bidCmp(kk[1], bestKey[1]) < 0 || (bidCmp(kk[1], bestKey[1]) === 0 && (pidCmp(kk[2], bestKey[2]) < 0 || (pidCmp(kk[2], bestKey[2]) === 0 && pidCmp(kk[3], bestKey[3]) < 0)))))) { best = p; bestKey = kk; }
      }
      m.rootPort = best;
    }
    for (const m of members) {
      for (const p of m.ports) {
        if (p.incon) { p.role = 'Desg'; p.state = 'BKN'; continue; }
        if (p.rgBlock) { p.role = 'Desg'; p.state = 'BKN'; p.incon = 'ROOT_Inc'; continue; }
        if (!p.far) { p.role = 'Desg'; p.state = 'FWD'; continue; }
        if (m.rootPort === p) { p.role = 'Root'; p.state = 'FWD'; continue; }
        const x = nodes[p.far.k];
        const mine = [m.cost, m.bid, p.pid], theirs = [x.cost, x.bid, p.farPort.pid];
        const better = mine[0] < theirs[0] || (mine[0] === theirs[0] && (bidCmp(mine[1], theirs[1]) < 0 || (bidCmp(mine[1], theirs[1]) === 0 && pidCmp(mine[2], theirs[2]) < 0)));
        if (better) { p.role = 'Desg'; p.state = 'FWD'; } else { p.role = x === m ? 'Back' : 'Altn'; p.state = 'BLK'; }
      }
    }
  };
  const groups = {};
  for (const n of Object.values(nodes)) (groups[comp[n.k]] = groups[comp[n.k]] || []).push(n);
  const rgNow = {};
  net.mem.rgb = net.mem.rgb || {};
  for (const g of Object.values(groups)) {
    for (let it = 0; it < 6; it++) {
      solve(g);
      // root guard: a guarded port that would be root/alternate (receives superior BPDUs) goes root-inconsistent
      let again = false;
      for (const m of g) for (const p of m.ports) {
        if ((p.role === 'Root' || p.role === 'Altn') && p.lp.cfg.stp && p.lp.cfg.stp.guard === 'root' && !p.rgBlock) {
          p.rgBlock = true; again = true;
          const rk = m.id + '|' + p.lp.name + '|' + m.v;
          rgNow[rk] = true;
          if (!net.mem.rgb[rk]) net.emit(m.id, `%SPANTREE-2-ROOTGUARD_BLOCK: Root guard blocking port ${p.lp.name} on VLAN${String(m.v).padStart(4, '0')}.`, { sev: 2 });
        }
      }
      if (!again) break;
    }
  }
  for (const rk of Object.keys(net.mem.rgb)) if (!rgNow[rk]) { const [id, pn, v] = rk.split('|'); net.emit(id, `%SPANTREE-2-ROOTGUARD_UNBLOCK: Root guard unblocking port ${pn} on VLAN${String(v).padStart(4, '0')}.`, { sev: 2 }); }
  net.mem.rgb = rgNow;
  // edge flags and output
  for (const n of Object.values(nodes)) {
    const d = net.devs[n.id];
    S.stp[n.id] = S.stp[n.id] || {};
    const ports = {};
    for (const p of n.ports) {
      const pf = portfastOn(d, p.lp);
      const nbrSwitch = p.lp.peer && p.lp.peer.cfg.sw !== false;
      p.edge = pf && !nbrSwitch;
      ports[p.lp.name] = { role: p.role, state: p.state, cost: p.cost, pid: p.pid, edge: p.edge, incon: p.incon, far: p.far ? p.far.k : null };
    }
    S.stp[n.id][n.v] = {
      bid: n.bid, root: n.root ? n.root.bid : n.bid, rootDev: n.root ? n.root.id : n.id, rootCost: n.cost === Infinity ? 0 : n.cost,
      rootPort: n.rootPort ? n.rootPort.lp.name : null, isRoot: !n.root || n.root === n, ports,
    };
  }
  S.stpNodes = nodes;
}
// whether a port forwards frames in a VLAN
function stpFwd(S, id, lpName, v) {
  const inst = S.stp[id] && S.stp[id][v];
  if (!inst) return false;
  const p = inst.ports[lpName];
  return !!p && p.state === 'FWD';
}
// ---------------------------------------------------------------- broadcast domains
// union-find: puts items into sets and merges sets, used to group interfaces into broadcast domains
class UF {
  constructor() { this.p = {}; }
  find(x) { if (this.p[x] === undefined) this.p[x] = x; while (this.p[x] !== x) { this.p[x] = this.p[this.p[x]]; x = this.p[x]; } return x; }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p[ra] = rb; }
}
// endpoints of a non-switch port: { untagged: epKey|null, tagged: {vlan: epKey} }
function hostSide(net, devId, ifn) {
  const d = net.devs[devId];
  const out = { untagged: null, tagged: {} };
  if (d.isHost) { out.untagged = 'E:' + devId + '|' + ifn; return out; }
  const i = d.cfg.ifaces[ifn];
  if (d.kind === 'router' || i.sw === false) {
    out.untagged = 'E:' + devId + '|' + ifn;
    for (const n of Object.keys(d.cfg.ifaces)) {
      if (!n.startsWith(ifn + '.')) continue;
      const s = d.cfg.ifaces[n];
      if (!s.enc || s.shut) continue;
      if (s.enc.native) out.untagged = 'E:' + devId + '|' + n;
      else out.tagged[s.enc.vlan] = 'E:' + devId + '|' + n;
    }
  }
  return out;
}
// Layer 2 segments: the interfaces and switch VLANs that share one broadcast domain
function segments(net, S) {
  const uf = new UF();
  const adj = {};
  const add = (a, b, info) => { uf.union(a, b); (adj[a] = adj[a] || []).push({ to: b, ...info }); (adj[b] = adj[b] || []).push({ to: a, ...swapInfo(info) }); };
  const swapInfo = (i) => ({ myPort: i.theirPort, theirPort: i.myPort, myDev: i.theirDev, theirDev: i.myDev });
  const N = (id, v) => 'N:' + id + '#' + v;
  const done = new Set();
  // switch side
  for (const id of Object.keys(S.lp)) {
    const d = net.devs[id];
    for (const lp of Object.values(S.lp[id])) {
      if (!lp.up) continue;
      if (lp.oper === 'routed') continue;
      const pe = lp.peer;
      if (pe && pe.cfg.sw !== false) {
        // switch to switch
        const k = [id + '|' + lp.name, pe.dev + '|' + pe.name].sort().join('~');
        if (done.has(k)) continue;
        done.add(k);
        for (const v of lp.active) {
          if (!stpFwd(S, id, lp.name, v)) continue;
          const inst = S.stp[id][v];
          const far = inst.ports[lp.name].far;
          if (!far) continue;
          const [fid, fv] = far.split('#');
          if (!stpFwd(S, fid, pe.name, +fv)) continue;
          add(N(id, v), N(fid, +fv), { myDev: id, myPort: lp.name, theirDev: fid, theirPort: pe.name });
        }
        continue;
      }
      // switch to host / router / routed port
      const rem = lp.remote;
      if (!rem) continue;
      const hs = hostSide(net, rem.dev, rem.ifn);
      if (lp.oper === 'access') {
        if (hs.untagged && lp.active.length && stpFwd(S, id, lp.name, lp.acc)) add(N(id, lp.acc), hs.untagged, { myDev: id, myPort: lp.name, theirDev: rem.dev, theirPort: null });
      } else if (lp.oper === 'trunk') {
        if (hs.untagged && lp.active.includes(lp.native) && stpFwd(S, id, lp.name, lp.native)) add(N(id, lp.native), hs.untagged, { myDev: id, myPort: lp.name, theirDev: rem.dev, theirPort: null });
        for (const v of Object.keys(hs.tagged)) if (+v !== lp.native && lp.active.includes(+v) && stpFwd(S, id, lp.name, +v)) add(N(id, +v), hs.tagged[v], { myDev: id, myPort: lp.name, theirDev: rem.dev, theirPort: null });
      }
    }
    // SVIs
    for (const n of Object.keys(d.cfg.ifaces)) {
      if (ifType(n) !== 'Vlan') continue;
      const v = +ifNum(n);
      if (d.cfg.ifaces[n].shut) continue;
      uf.find('E:' + id + '|' + n);
      if (S.stp[id] && S.stp[id][v]) add('E:' + id + '|' + n, N(id, v), { myDev: id, myPort: null, theirDev: id, theirPort: null, svi: true });
    }
  }
  // non-switch to non-switch (and routed switch ports)
  for (const L of net.links) {
    const A = L.a, B = L.b;
    const da = net.devs[A.dev], db = net.devs[B.dev];
    const isL2port = (d, e) => S.lp[d.id] && S.memberLp[d.id][e.ifn] && S.lp[d.id][S.memberLp[d.id][e.ifn]] && S.lp[d.id][S.memberLp[d.id][e.ifn]].oper !== 'routed';
    if (isL2port(da, A) || isL2port(db, B)) continue;
    if (!S.phys[A.dev][A.ifn].up) continue;
    // routed switch ports that are bundled in an L3 port-channel use the Po as endpoint
    const epOf = (d, e) => {
      if (S.memberLp[d.id] && S.memberLp[d.id][e.ifn] && S.memberLp[d.id][e.ifn] !== e.ifn) return { untagged: 'E:' + d.id + '|' + S.memberLp[d.id][e.ifn], tagged: {} };
      return hostSide(net, d.id, e.ifn);
    };
    const ha = epOf(da, A), hb = epOf(db, B);
    if (ha.untagged && hb.untagged) add(ha.untagged, hb.untagged, { myDev: A.dev, myPort: null, theirDev: B.dev, theirPort: null });
    for (const v of Object.keys(ha.tagged)) if (hb.tagged[v]) add(ha.tagged[v], hb.tagged[v], { myDev: A.dev, myPort: null, theirDev: B.dev, theirPort: null });
  }
  // every L3 endpoint gets a key even if isolated
  for (const id of net.order) {
    const d = net.devs[id];
    if (d.isHost) { uf.find('E:' + id + '|FastEthernet0'); continue; }
    for (const n of Object.keys(d.cfg.ifaces)) {
      const i = d.cfg.ifaces[n];
      if (d.kind === 'router' || i.sw === false || ['Vlan', 'Loopback'].includes(ifType(n))) uf.find('E:' + id + '|' + n);
    }
  }
  const segOf = {};
  const segs = {};
  for (const k of Object.keys(uf.p)) { const r = uf.find(k); segOf[k] = r; (segs[r] = segs[r] || []).push(k); }
  S.segOf = segOf;
  S.segs = segs;
  S.l2adj = adj;
}
// the Layer 2 segment of an interface, or null
function segKey(S, dev, ifn) { return S.segOf['E:' + dev + '|' + ifn] || null; }
// L2 path between two keys inside a segment (BFS). Returns list of adjacency hops.
export function l2path(S, from, to) {
  if (from === to) return [];
  const prev = { [from]: null };
  const q = [from];
  while (q.length) {
    const x = q.shift();
    for (const e of S.l2adj[x] || []) {
      if (prev[e.to] !== undefined) continue;
      if (e.to.startsWith('E:') && e.to !== to) continue;
      prev[e.to] = { from: x, e };
      if (e.to === to) { const hops = []; let c = to; while (prev[c]) { hops.unshift(prev[c]); c = prev[c].from; } return hops; }
      q.push(e.to);
    }
  }
  return null;
}
// ---------------------------------------------------------------- L3 interfaces
export function ifBw(d, n, S) {
  const i = d.cfg.ifaces[n];
  if (i && i.bw) return i.bw;
  const t = ifType(isSub(n) ? parentOf(n) : n);
  if (t === 'Loopback') return 8000000;
  if (t === 'Port-channel' && S && S.lp[d.id] && S.lp[d.id][n]) return Math.max(1, S.lp[d.id][n].speed) * 1000;
  if (t === 'Vlan') return 1000000;
  const ph = S && S.phys[d.id] && S.phys[d.id][isSub(n) ? parentOf(n) : n];
  if (ph && ph.up) return ph.speed * 1000;
  return (IFT[t] ? IFT[t].speed : 1000) * 1000;
}
// the status of every interface (up, down, administratively down) and the IP addresses in use
function l3ifaces(net, S) {
  S.ifst = {};
  S.l3 = {};
  S.ipOwners = {};
  S.v6 = {};
  for (const id of net.order) {
    const d = net.devs[id];
    const st = (S.ifst[id] = {});
    const l3 = (S.l3[id] = []);
    S.v6[id] = [];
    if (d.isHost) {
      const ph = S.phys[id].FastEthernet0;
      st.FastEthernet0 = { link: ph.up ? 'up' : 'down', proto: ph.up ? 'up' : 'down' };
      const ip = d.cfg.dhcp ? (d.rt.lease && d.rt.lease.ip) : d.cfg.ip;
      const mask = d.cfg.dhcp ? (d.rt.lease && d.rt.lease.mask) : d.cfg.mask;
      if (ip && mask) l3.push({ ifn: 'FastEthernet0', ip, mask, len: maskLen(mask), up: ph.up, mac: d.macOf('FastEthernet0'), seg: segKey(S, id, 'FastEthernet0') });
      if (d.cfg.v6 || ph.up) hostV6(d, S, ph.up);
      continue;
    }
    for (const n of Object.keys(d.cfg.ifaces)) {
      const i = d.cfg.ifaces[n];
      const t = ifType(n);
      let link = 'down', proto = 'down';
      if (i.shut) link = 'admin';
      else if (d.rt.errdis[n]) link = 'err';
      else if (t === 'Loopback') { link = 'up'; proto = 'up'; }
      else if (t === 'Vlan') {
        link = 'up';
        const v = +ifNum(n);
        const inst = S.stp[id] && S.stp[id][v];
        const anyFwd = inst && Object.values(inst.ports).some((p) => p.state === 'FWD');
        proto = anyFwd && S.vlansActive[id] && S.vlansActive[id].has(v) ? 'up' : 'down';
      } else if (t === 'Port-channel') { const r = S.ec[id] && S.ec[id][ifNum(n)]; link = r && r.up ? 'up' : 'down'; proto = link; } else if (isSub(n)) {
        const pst = st[parentOf(n)] || physSt(S, id, parentOf(n), d);
        link = pst.link === 'admin' ? 'down' : pst.link;
        proto = pst.proto;
        if (pst.link === 'admin') { link = 'down'; proto = 'down'; }
      } else {
        const ph = S.phys[id][n];
        if (ph) {
          if (ph.why === 'err') link = 'err';
          else if (ph.up) {
            link = 'up';
            proto = 'up';
            if (i.cg) { const r = S.ec[id][i.cg.id]; const fl = r ? r.members[n] : null; if (fl === 's' || fl === 'D') proto = 'down'; }
          }
        }
      }
      st[n] = { link, proto };
    }
    // subinterfaces need the parent computed first
    for (const n of Object.keys(d.cfg.ifaces)) if (isSub(n)) {
      const pst = st[parentOf(n)];
      const i = d.cfg.ifaces[n];
      if (i.shut) st[n] = { link: 'admin', proto: 'down' };
      else st[n] = { link: pst.link === 'admin' ? 'down' : pst.link, proto: pst.link === 'up' ? pst.proto : 'down' };
    }
    for (const n of Object.keys(d.cfg.ifaces)) {
      const i = d.cfg.ifaces[n];
      // an address leased by DHCP (`ip address dhcp`) counts like a configured one
      const ls = i.ipDhcp && d.rt.dhcpIf && d.rt.dhcpIf[n];
      const ipc = i.ip || (ls && ls.ip ? { addr: ls.ip, mask: ls.mask } : null);
      if (!ipc && !(i.v6 && i.v6.length) && !i.v6en && !i.v6auto) continue;
      if (d.kind !== 'router' && i.sw !== false && !['Vlan', 'Loopback', 'Port-channel'].includes(ifType(n)) && i.sw !== undefined) continue;
      if (ifType(n) === 'Port-channel' && i.sw !== false) continue;
      const up = st[n].link === 'up' && st[n].proto === 'up';
      if (ipc) {
        l3.push({ ifn: n, ip: ipc.addr, mask: ipc.mask, len: maskLen(ipc.mask), up, mac: d.macOf(n), seg: segKey(S, id, n), dhcp: !i.ip });
        for (const s of i.sec || []) l3.push({ ifn: n, ip: s.addr, mask: s.mask, len: maskLen(s.mask), up, mac: d.macOf(n), seg: segKey(S, id, n), sec: true });
      }
      routerV6(d, S, n, i, up);
    }
  }
  // owners per segment (for ARP)
  for (const id of net.order) for (const e of S.l3[id]) {
    if (!e.up || !e.seg) continue;
    const o = (S.ipOwners[e.seg] = S.ipOwners[e.seg] || {});
    (o[e.ip] = o[e.ip] || []).push({ dev: id, ifn: e.ifn, mac: e.mac });
  }
  // NAT: routers answer ARP for inside-global addresses that sit in an outside interface subnet
  for (const id of net.order) {
    const d = net.devs[id];
    if (d.kind !== 'router' || !d.cfg.nat) continue;
    const globals = d.cfg.nat.statics.map((s) => s.global);
    for (const p of Object.values(d.cfg.nat.pools)) for (let x = ip2n(p.start); x <= ip2n(p.end) && x - ip2n(p.start) < 256; x++) globals.push(n2ip(x));
    for (const e of S.l3[id]) {
      if (!e.up || !e.seg || d.cfg.ifaces[e.ifn].nat !== 'outside') continue;
      const o = (S.ipOwners[e.seg] = S.ipOwners[e.seg] || {});
      for (const g of globals) if (g !== e.ip && netN(ip2n(g), e.len) === netN(ip2n(e.ip), e.len) && !o[g]) o[g] = [{ dev: id, ifn: e.ifn, mac: e.mac, alias: true }];
    }
  }
}
// the Layer 1 status of one interface: up, down, administratively down or err-disabled
function physSt(S, id, n, d) {
  const ph = S.phys[id][n];
  const i = d.cfg.ifaces[n];
  if (!ph) return { link: 'down', proto: 'down' };
  if (i.shut) return { link: 'admin', proto: 'down' };
  return ph.up ? { link: 'up', proto: 'up' } : { link: 'down', proto: 'down' };
}
// the IPv6 addresses of a router interface: link-local, global, EUI-64 and autoconfigured
function routerV6(d, S, n, i, up) {
  const list = S.v6[d.id];
  const hasV6 = (i.v6 && i.v6.length) || i.v6en || i.v6auto;
  if (!hasV6) return;
  const mac = d.macOf(n);
  const ll = i.v6ll ? v6parse(i.v6ll) : linkLocal(mac);
  list.push({ ifn: n, g: ll, len: 64, ll: true, up, seg: segKey(S, d.id, n), mac });
  for (const a of i.v6 || []) {
    const p = v6parse(a.addr);
    if (!p) continue;
    let g = p;
    if (a.eui) { const id = eui64(mac); g = [...v6net(p, 64).slice(0, 4), ...id]; }
    list.push({ ifn: n, g, len: a.len, up, seg: segKey(S, d.id, n), mac, eui: a.eui });
  }
  if (i.v6auto) {
    // SLAAC from a router advertising a /64 on this segment
    const seg = segKey(S, d.id, n);
    i._slaac = seg;
  }
}
// the IPv6 addresses of a PC: link-local, and static or SLAAC
function hostV6(d, S, up) {
  const list = S.v6[d.id];
  const mac = d.macOf('FastEthernet0');
  const seg = segKey(S, d.id, 'FastEthernet0');
  list.push({ ifn: 'FastEthernet0', g: linkLocal(mac), len: 64, ll: true, up, seg, mac });
  if (d.cfg.v6 && d.cfg.v6mode === 'static') {
    const g = v6parse(d.cfg.v6);
    if (g) list.push({ ifn: 'FastEthernet0', g, len: d.cfg.v6len || 64, up, seg, mac });
  }
}
// SLAAC needs routers' v6 data, done lazily by callers
export function slaacFor(net, S, devId) {
  const d = net.devs[devId];
  const seg = segKey(S, devId, 'FastEthernet0');
  if (!seg) return null;
  for (const id of net.order) {
    const r = net.devs[id];
    if (r.isHost || !r.cfg.ipv6Routing) continue;
    for (const e of S.v6[id]) {
      if (e.ll || !e.up || e.seg !== seg || e.len !== 64) continue;
      const id64 = eui64(d.macOf('FastEthernet0'));
      const g = [...v6net(e.g, 64).slice(0, 4), ...id64];
      const llr = S.v6[id].find((x) => x.ll && x.ifn === e.ifn);
      return { g, len: 64, gw: llr ? llr.g : null, router: id };
    }
  }
  return null;
}
// ---------------------------------------------------------------- OSPF
function ospfIfCost(d, n, S, proc) {
  const i = d.cfg.ifaces[n];
  if (i.ospf && i.ospf.cost != null) return i.ospf.cost;
  const ref = (proc && proc.refbw ? proc.refbw : 100) * 1000;
  return Math.max(1, Math.floor(ref / ifBw(d, n, S)));
}
// the OSPF network type of an interface: point-to-point or broadcast
function ospfNetType(d, n) {
  const i = d.cfg.ifaces[n];
  if (i.ospf && i.ospf.net) return i.ospf.net;
  return ifType(n) === 'Loopback' ? 'loopback' : 'broadcast';
}
// the OSPF area an interface runs in for a process (from `ip ospf ... area` or a network statement), or null
function ospfEnabled(d, n, i, pid, proc) {
  if (!i.ip) return null;
  if (i.ospf && i.ospf.pid != null) return i.ospf.pid === +pid ? { area: i.ospf.area, how: 'if' } : null;
  const ipn = ip2n(i.ip.addr);
  let best = null;
  for (const ns of proc.networks || []) {
    const wc = ip2n(ns.wc), a = ip2n(ns.addr);
    if (wcMatch(ipn, a, wc)) { const bits = pop32(wc); if (!best || bits < best.bits) best = { area: ns.area, bits, how: 'net' }; }
  }
  return best;
}
const pop32 = (n) => { let c = 0; n >>>= 0; while (n) { c += n & 1; n >>>= 1; } return c; };
// whether an OSPF process keeps an interface passive (no hellos)
export function isPassive(proc, n) { if (proc.passiveDefault) return !(proc.nonPassive || []).includes(n); return (proc.passive || []).includes(n); }
// the OSPF router ID: the configured one, else the highest loopback address, else the highest interface address
function chooseRid(d, S, proc) {
  if (proc.rid) return proc.rid;
  let best = null;
  const st = S.ifst[d.id];
  for (const n of Object.keys(d.cfg.ifaces)) {
    const i = d.cfg.ifaces[n];
    if (ifType(n) !== 'Loopback' || !i.ip || st[n].link !== 'up') continue;
    if (!best || ip2n(i.ip.addr) > ip2n(best)) best = i.ip.addr;
  }
  if (best) return best;
  for (const n of Object.keys(d.cfg.ifaces)) {
    const i = d.cfg.ifaces[n];
    if (!i.ip || st[n].link !== 'up' || st[n].proto !== 'up') continue;
    if (!best || ip2n(i.ip.addr) > ip2n(best)) best = i.ip.addr;
  }
  return best;
}
// OSPF: neighbors and their states, DR and BDR elections, the link-state database and the routes it gives
function ospf(net, S) {
  S.ospf = {};
  const all = [];
  for (const id of net.order) {
    const d = net.devs[id];
    if (d.isHost || !d.routing) continue;
    for (const pid of Object.keys(d.cfg.ospf)) {
      const proc = d.cfg.ospf[pid];
      const mem = (d.rt.ospf[pid] = d.rt.ospf[pid] || {});
      if (!mem.rid) { const r = chooseRid(d, S, proc); if (r) mem.rid = r; else continue; }
      const P = { dev: id, pid: +pid, rid: mem.rid, proc, ifs: {}, nbrs: [] };
      for (const n of Object.keys(d.cfg.ifaces)) {
        const i = d.cfg.ifaces[n];
        const en = ospfEnabled(d, n, i, pid, proc);
        if (!en) continue;
        const st = S.ifst[id][n];
        const up = st.link === 'up' && st.proto === 'up';
        P.ifs[n] = {
          area: String(en.area), up, ip: i.ip.addr, mask: i.ip.mask, len: maskLen(i.ip.mask), cost: ospfIfCost(d, n, S, proc),
          prio: i.ospf && i.ospf.prio != null ? i.ospf.prio : 1, hello: (i.ospf && i.ospf.hello) || (ospfNetType(d, n) === 'loopback' ? 10 : 10),
          dead: (i.ospf && i.ospf.dead) || (i.ospf && i.ospf.hello ? i.ospf.hello * 4 : 40), net: ospfNetType(d, n), passive: isPassive(proc, n) || ifType(n) === 'Loopback',
          seg: segKey(S, id, n), mtu: i.mtu || 1500, how: en.how, role: null,
        };
      }
      S.ospf[id] = S.ospf[id] || {};
      S.ospf[id][pid] = P;
      all.push(P);
    }
  }
  // candidate neighbours per segment
  const bySeg = {};
  for (const P of all) for (const n of Object.keys(P.ifs)) {
    const f = P.ifs[n];
    if (!f.up || f.passive || !f.seg) continue;
    (bySeg[f.seg] = bySeg[f.seg] || []).push({ P, n, f });
  }
  const mismatch = [];
  for (const seg of Object.keys(bySeg)) {
    const list = bySeg[seg];
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const A = list[a], B = list[b];
      if (A.P.dev === B.P.dev) continue;
      const fa = A.f, fb = B.f;
      let why = null;
      if (netN(ip2n(fa.ip), fa.len) !== netN(ip2n(fb.ip), fb.len) || fa.len !== fb.len) why = 'mask';
      else if (fa.area !== fb.area) why = 'area';
      else if (fa.hello !== fb.hello || fa.dead !== fb.dead) why = 'timers';
      else if (A.P.rid === B.P.rid) why = 'rid';
      if (why) { mismatch.push({ A, B, why }); continue; }
      const p2pA = fa.net === 'point-to-point', p2pB = fb.net === 'point-to-point';
      const state = fa.mtu !== fb.mtu ? 'EXSTART' : 'FULL';
      const rec = { a: A, b: B, state, typeMismatch: p2pA !== p2pB, seg };
      A.P.nbrs.push({ rid: B.P.rid, ip: fb.ip, ifn: A.n, dev: B.P.dev, pid: B.P.pid, rec, peerIf: B.n, prio: fb.prio });
      B.P.nbrs.push({ rid: A.P.rid, ip: fa.ip, ifn: B.n, dev: A.P.dev, pid: A.P.pid, rec, peerIf: A.n, prio: fa.prio });
    }
  }
  S.ospfMismatch = mismatch;
  // DR/BDR election per broadcast segment (sticky)
  for (const P of all) for (const n of Object.keys(P.ifs)) {
    const f = P.ifs[n];
    if (!f.up) { f.role = 'DOWN'; continue; }
    if (f.net === 'loopback') { f.role = 'LOOP'; continue; }
    if (f.net === 'point-to-point') { f.role = 'P2P'; continue; }
  }
  const segKeys = new Set();
  for (const P of all) for (const n of Object.keys(P.ifs)) { const f = P.ifs[n]; if (f.up && f.net === 'broadcast' && f.seg) segKeys.add(f.seg + '\u0001' + netN(ip2n(f.ip), f.len) + '/' + f.len); }
  for (const sk of segKeys) {
    const [seg, pfx] = sk.split('\u0001');
    const parts = [];
    for (const P of all) for (const n of Object.keys(P.ifs)) {
      const f = P.ifs[n];
      if (f.up && f.net === 'broadcast' && f.seg === seg && netN(ip2n(f.ip), f.len) + '/' + f.len === pfx) parts.push({ P, n, f, key: P.dev + '|' + n });
    }
    // routers only elect together when they hear each other's hellos
    const comp = {};
    const find = (k) => { while (comp[k] !== k) k = comp[k] = comp[comp[k]]; return k; };
    for (const x of parts) comp[x.key] = x.key;
    for (const x of parts) for (const nb of x.P.nbrs) if (nb.ifn === x.n) { const y = nb.dev + '|' + nb.peerIf; if (comp[y] !== undefined) comp[find(x.key)] = find(y); }
    const groups = {};
    for (const x of parts) (groups[find(x.key)] = groups[find(x.key)] || []).push(x);
    const mem = (net.mem.dr[pfx] = net.mem.dr[pfx] || { dr: null, bdr: null });
    const glist = Object.values(groups).sort((a, b) => b.length - a.length);
    const main = glist.find((g) => g.some((x) => x.key === mem.dr || x.key === mem.bdr)) || glist[0];
    const better = (x, y) => (x.f.prio - y.f.prio) || (ip2n(x.P.rid) - ip2n(y.P.rid));
    const pickBest = (cands) => cands.reduce((m, x) => (!m || better(x, m) > 0 ? x : m), null);
    for (const g of glist) {
      const useMem = g === main;
      const elig = g.filter((x) => x.f.prio > 0);
      const have = (k) => elig.find((x) => x.key === k);
      let dr = useMem ? have(mem.dr) : null, bdr = useMem ? have(mem.bdr) : null;
      if (!dr) { if (bdr) { dr = bdr; bdr = null; } else dr = pickBest(elig); }
      if (!bdr || bdr === dr) bdr = pickBest(elig.filter((x) => x !== dr));
      if (useMem) { mem.dr = dr ? dr.key : null; mem.bdr = bdr ? bdr.key : null; }
      for (const x of g) {
        x.f.role = dr && x.key === dr.key ? 'DR' : bdr && x.key === bdr.key ? 'BDR' : 'DROTHER';
        x.f.dr = dr ? { rid: dr.P.rid, ip: dr.f.ip } : null;
        x.f.bdr = bdr ? { rid: bdr.P.rid, ip: bdr.f.ip } : null;
      }
    }
  }
  // neighbour states as seen from each side
  for (const P of all) for (const nb of P.nbrs) {
    const mine = P.ifs[nb.ifn];
    const peerP = S.ospf[nb.dev][nb.pid];
    const theirs = peerP.ifs[nb.peerIf];
    if (mine.net === 'point-to-point' || theirs.net === 'point-to-point') {
      nb.state = nb.rec.state;
      nb.role = mine.net === 'point-to-point' ? '-' : theirs.role === 'DR' ? 'DR' : theirs.role === 'BDR' ? 'BDR' : 'DROTHER';
      continue;
    }
    nb.role = theirs.role;
    if (mine.role === 'DROTHER' && theirs.role === 'DROTHER') nb.state = '2WAY';
    else nb.state = nb.rec.state;
  }
  // SPF
  for (const P of all) spf(net, S, P, all);
}
// Dijkstra's shortest path first over the routers of an area: the best OSPF route to every network
function spf(net, S, P, all) {
  const key = (Q) => Q.dev + ':' + Q.pid;
  const byKey = {};
  for (const Q of all) byKey[key(Q)] = Q;
  const myAreas = new Set(Object.values(P.ifs).map((f) => f.area));
  // edges: FULL adjacencies, plus DROTHER pairs that share a DR on a transit segment
  const edges = (Q) => {
    const out = [];
    for (const nb of Q.nbrs) {
      if (nb.rec.typeMismatch) continue;
      const mine = Q.ifs[nb.ifn];
      if (!mine.up) continue;
      let ok = nb.state === 'FULL';
      if (nb.state === '2WAY') ok = !!mine.dr;
      if (!ok) continue;
      out.push({ to: nb.dev + ':' + nb.pid, cost: mine.cost, ifn: nb.ifn, nh: nb.ip, area: mine.area });
    }
    return out;
  };
  const dist = { [key(P)]: 0 };
  const first = { [key(P)]: [] };
  const done = new Set();
  for (;;) {
    let x = null;
    for (const k of Object.keys(dist)) if (!done.has(k) && (x === null || dist[k] < dist[x])) x = k;
    if (x === null) break;
    done.add(x);
    const Q = byKey[x];
    if (!Q) continue;
    for (const e of edges(Q)) {
      if (!byKey[e.to]) continue;
      const c = dist[x] + e.cost;
      const hop = x === key(P) ? [{ nh: e.nh, ifn: e.ifn }] : first[x];
      if (dist[e.to] === undefined || c < dist[e.to]) { dist[e.to] = c; first[e.to] = hop.slice(0, 4); }
      else if (c === dist[e.to]) {
        for (const h of hop) if (!first[e.to].some((y) => y.nh === h.nh && y.ifn === h.ifn) && first[e.to].length < 4) first[e.to].push(h);
      }
    }
  }
  const routes = {};
  const mine = new Set();
  for (const f of Object.values(P.ifs)) if (f.up) mine.add(netN(ip2n(f.ip), f.len) + '/' + f.len);
  const d0 = net.devs[P.dev];
  for (const n of Object.keys(d0.cfg.ifaces)) { const i = d0.cfg.ifaces[n]; if (i.ip && S.ifst[P.dev][n].proto === 'up' && S.ifst[P.dev][n].link === 'up') mine.add(netN(ip2n(i.ip.addr), maskLen(i.ip.mask)) + '/' + maskLen(i.ip.mask)); }
  const maxp = P.proc.maxPaths || 4;
  for (const k of Object.keys(dist)) {
    if (k === key(P)) continue;
    const Q = byKey[k];
    for (const n of Object.keys(Q.ifs)) {
      const f = Q.ifs[n];
      if (!f.up) continue;
      let len = f.len;
      if (f.net === 'loopback') len = 32;
      const net0 = len === 32 && f.net === 'loopback' ? ip2n(f.ip) : netN(ip2n(f.ip), len);
      const pk = net0 + '/' + len;
      if (mine.has(pk) && len !== 32) continue;
      if (mine.has(pk)) continue;
      const cost = dist[k] + f.cost;
      const ia = !myAreas.has(f.area);
      const r = routes[pk];
      if (!r || cost < r.metric) routes[pk] = { net: net0, len, metric: cost, nhs: first[k].slice(0, maxp), code: ia ? 'O IA' : 'O' };
      else if (cost === r.metric) for (const h of first[k]) if (!r.nhs.some((y) => y.nh === h.nh) && r.nhs.length < maxp) r.nhs.push(h);
    }
    // default route origination
    const qd = net.devs[Q.dev];
    const di = Q.proc.defaultInfo;
    if (di) {
      const hasDef = di.always || (qd.rib || []).some((r) => r.len === 0 && !r.code.startsWith('O'));
      if (hasDef) {
        const r = routes['0/0'];
        const fwd = dist[k];
        if (!r || fwd < r.fwd) routes['0/0'] = { net: 0, len: 0, metric: di.metric || 1, fwd, nhs: first[k].slice(0, maxp), code: (di.type === 1 ? 'O*E1' : 'O*E2') };
      }
    }
  }
  P.routes = Object.values(routes);
  P.spfDist = dist;
}
// ---------------------------------------------------------------- HSRP
function hsrpVmac(ver, grp) {
  if (ver === 2) return '0000.0c9f.f' + grp.toString(16).padStart(3, '0');
  return '0000.0c07.ac' + grp.toString(16).padStart(2, '0');
}
// HSRP: the active and standby router of each group, with its virtual IP and MAC address
function hsrp(net, S) {
  S.hsrp = {};
  const groups = {};
  for (const id of net.order) {
    const d = net.devs[id];
    if (d.isHost) continue;
    for (const n of Object.keys(d.cfg.ifaces)) {
      const i = d.cfg.ifaces[n];
      if (!i.hsrp || !i.ip) continue;
      const st = S.ifst[id][n];
      const up = st.link === 'up' && st.proto === 'up';
      for (const g of Object.keys(i.hsrp.groups)) {
        const G = i.hsrp.groups[g];
        const rec = { dev: id, ifn: n, grp: +g, ver: i.hsrp.ver || 1, prio: G.prio ?? 100, preempt: !!G.preempt, vip: G.vip, ip: i.ip.addr, up };
        (S.hsrp[id] = S.hsrp[id] || {})[n + '|' + g] = rec;
        if (!up) { rec.state = 'Init'; continue; }
        const k = segKey(S, id, n) + '|v' + rec.ver + '|' + g;
        (groups[k] = groups[k] || []).push(rec);
      }
    }
  }
  const better = (a, b) => (a.prio - b.prio) || (ip2n(a.ip) - ip2n(b.ip));
  for (const k of Object.keys(groups)) {
    const list = groups[k];
    const vip = (list.find((r) => r.vip) || {}).vip || null;
    const mem = (net.mem.hsrp[k] = net.mem.hsrp[k] || { active: null, standby: null });
    const byKey = (key) => list.find((r) => r.dev + '|' + r.ifn === key);
    const cands = vip ? list : [];
    let act = byKey(mem.active);
    if (act && !vip) act = null;
    const best = cands.reduce((m, x) => (!m || better(x, m) > 0 ? x : m), null);
    if (!act) act = best;
    else if (best && best !== act && best.preempt && better(best, act) > 0) act = best;
    const rest = cands.filter((r) => r !== act);
    const sb = rest.reduce((m, x) => (!m || better(x, m) > 0 ? x : m), null);
    mem.active = act ? act.dev + '|' + act.ifn : null;
    mem.standby = sb ? sb.dev + '|' + sb.ifn : null;
    for (const r of list) {
      r.state = !vip ? 'Init' : r === act ? 'Active' : r === sb ? 'Standby' : 'Listen';
      r.vipLearned = vip;
      r.active = act ? { ip: act.ip, dev: act.dev } : null;
      r.standby = sb ? { ip: sb.ip, dev: sb.dev } : null;
      r.vmac = hsrpVmac(r.ver, r.grp);
      r.seg = segKey(S, r.dev, r.ifn);
      r.members = list.length;
    }
    if (act && vip) {
      const o = (S.ipOwners[act.seg] = S.ipOwners[act.seg] || {});
      (o[vip] = o[vip] || []).push({ dev: act.dev, ifn: act.ifn, mac: hsrpVmac(act.ver, act.grp), vip: true });
    }
  }
}
// ---------------------------------------------------------------- RIB
export const AD = { C: 0, L: 0, S: 1, O: 110 };
// A device's routing table: connected, local, static, OSPF and DHCP-learned default routes, the best per prefix
function rib(net, S, d) {
  const out = [];
  const st = S.ifst[d.id];
  for (const e of S.l3[d.id]) {
    if (!e.up) continue;
    out.push({ code: 'C', net: netN(ip2n(e.ip), e.len), len: e.len, ad: 0, metric: 0, nhs: [{ ifn: e.ifn }] });
    out.push({ code: 'L', net: ip2n(e.ip), len: 32, ad: 0, metric: 0, nhs: [{ ifn: e.ifn }] });
  }
  const routing = d.routing;
  const lookup = (tbl, ipn, skip) => {
    let best = null;
    for (const r of tbl) { if (r === skip) continue; if (netN(ipn, r.len) !== r.net) continue; if (!best || r.len > best.len) best = r; }
    return best;
  };
  const cands = [];
  if (routing) {
    // static routes (iterate for recursion)
    const statics = d.cfg.routes.slice();
    const placed = new Set();
    for (let pass = 0; pass < 4; pass++) {
      for (const r of statics) {
        if (placed.has(r)) continue;
        const net0 = ip2n(r.net), len = maskLen(r.mask);
        let nhs = null;
        if (r.ifn) { const s = st[r.ifn]; if (s && s.link === 'up' && s.proto === 'up') nhs = [{ ifn: r.ifn, nh: r.nh || null }]; } else if (r.nh) {
          const via = lookup(out.concat(cands.filter((c) => c.code[0] === 'S' || c.code[0] === 'O')), ip2n(r.nh));
          if (via && !(via.net === net0 && via.len === len && via.code[0] === 'S')) nhs = [{ nh: r.nh, ifn: null, rec: true }];
        }
        if (!nhs) continue;
        placed.add(r);
        cands.push({ code: len === 0 ? 'S*' : 'S', net: net0, len, ad: r.ad || 1, metric: 0, nhs, cfg: r });
      }
    }
    for (const [n, ls] of Object.entries(d.rt.dhcpIf || {})) {
      const i = d.cfg.ifaces[n];
      if (!ls || !ls.gw || !i || !i.ipDhcp || !st[n] || st[n].link !== 'up' || st[n].proto !== 'up') continue;
      cands.push({ code: 'S*', net: 0, len: 0, ad: 254, metric: 0, nhs: [{ nh: ls.gw, ifn: null, rec: true }], dhcp: true });
    }
    for (const pid of Object.keys((S.ospf && S.ospf[d.id]) || {})) {
      const P = S.ospf[d.id][pid];
      for (const r of P.routes || []) cands.push({ code: r.code, net: r.net, len: r.len, ad: P.proc.distance || 110, metric: r.metric, nhs: r.nhs.map((h) => ({ nh: h.nh, ifn: h.ifn })), pid: +pid });
    }
  }
  // best per prefix
  const best = {};
  for (const c of cands) {
    const k = c.net + '/' + c.len;
    const cur = best[k];
    if (out.some((o) => o.net === c.net && o.len === c.len)) continue;
    if (!cur || c.ad < cur.ad || (c.ad === cur.ad && c.metric < cur.metric)) best[k] = { ...c, nhs: c.nhs.slice() };
    else if (c.ad === cur.ad && c.metric === cur.metric && c.code[0] === 'S') {
      for (const h of c.nhs) if (!cur.nhs.some((x) => x.nh === h.nh && x.ifn === h.ifn)) cur.nhs.push(h);
    }
  }
  d.rib = out.concat(Object.values(best));
  d.ribCands = cands;
  // IPv6
  const v6 = [];
  for (const e of S.v6[d.id] || []) {
    if (!e.up || e.ll) continue;
    v6.push({ code: 'C', g: v6net(e.g, e.len), len: e.len, ad: 0, metric: 0, nhs: [{ ifn: e.ifn }] });
    v6.push({ code: 'L', g: e.g, len: 128, ad: 0, metric: 0, nhs: [{ ifn: e.ifn }] });
  }
  if (d.cfg.ipv6Routing || d.kind === 'router') {
    for (const r of d.cfg.routes6 || []) {
      const p = v6parse(r.pfx);
      if (!p) continue;
      let ok = false;
      if (r.ifn) { const s = st[r.ifn]; ok = s && s.link === 'up' && s.proto === 'up'; }
      else if (r.nh) { const g = v6parse(r.nh); ok = !!g && v6.some((x) => x.code === 'C' && v6eq(v6net(g, x.len), x.g)); }
      if (ok) v6.push({ code: 'S', g: v6net(p, r.len), len: r.len, ad: r.ad || 1, metric: 0, nhs: [{ nh: r.nh || null, ifn: r.ifn || null }] });
    }
  }
  d.rib6 = v6;
}
// longest-prefix match: the route a device uses for an IPv4 address
export function lookupRoute(d, ipn) {
  let best = null;
  for (const r of d.rib || []) { if (netN(ipn, r.len) !== r.net) continue; if (!best || r.len > best.len) best = r; }
  return best;
}
// longest-prefix match for an IPv6 address
export function lookupRoute6(d, g) {
  let best = null;
  for (const r of d.rib6 || []) { if (!v6eq(v6net(g, r.len), r.g)) continue; if (!best || r.len > best.len) best = r; }
  return best;
}
// ---------------------------------------------------------------- CDP / LLDP
function discovery(net, S) {
  S.cdp = {};
  S.lldp = {};
  for (const id of net.order) { S.cdp[id] = []; S.lldp[id] = []; }
  for (const L of net.links) {
    for (const [A, B] of [[L.a, L.b], [L.b, L.a]]) {
      const da = net.devs[A.dev], db = net.devs[B.dev];
      if (da.isHost || db.isHost) continue;
      if (!S.phys[A.dev][A.ifn].up) continue;
      const ia = da.cfg.ifaces[A.ifn], ib = db.cfg.ifaces[B.ifn];
      const mgmt = mgmtIp(db, S);
      if (da.cfg.cdp && db.cfg.cdp && ia.cdp !== false && ib.cdp !== false) {
        S.cdp[A.dev].push({ local: A.ifn, nbr: B.dev, port: B.ifn, id: db.cfg.hostname + (db.cfg.domainName ? '.' + db.cfg.domainName : ''), ip: mgmt, plat: MODELS[db.model].cdpPlat, caps: MODELS[db.model].caps, ver: MODELS[db.model].ios, native: nativeOf(db, B.ifn, S), duplex: (S.phys[B.dev] && S.phys[B.dev][B.ifn] && S.phys[B.dev][B.ifn].duplex) || 'full' });
      }
      if (da.cfg.lldp && db.cfg.lldp && ia.lldpR !== false && ib.lldpT !== false) {
        S.lldp[A.dev].push({ local: A.ifn, nbr: B.dev, port: B.ifn, id: db.cfg.hostname, ip: mgmt, caps: db.kind === 'router' ? 'R' : db.kind === 'mls' ? 'B,R' : 'B', sys: MODELS[db.model].ios });
      }
    }
  }
}
// the VLAN a port sends untagged frames in: the trunk's native VLAN or the access VLAN
function nativeOf(d, ifn, S) {
  if (!S.lp[d.id]) return null;
  const lp = S.lp[d.id][S.memberLp[d.id][ifn]];
  if (!lp || lp.oper === 'routed') return null;
  return lp.oper === 'trunk' ? lp.native : lp.acc;
}
// the address a device reports to its CDP and LLDP neighbors: its first IPv4 address that is up
function mgmtIp(d, S) { const l3 = S.l3[d.id] || []; const e = l3.find((x) => x.up && !x.sec) || l3[0]; return e ? e.ip : null; }
// ---------------------------------------------------------------- events (syslog)
function snap(net, S) {
  const s = { if: {}, ospf: {}, hsrp: {}, ec: {} };
  for (const id of net.order) {
    const d = net.devs[id];
    if (d.isHost) continue;
    s.if[id] = {};
    for (const n of Object.keys(S.ifst[id])) s.if[id][n] = S.ifst[id][n].link + '/' + S.ifst[id][n].proto;
    s.ospf[id] = {};
    for (const pid of Object.keys(S.ospf[id] || {})) for (const nb of S.ospf[id][pid].nbrs) if (nb.state === 'FULL') s.ospf[id][pid + '|' + nb.rid + '|' + nb.ifn] = true;
    s.hsrp[id] = {};
    for (const k of Object.keys(S.hsrp[id] || {})) s.hsrp[id][k] = S.hsrp[id][k].state;
  }
  return s;
}
const linkWord = (x) => (x === 'admin' ? 'administratively down' : x === 'up' ? 'up' : 'down');
// compares the new state with the previous one and logs what changed (links, OSPF neighbors, HSRP, STP...)
function diffEvents(net, S) {
  const cur = snap(net, S);
  const prev = net.prev;
  net.prev = cur;
  if (!prev) return;
  for (const id of Object.keys(cur.if)) {
    const a = prev.if[id] || {}, b = cur.if[id];
    for (const n of Object.keys(b)) {
      if (!(n in a)) { if (['Loopback', 'Vlan', 'Port-channel'].includes(ifType(n))) a[n] = 'down/down'; else continue; }
      const [l0, p0] = a[n].split('/'), [l1, p1] = b[n].split('/');
      const isPhysLike = !['Loopback'].includes(ifType(n));
      if (l0 !== l1) {
        if (l1 === 'admin') net.emit(id, `%LINK-5-CHANGED: Interface ${n}, changed state to administratively down`, { sev: 5 });
        else if (!(l1 === 'down' && l0 === 'err') && isPhysLike && !isSub(n)) net.emit(id, `%LINK-3-UPDOWN: Interface ${n}, changed state to ${linkWord(l1 === 'err' ? 'down' : l1)}`, { sev: 3, delay: l1 === 'up' ? 400 : 0 });
        else if (ifType(n) === 'Loopback' && l1 === 'up') net.emit(id, `%LINK-3-UPDOWN: Interface ${n}, changed state to up`, { sev: 3 });
      }
      if (p0 !== p1 && !isSub(n)) net.emit(id, `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${n}, changed state to ${p1}`, { sev: 5, delay: p1 === 'up' ? 1200 : 300 });
    }
    // OSPF
    const oa = prev.ospf[id] || {}, ob = cur.ospf[id] || {};
    for (const k of Object.keys(ob)) if (!oa[k]) { const [pid, rid, ifn] = k.split('|'); net.emit(id, `%OSPF-5-ADJCHG: Process ${pid}, Nbr ${rid} on ${ifn} from LOADING to FULL, Loading Done`, { sev: 5, delay: 2500 }); }
    for (const k of Object.keys(oa)) if (!ob[k]) {
      const [pid, rid, ifn] = k.split('|');
      const ifDown = !S.ifst[id][ifn] || S.ifst[id][ifn].proto !== 'up';
      net.emit(id, `%OSPF-5-ADJCHG: Process ${pid}, Nbr ${rid} on ${ifn} from FULL to DOWN, Neighbor Down: ${ifDown ? 'Interface down or detached' : 'Dead timer expired'}`, { sev: 5, delay: ifDown ? 200 : 1500 });
    }
    // HSRP
    const ha = prev.hsrp[id] || {}, hb = cur.hsrp[id] || {};
    for (const k of Object.keys(hb)) {
      const was = ha[k] || 'Init', now = hb[k];
      if (was !== now) {
        const [ifn, g] = k.split('|');
        const short = ifn.replace('GigabitEthernet', 'Gi').replace('FastEthernet', 'Fa').replace('Vlan', 'Vl');
        const path = was === 'Init' && now === 'Active' ? ['Speak', 'Standby', 'Active'] : was === 'Init' && now === 'Standby' ? ['Speak', 'Standby'] : [now];
        let prevS = was === 'Init' ? 'Listen' : was;
        path.forEach((s, ix) => { if (s !== prevS) net.emit(id, `%HSRP-5-STATECHANGE: ${short} Grp ${g} state ${prevS} -> ${s}`, { sev: 5, delay: 1500 + ix * 800 }); prevS = s; });
      }
    }
  }
  // duplicate addresses
  for (const seg of Object.keys(S.ipOwners)) for (const ip of Object.keys(S.ipOwners[seg])) {
    const o = S.ipOwners[seg][ip].filter((x) => !x.vip);
    if (o.length > 1) {
      const key = seg + ip;
      if (!net.mem.dup) net.mem.dup = {};
      if (net.mem.dup[key]) continue;
      net.mem.dup[key] = true;
      for (const x of o) {
        const other = o.find((y) => y !== x);
        if (!net.devs[x.dev].isHost) net.emit(x.dev, `%IP-4-DUPADDR: Duplicate address ${ip} on ${x.ifn}, sourced by ${other.mac}`, { sev: 4 });
      }
    }
  }
}
// IOS keeps logging CDP mismatches while they last: repeat each one about once a minute (the first a few seconds
// after it appears, so a fault that was there when the lab loaded still shows up)
export function cdpRepeat(net, now = Date.now()) {
  const S = net.st;
  if (!S || !S.phys) return false;
  const at = (net.mem.cdpAt = net.mem.cdpAt || {});
  const live = new Set();
  let said = false;
  const say = (k, id, text) => {
    live.add(k);
    if (at[k] == null) { at[k] = now - 55000; return; }
    if (now - at[k] < 60000) return;
    at[k] = now;
    net.emit(id, text, { sev: 4 });
    said = true;
  };
  for (const id of net.order) {
    const d = net.devs[id];
    if (d.isHost || !d.cfg.cdp) continue;
    for (const [n, ph] of Object.entries(S.phys[id] || {})) {
      const pe = ph.peer, pd = pe && net.devs[pe.dev];
      if (ph.up && ph.duplexMismatch && pd && !pd.isHost && pd.cfg.cdp && d.cfg.ifaces[n].cdp !== false) {
        say('dup|' + id + '|' + n, id, `%CDP-4-DUPLEX_MISMATCH: duplex mismatch discovered on ${n} (not ${ph.peerDuplex} duplex), with ${pd.cfg.hostname} ${pe.ifn} (${ph.peerDuplex} duplex).`);
      }
    }
  }
  for (const id of Object.keys(S.lp || {})) for (const lp of Object.values(S.lp[id])) {
    const pe = lp.peer;
    if (!pe || lp.oper === 'routed' || pe.oper === 'routed') continue;
    const d = net.devs[id];
    const mine = lp.oper === 'trunk' ? lp.native : lp.acc;
    const theirs = pe.oper === 'trunk' ? pe.native : pe.acc;
    if (mine !== theirs && d.cfg.cdp && net.devs[pe.dev].cfg.cdp) say('nat|' + id + '|' + lp.name, id, `%CDP-4-NATIVE_VLAN_MISMATCH: Native VLAN mismatch discovered on ${lp.name} (${mine}), with ${net.devs[pe.dev].cfg.hostname} ${pe.name} (${theirs}).`);
  }
  for (const k of Object.keys(at)) if (!live.has(k)) delete at[k];
  return said;
}
