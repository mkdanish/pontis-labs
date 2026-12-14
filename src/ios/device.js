// Device models, default configuration and per-device runtime state.
import { MODELS, ifType, ifNum, isSub, parentOf, sortIfs } from './ifnames.js';
import { rng, n2mac, mac2n, clone } from '../core/util.js';
const OUIS = ['0001.42', '0001.63', '0001.96', '0002.16', '0002.4a', '0004.9a', '0005.5e', '0006.2a', '0007.ec', '0009.7c', '000a.41', '000b.be', '000c.85', '000d.bd', '0010.11', '0030.a3', '0040.0b', '0050.0f', '0060.2f', '0060.3e', '0060.5c', '0060.70', '0090.0c', '0090.21', '00d0.58', '00d0.97', '00e0.8f', '00e0.b0'];
const lineDefaults = (vty) => ({ pw: null, login: vty ? 'line' : 'none', timeout: null, sync: false, transport: null, acIn: null, acOut: null, priv: null, hist: null });
// the settings of a new interface, with the defaults for its kind (switch port, routed port, VLAN interface...)
export function newIface(dev, name) {
  const t = ifType(name);
  const i = { desc: null, shut: false };
  const routerLike = dev.kind === 'router';
  if (t === 'Vlan') { Object.assign(i, l3defaults()); if (name === 'Vlan1') i.shut = true; return i; }
  if (t === 'Loopback') return Object.assign(i, l3defaults());
  if (isSub(name)) return Object.assign(i, l3defaults(), { enc: null });
  if (routerLike) return Object.assign(i, l3defaults(), { shut: true, duplex: 'auto', speed: 'auto' });
  if (dev.kind === 'pc' || dev.kind === 'server') return i;
  // switch port or port-channel
  Object.assign(i, swDefaults(dev), { duplex: 'auto', speed: 'auto' });
  if (t === 'Port-channel') { delete i.duplex; delete i.speed; }
  return i;
}
// the IP settings every Layer 3 interface starts with
export function l3defaults() {
  return { ip: null, ipDhcp: false, sec: [], helper: [], aclIn: null, aclOut: null, nat: null, ospf: {}, bw: null, v6: [], v6ll: null, v6en: false, v6auto: false, hsrp: null, proxyArp: true };
}
// the settings every switch port starts with
export function swDefaults(dev) {
  return {
    sw: true, mode: 'dynamic auto', noneg: false, acc: 1, voice: null, native: 1, allowed: null,
    trEnc: dev.model === '3650' ? 'negotiate' : null,
    stp: {}, cg: null, ps: null, snoopTrust: false, snoopRate: null, daiTrust: false,
  };
}
// the configuration a device has after `erase startup-config` and a reload
function defaultCfg(dev) {
  const m = MODELS[dev.model];
  if (m.kind === 'pc' || m.kind === 'server') {
    return {
      hostname: dev.id, ip: null, mask: null, gw: null, dns: null, dhcp: false, v6: null, v6len: 64, v6gw: null, v6mode: 'static',
      ifaces: { FastEthernet0: { shut: false } },
      svc: m.kind === 'server' ? { http: true, https: true, dns: false, dnsRecs: [], syslog: true, ntp: true, tftp: false } : null,
    };
  }
  const isRouter = m.kind === 'router';
  const cfg = {
    hostname: isRouter ? 'Router' : 'Switch',
    enableSecret: null, enablePassword: null, pwEnc: false, timestamps: false,
    banner: { motd: null, login: null, exec: null },
    domainName: null, domainLookup: true, nameServers: [], users: {},
    defaultGw: null, ipRouting: isRouter, ipv6Routing: false,
    routes: [], routes6: [], ospf: {}, acls: {},
    nat: { statics: [], lists: [], pools: {} },
    dhcp: { excl: [], pools: {}, service: true, trustAll: false },
    snoop: { on: false, vlans: [], opt82: true }, dai: { vlans: [] },
    lines: { con: lineDefaults(false), vty: Array.from({ length: 16 }, () => lineDefaults(true)) },
    ntp: { servers: [], master: null }, logging: { hosts: [], trap: 6, on: true },
    snmp: { comms: {}, location: null, contact: null, hosts: [] },
    cdp: true, lldp: false,
    rsa: null, sshVer: null, sshTimeout: 120, sshRetries: 3,
    errRec: { causes: [], interval: 300 },
    macStatic: [], tz: null, httpServer: false, ecLb: null,
    stp: m.kind === 'router' ? null : { mode: 'pvst', prio: {}, pathcost: 'short', pfDefault: false, bgDefault: false, bfDefault: false },
    ifaces: {},
  };
  for (const p of m.ports) cfg.ifaces[p] = newIface(dev, p);
  if (!isRouter) cfg.ifaces.Vlan1 = newIface(dev, 'Vlan1');
  return cfg;
}
// the VLAN database of a new switch: VLAN 1 and 1002-1005, VTP server mode
export function defaultVdb() {
  return {
    vlans: { 1: { name: 'default' }, 1002: { name: 'fddi-default', susp: true }, 1003: { name: 'token-ring-default', susp: true }, 1004: { name: 'fddinet-default', susp: true }, 1005: { name: 'trnet-default', susp: true } },
    vtp: { domain: '', mode: 'server', ver: 1, pw: '', rev: 0, updater: '0.0.0.0', learned: false },
  };
}
// what a device keeps besides its configuration: ARP and MAC tables, leases, counters, logs...
export function newRuntime() {
  return {
    arp: {}, mac: {}, nat: [], natStats: { hits: 0, misses: 0 }, dhcpBind: {}, snoopBind: {},
    errdis: {}, psec: {}, ospf: {}, log: [], hist: [], boot: Date.now(), clockSet: null, ntpSynced: false,
    lease: null, counters: {}, cmds: [], syslogRx: [], hsrpSeen: {},
  };
}
// One simulated device (router, switch, PC or server): its model, configuration (cfg), VLAN database (vdb),
// saved startup-config and runtime state (rt).
export class Device {
  constructor(net, spec) {
    this.net = net;
    this.id = spec.id;
    this.model = spec.model;
    this.kind = MODELS[spec.model].kind;
    this.code = MODELS[spec.model].code;
    this.x = spec.x || 0;
    this.y = spec.y || 0;
    this.label = spec.label || null;
    const r = rng((net.seed || 'lab') + ':' + spec.id);
    const oui = OUIS[Math.floor(r() * OUIS.length)];
    const tail = Math.floor(r() * 0xffff) & 0xfff0;
    this.macBase = mac2n(oui + (tail >> 8).toString(16).padStart(2, '0') + '.' + (tail & 0xff).toString(16).padStart(2, '0') + '00');
    this.serial = 'FOC' + Math.floor(1000 + r() * 8999) + 'X' + Math.floor(100 + r() * 899);
    this.cfg = defaultCfg(this);
    if (this.kind === 'switch' || this.kind === 'mls') this.vdb = defaultVdb();
    this.startup = null;
    this.rt = newRuntime();
  }
  // a switch, Layer 2 or multilayer
  get isL2() { return this.kind === 'switch' || this.kind === 'mls'; }
  // a PC or a server
  get isHost() { return this.kind === 'pc' || this.kind === 'server'; }
  get hostname() { return this.cfg.hostname; }
  // whether it routes IPv4: a router, or a multilayer switch with `ip routing`
  get routing() { return this.kind === 'router' || (this.kind === 'mls' && this.cfg.ipRouting); }
  // an interface's settings, or null
  ifc(name) { return this.cfg.ifaces[name] || null; }
  // the interface names, in the order IOS lists them
  ifNames(brief) { return sortIfs(Object.keys(this.cfg.ifaces), brief); }
  // the physical ports of the model
  physPorts() { return MODELS[this.model].ports; }
  // an interface's settings, creating the interface first if needed (a VLAN interface, loopback or subinterface)
  ensureIf(name) {
    if (!this.cfg.ifaces[name]) { const i = newIface(this, name); if (ifType(name) === 'Vlan' && name !== 'Vlan1') i.shut = false; this.cfg.ifaces[name] = i; }
    return this.cfg.ifaces[name];
  }
  // the MAC address of an interface
  macOf(name) {
    if (this.isHost) return this.macAlt || n2mac(this.macBase + 1);
    const ports = MODELS[this.model].ports;
    const p = isSub(name) ? parentOf(name) : name;
    const t = ifType(p);
    if (this.kind === 'router') { const i = ports.indexOf(p); if (i >= 0) return n2mac(this.macBase + 1 + i); return n2mac(this.macBase + 1); }
    if (t === 'Vlan' || t === 'Loopback') return n2mac(this.macBase + 0x40 + (t === 'Vlan' ? 0 : 1));
    if (t === 'Port-channel') return n2mac(this.macBase + 0x30 + (+ifNum(p) || 0));
    const i = ports.indexOf(p);
    return n2mac(this.macBase + 1 + Math.max(0, i));
  }
  // the base MAC address, which a switch uses in its bridge ID
  get bridgeMac() { return n2mac(this.macBase); }
  // a copy of the configuration, VLAN database and startup-config
  snapshot() { return clone({ cfg: this.cfg, vdb: this.vdb, startup: this.startup }); }
}
