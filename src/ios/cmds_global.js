// Global configuration commands.
import { def, PORTS, UPORTS } from './grammar.js';
import { ip2n, maskLen, netN, lenToMask, fmtList, v6prefix } from '../core/util.js';
import { ifType, ifNum, isSub } from './ifnames.js';
import { newIface } from './device.js';
import { secretObj, pwObj, encryptAll, vtpBlocked, vlanTouch, stpRootMacro, aclEntry, covers, addAclEntry, parseIfRange, LEVELS } from './cmds_util.js';
import { isStdNum, isExtNum } from '../net/acl.js';
const G = 'config';
const mod = (c) => { c.dev.rt.modified = true; };
def(G, 'RSM', 'exit', (c) => { c.s.enter('priv'); c.s.configured(); }, { no: false });
def('config,if,subif,range,line,router,vlan,dhcp,sacl,eacl,arpacl', 'RSM', 'end', (c) => { c.s.enter('priv'); c.s.configured(); }, { no: false });
def(G, 'RSM', 'hostname @hostname:WORD', (c, a) => {
  mod(c);
  if (c.neg) { c.cfg.hostname = c.dev.kind === 'router' ? 'Router' : 'Switch'; return; }
  if (!/^[A-Za-z]/.test(a.hostname)) { c.out('% Hostname contains one or more illegal characters.'); return; }
  if (!/^[A-Za-z0-9-]{1,63}$/.test(a.hostname) || /-$/.test(a.hostname)) { c.out('% Hostname contains one or more illegal characters.'); return; }
  c.cfg.hostname = a.hostname;
}, { no: 'hostname [@hostname:WORD]' });
// ----- passwords
def(G, 'RSM', 'enable secret {@pw:WORD | 0 @pw0:WORD | 5 @hash:WORD | 9 @hash9:WORD}', (c, a) => {
  mod(c);
  if (c.neg) { c.cfg.enableSecret = null; return; }
  const pw = a.pw ?? a.pw0;
  if (a.hash || a.hash9) { c.cfg.enableSecret = { hash: a.hash || a.hash9, t: a.hash9 ? 9 : 5 }; return; }
  if (c.cfg.enablePassword && c.cfg.enablePassword.pw === pw) c.out('The enable secret you have chosen is the same as your enable password.', 'This is not recommended.  Re-enter the enable secret.', '');
  c.cfg.enableSecret = secretObj(pw);
}, { no: 'enable secret [@x:LINE]' });
def(G, 'RSM', 'enable password {@pw:WORD | 0 @pw0:WORD | 7 @enc:WORD}', (c, a) => {
  mod(c);
  if (c.neg) { c.cfg.enablePassword = null; return; }
  const pw = a.pw ?? a.pw0;
  if (a.enc) { c.cfg.enablePassword = { enc7: a.enc, pw: null }; return; }
  if (c.cfg.enableSecret && c.cfg.enableSecret.pw === pw) {
    c.out('The enable password you have chosen is the same as your enable secret.', 'This is not recommended.  Re-enter the enable password.', '');
  }
  c.cfg.enablePassword = pwObj(c.cfg, pw);
}, { no: 'enable password [@x:LINE]' });
def(G, 'RSM', 'service password-encryption', (c) => { mod(c); c.cfg.pwEnc = !c.neg; if (!c.neg) encryptAll(c.cfg); });
def(G, 'RSM', 'service timestamps [{log|debug}=what] [{datetime@dt [msec] [localtime] [show-timezone] [year] | uptime@up}]', (c, a) => {
  mod(c);
  if (!a.what || a.what === 'log') c.cfg.timestamps = !c.neg;
}, { no: 'service timestamps [{log|debug}=what] [@x:LINE]' });
def(G, 'RM', 'service dhcp', (c) => { mod(c); c.cfg.dhcp.service = !c.neg; });
def(G, 'RSM', 'username @user:WORD [privilege @priv:<0-15>] {secret [{0|5|8|9}=st] @spw:WORD | password [{0|7}=pt] @ppw:WORD}', (c, a) => {
  mod(c);
  if (c.neg) { delete c.cfg.users[a.user]; return; }
  const u = { priv: a.priv ?? 1 };
  if (a.spw != null) u.secret = a.st && a.st !== '0' ? { hash: a.spw, t: +a.st } : secretObj(a.spw);
  else u.password = a.pt === '7' ? { enc7: a.ppw, pw: null } : pwObj(c.cfg, a.ppw);
  c.cfg.users[a.user] = u;
}, { no: 'username @user:WORD [@x:LINE]' });
def(G, 'RSM', 'security passwords min-length @n:<0-16>', (c, a) => { mod(c); c.cfg.minLen = c.neg ? null : a.n; });
def(G, 'RSM', 'banner {motd|login|exec}=kind @text:LINE', (c, a) => {
  mod(c);
  const kind = a.kind;
  if (c.neg) { c.cfg.banner[kind] = null; return; }
  const t = a.text;
  const dl = t[0];
  const rest = t.slice(1);
  const k = rest.indexOf(dl);
  if (k >= 0) { c.cfg.banner[kind] = rest.slice(0, k); return; }
  c.out(`Enter TEXT message.  End with the character '${dl}'.`);
  const lines = rest.length ? [rest] : [];
  const more = () => c.s.ask('', (ln) => {
    const j = ln.indexOf(dl);
    if (j >= 0) { if (j > 0) lines.push(ln.slice(0, j)); c.cfg.banner[kind] = lines.join('\n'); return []; }
    lines.push(ln);
    more();
    return [];
  }, { raw: true });
  more();
}, { no: 'banner {motd|login|exec}=kind' });
// ----- naming / DNS
def(G, 'RSM', '{ip domain-name | ip domain name} @dom:WORD', (c, a) => { mod(c); c.cfg.domainName = c.neg ? null : a.dom; }, { no: '{ip domain-name | ip domain name} [@dom:WORD]' });
def(G, 'RSM', '{ip domain-lookup | ip domain lookup}', (c) => { mod(c); c.cfg.domainLookup = !c.neg; });
def(G, 'RSM', 'ip name-server @ns:A.B.C.D', (c, a) => {
  mod(c);
  const l = c.cfg.nameServers;
  if (c.neg) c.cfg.nameServers = l.filter((x) => x !== a.ns);
  else if (!l.includes(a.ns)) l.push(a.ns);
});
def(G, 'RSM', 'ip host @hname:WORD @hip:A.B.C.D', (c, a) => {
  mod(c);
  c.cfg.hosts = c.cfg.hosts || {};
  if (c.neg) delete c.cfg.hosts[a.hname.toLowerCase()]; else c.cfg.hosts[a.hname.toLowerCase()] = a.hip;
}, { no: 'ip host @hname:WORD [@hip:A.B.C.D]' });
def(G, 'RSM', 'ip default-gateway @gw:A.B.C.D', (c, a) => { mod(c); c.cfg.defaultGw = c.neg ? null : a.gw; }, { no: 'ip default-gateway [@gw:A.B.C.D]' });
def(G, 'RM', 'ip routing', (c) => { mod(c); c.cfg.ipRouting = !c.neg; });
def(G, 'RM', 'ipv6 unicast-routing', (c) => { mod(c); c.cfg.ipv6Routing = !c.neg; });
def(G, 'RSM', 'ip http server', (c) => { mod(c); c.cfg.httpServer = !c.neg; });
def(G, 'RSM', 'ip http secure-server', (c) => { mod(c); c.cfg.httpsServer = !c.neg; });
// ----- static routes
def(G, 'RM', 'ip route @net:A.B.C.D @nmask:A.B.C.D {@nh:A.B.C.D | @rif:IFACE [@nh2:A.B.C.D]} [@ad:<1-255>] {permanent@perm | name @rname:WORD | tag @tag:<1-4294967295>}*', (c, a) => {
  mod(c);
  const len = maskLen(a.nmask);
  const routes = c.cfg.routes;
  if (len === null) { c.out('%Inconsistent address and mask'); return; }
  if (netN(ip2n(a.net), len) !== ip2n(a.net)) { c.out('%Inconsistent address and mask'); return; }
  const nh = a.nh || a.nh2 || null;
  if (c.neg) { c.cfg.routes = routes.filter((r) => !(r.net === a.net && r.mask === a.nmask && (!nh || r.nh === nh) && (!a.rif || r.ifn === a.rif))); return; }
  if (nh && Object.values(c.cfg.ifaces).some((i) => i.ip && i.ip.addr === nh)) { c.out('%Invalid next hop address (it\'s this router)'); return; }
  const r = { net: a.net, mask: a.nmask, nh, ifn: a.rif || null, ad: a.ad || null, perm: !!a.perm, name: a.rname || null };
  const i = routes.findIndex((x) => x.net === r.net && x.mask === r.mask && x.nh === r.nh && x.ifn === r.ifn);
  if (i >= 0) routes[i] = r; else routes.push(r);
}, { no: 'ip route @net:A.B.C.D @nmask:A.B.C.D [{@nh:A.B.C.D | @rif:IFACE [@nh2:A.B.C.D]}] [@ad:<1-255>]' });
def(G, 'RM', 'ipv6 route @v6pfx:X:X:X:X::X/<0-128> {@v6nh:X:X:X:X::X | @rif:IFACE [@v6nh2:X:X:X:X::X]} [@ad:<1-254>]', (c, a) => {
  mod(c);
  const p = v6prefix(a.v6pfx);
  const nh = a.v6nh || a.v6nh2 || null;
  if (c.neg) { c.cfg.routes6 = c.cfg.routes6.filter((r) => !(r.pfx.toLowerCase() === a.v6pfx.split('/')[0].toLowerCase() && r.len === p.len)); return; }
  if (nh && /^fe80/i.test(nh) && !a.rif) { c.out('% Interface has to be specified for a link-local nexthop'); return; }
  c.cfg.routes6.push({ pfx: a.v6pfx.split('/')[0], len: p.len, nh, ifn: a.rif || null, ad: a.ad || null });
}, { no: 'ipv6 route @v6pfx:X:X:X:X::X/<0-128> [@x:LINE]' });
// ----- interfaces
def(G, 'RSM', 'interface @if:IFNEW', (c, a) => {
  const n = a.if;
  if (c.neg) {
    const t = ifType(n);
    if (!['Loopback', 'Vlan', 'Port-channel'].includes(t) && !isSub(n)) { c.out('% Physical interfaces cannot be deleted'); return; }
    mod(c);
    delete c.cfg.ifaces[n];
    if (t === 'Port-channel') for (const i of Object.values(c.cfg.ifaces)) if (i.cg && i.cg.id === +ifNum(n)) i.cg = null;
    return;
  }
  if (!c.cfg.ifaces[n]) mod(c);
  c.dev.ensureIf(n);
  c.s.enter(isSub(n) ? 'subif' : 'if', { ifs: [n] });
});
def(G, 'RSM', 'interface range @spec:IFRANGE', (c, a) => {
  const list = parseIfRange(c.dev, a.spec);
  if (!list) { c.out('% Invalid input detected at \'^\' marker.'); return; }
  if (c.dev.isL2) for (const n of list) c.dev.ensureIf(n);
  c.s.enter('range', { ifs: list, spec: a.spec });
}, { no: false });
def(G, 'RSM', 'default interface @if:IFACE', (c, a) => {
  mod(c);
  const n = a.if;
  const fresh = newIface(c.dev, n);
  c.cfg.ifaces[n] = fresh;
  delete c.dev.rt.errdis[n];
  c.out(`Interface ${n} set to default configuration`);
}, { no: false });
// ----- lines
def(G, 'RSM', 'line {console@con @c0:<0-0> | vty@vty @v1:<0-15> [@v2:<0-15>] | aux@aux @a0:<0-0>}', (c, a) => {
  if (a.aux) { c.s.enter('line', { type: 'aux', idx: [] }); return; }
  if (a.con) { c.s.enter('line', { type: 'con', idx: [0] }); return; }
  const lo = a.v1, hi = a.v2 ?? a.v1;
  if (hi < lo) { c.out('%Invalid line range'); return; }
  const idx = [];
  for (let k = lo; k <= hi; k++) idx.push(k);
  if (hi > 4 && c.dev.kind === 'router') c.cfg.lines.vtyMax = 15;
  c.s.enter('line', { type: 'vty', idx });
}, { no: false });
// ----- OSPF
def(G, 'RM', 'router ospf @pid:<1-65535>', (c, a) => {
  mod(c);
  if (c.neg) { delete c.cfg.ospf[a.pid]; delete c.dev.rt.ospf[a.pid]; return; }
  if (!c.cfg.ospf[a.pid]) c.cfg.ospf[a.pid] = { rid: null, networks: [], passive: [], passiveDefault: false, nonPassive: [], refbw: 100, defaultInfo: null, maxPaths: 4, distance: null };
  c.s.enter('router', { pid: a.pid });
});
// ----- VLANs / VTP
def(G, 'SM', 'vlan @vlans:VLANLIST', (c, a) => {
  if (vtpBlocked(c)) return;
  const vdb = c.dev.vdb;
  mod(c);
  const ext = a.vlans.filter((v) => v > 1005);
  if (ext.length && vdb.vtp.mode !== 'transparent' && vdb.vtp.ver < 3) {
    c.out(`% Failed to create VLANs ${fmtList(ext)}`, 'Extended VLAN(s) not allowed in current VTP mode.', '%Failed to commit extended VLAN(s) changes.');
    return;
  }
  if (c.neg) {
    for (const v of a.vlans) { if (v === 1 || (v >= 1002 && v <= 1005)) { c.out(`%Default VLAN ${v} may not be deleted.`); continue; } delete vdb.vlans[v]; }
    vlanTouch(c.dev);
    return;
  }
  let created = false;
  for (const v of a.vlans) { if (!vdb.vlans[v]) { vdb.vlans[v] = { name: 'VLAN' + String(v).padStart(4, '0') }; created = true; } }
  if (created) vlanTouch(c.dev);
  c.s.enter('vlan', { vlans: a.vlans });
});
def(G, 'SM', 'vtp domain @dom:WORD', (c, a) => {
  const v = c.dev.vdb.vtp;
  if (c.neg) return;
  if (a.dom.length > 32) { c.out('Domain name is too long.'); return; }
  if (v.domain === a.dom) { c.out(`Domain name already set to ${a.dom}.`); return; }
  c.out(`Changing VTP domain name from ${v.domain || 'NULL'} to ${a.dom}`);
  v.domain = a.dom;
  v.rev = 0;
  v.learned = false;
}, { no: false });
def(G, 'SM', 'vtp mode {server|client|transparent|off}=vm', (c, a) => {
  const v = c.dev.vdb.vtp;
  if (a.vm === 'off' && v.ver !== 3) { c.out('Device mode cannot be VTP OFF for VTP version 1 or 2.'); return; }
  const name = { server: 'Server', client: 'Client', transparent: 'Transparent', off: 'Off' }[a.vm];
  if (v.mode === a.vm) { c.out(`Device mode already VTP ${name.toUpperCase()} for VLANS.`); return; }
  if (a.vm === 'transparent' || v.mode === 'transparent') v.rev = 0;
  v.mode = a.vm;
  c.out(`Setting device to VTP ${name} mode for VLANS.`);
  mod(c);
}, { no: false });
def(G, 'SM', 'vtp version @vv:<1-3>', (c, a) => {
  const v = c.dev.vdb.vtp;
  if (a.vv === 3 && !v.domain) { c.out('Cannot set the version to 3 because domain name is not configured'); return; }
  if (v.ver === a.vv) { c.out(`VTP version is already in V${a.vv}.`); return; }
  v.ver = a.vv;
}, { no: false });
def(G, 'SM', 'vtp password @vpw:WORD', (c, a) => {
  const v = c.dev.vdb.vtp;
  if (c.neg) { v.pw = ''; c.out('Clearing device VTP password.'); return; }
  v.pw = a.vpw;
  c.out(`Setting device VTP password to ${a.vpw}`);
}, { no: 'vtp password [@vpw:WORD]' });
// ----- spanning tree
def(G, 'SM', 'spanning-tree mode {pvst|rapid-pvst}=sm', (c, a) => { mod(c); c.cfg.stp.mode = c.neg ? 'pvst' : a.sm; }, { no: 'spanning-tree mode [{pvst|rapid-pvst}=sm]' });
def(G, 'SM', 'spanning-tree vlan @vlans:VLANLIST {priority @bprio:<0-61440> | root {primary|secondary}=rw [diameter @dia:<2-7>]}', (c, a) => {
  mod(c);
  const p = c.cfg.stp.prio;
  if (c.neg) { for (const v of a.vlans) delete p[v]; return; }
  if (a.bprio != null) {
    if (a.bprio % 4096) {
      c.out('% Bridge Priority must be in increments of 4096.', '% Allowed values are:', '  0     4096  8192  12288 16384 20480 24576 28672', '  32768 36864 40960 45056 49152 53248 57344 61440');
      return;
    }
    for (const v of a.vlans) p[v] = a.bprio;
    return;
  }
  for (const v of a.vlans) p[v] = stpRootMacro(c.dev, c.net.st, v, a.rw);
}, { no: 'spanning-tree vlan @vlans:VLANLIST [{priority [@bprio:<0-61440>] | root [{primary|secondary}=rw]}]' });
const PFWARN = ['%Warning: this command enables portfast by default on all interfaces. You', ' should now disable portfast explicitly on switched ports leading to hubs,', ' switches and bridges as they may create temporary bridging loops.'];
def(G, 'SM', 'spanning-tree portfast [edge] default', (c) => { mod(c); c.cfg.stp.pfDefault = !c.neg; if (!c.neg) c.out(...PFWARN); });
def(G, 'SM', 'spanning-tree portfast [edge] bpduguard default', (c) => { mod(c); c.cfg.stp.bgDefault = !c.neg; });
def(G, 'SM', 'spanning-tree portfast [edge] bpdufilter default', (c) => { mod(c); c.cfg.stp.bfDefault = !c.neg; });
def(G, 'SM', 'spanning-tree pathcost method {short|long}=pcm', (c, a) => { mod(c); c.cfg.stp.pathcost = c.neg ? 'short' : a.pcm; }, { no: 'spanning-tree pathcost method [{short|long}=pcm]' });
def(G, 'SM', 'spanning-tree extend system-id', (c) => { if (c.neg) c.out('% Disabling extended system-id is not supported on this platform'); });
def(G, 'SM', 'spanning-tree loopguard default', (c) => { mod(c); c.cfg.stp.lgDefault = !c.neg; });
def(G, 'SM', 'port-channel load-balance {src-mac|dst-mac|src-dst-mac|src-ip|dst-ip|src-dst-ip}=lb', (c, a) => { mod(c); c.cfg.ecLb = c.neg ? null : a.lb; }, { no: 'port-channel load-balance [@x:LINE]' });
// ----- DHCP
def(G, 'RM', 'ip dhcp excluded-address @lo:A.B.C.D [@hi:A.B.C.D]', (c, a) => {
  mod(c);
  const ex = c.cfg.dhcp.excl;
  const hi = a.hi || null;
  if (hi && ip2n(hi) < ip2n(a.lo)) { c.out('% Invalid address range'); return; }
  if (c.neg) { c.cfg.dhcp.excl = ex.filter((r) => !(r[0] === a.lo && (r[1] || null) === hi)); return; }
  if (!ex.some((r) => r[0] === a.lo && (r[1] || null) === hi)) ex.push([a.lo, hi]);
});
def(G, 'RM', 'ip dhcp pool @poolname:WORD', (c, a) => {
  mod(c);
  if (c.neg) { delete c.cfg.dhcp.pools[a.poolname]; return; }
  if (!c.cfg.dhcp.pools[a.poolname]) c.cfg.dhcp.pools[a.poolname] = { net: null, mask: null, router: [], dns: [], domain: null, lease: null };
  c.s.enter('dhcp', { pool: a.poolname });
});
def(G, 'RM', 'ip dhcp relay information trust-all', (c) => { mod(c); c.cfg.dhcp.trustAll = !c.neg; });
def(G, 'SM', 'ip dhcp snooping', (c) => { mod(c); c.cfg.snoop.on = !c.neg; });
def(G, 'SM', 'ip dhcp snooping vlan @vlans:VLANLIST', (c, a) => {
  mod(c);
  const cur = new Set(c.cfg.snoop.vlans);
  for (const v of a.vlans) c.neg ? cur.delete(v) : cur.add(v);
  c.cfg.snoop.vlans = [...cur].sort((x, y) => x - y);
});
def(G, 'SM', 'ip dhcp snooping information option', (c) => { mod(c); c.cfg.snoop.opt82 = !c.neg; });
def(G, 'SM', 'ip arp inspection vlan @vlans:VLANLIST', (c, a) => {
  mod(c);
  const cur = new Set(c.cfg.dai.vlans);
  for (const v of a.vlans) c.neg ? cur.delete(v) : cur.add(v);
  c.cfg.dai.vlans = [...cur].sort((x, y) => x - y);
});
// ARP ACLs: let DAI accept hosts that have static addresses (no snooping binding)
def(G, 'SM', 'arp access-list @arpacl:WORD', (c, a) => {
  mod(c);
  c.cfg.arpAcls = c.cfg.arpAcls || {};
  if (c.neg) { delete c.cfg.arpAcls[a.arpacl]; return; }
  c.cfg.arpAcls[a.arpacl] = c.cfg.arpAcls[a.arpacl] || [];
  c.s.enter('arpacl', { acl: a.arpacl });
});
def(G, 'SM', 'ip arp inspection filter @arpf:WORD vlan @vlans:VLANLIST', (c, a) => {
  mod(c);
  const l = (c.cfg.dai.filters = c.cfg.dai.filters || []);
  if (c.neg) { c.cfg.dai.filters = l.filter((f) => f.acl !== a.arpf); return; }
  const f = l.find((x) => x.acl === a.arpf);
  if (f) f.vlans = [...new Set([...f.vlans, ...a.vlans])].sort((x, y) => x - y); else l.push({ acl: a.arpf, vlans: a.vlans.slice() });
}, { no: 'ip arp inspection filter @arpf:WORD [@x:LINE]' });
def(G, 'SM', 'ip arp inspection validate {src-mac|dst-mac|ip}=val {src-mac|dst-mac|ip}*', (c) => { mod(c); c.cfg.dai.validate = c.neg ? null : true; });
// ----- ACLs
const TPN = Object.keys(PORTS).join('|'), UPN = Object.keys(UPORTS).join('|');
const tp = (cap) => `{@${cap}:<0-65535>|${TPN}}=${cap}`;
const up = (cap) => `{@${cap}:<0-65535>|${UPN}}=${cap}`;
const pspec = (side, pf) => `[{eq@${side}eq ${pf(side + 'a')} | gt@${side}gt ${pf(side + 'a')} | lt@${side}lt ${pf(side + 'a')} | neq@${side}neq ${pf(side + 'a')} | range@${side}range ${pf(side + 'a')} ${pf(side + 'b')}}]`;
const SRC = '{any@sany | host@shost @sh:A.B.C.D | @sip:A.B.C.D @swc:A.B.C.D}';
const DST = '{any@dany | host@dhost @dh:A.B.C.D | @dip:A.B.C.D @dwc:A.B.C.D}';
export const STD = '{permit|deny}=act {any@sany | host@shost @sh:A.B.C.D | @sip:A.B.C.D [@swc:A.B.C.D]} [log]';
const ICMPT = '[{echo|echo-reply|unreachable|time-exceeded|host-unreachable}=icmpt]';
export const EXT = `{permit|deny}=act { {ip|icmp|ospf|gre|esp|ahp|eigrp|pim|@pnum:<0-255>}=proto ${SRC} ${DST} ${ICMPT} | tcp@ptcp ${SRC} ${pspec('s', tp)} ${DST} ${pspec('d', tp)} [established] | udp@pudp ${SRC} ${pspec('s', up)} ${DST} ${pspec('d', up)} } [log]`;
// the numbered ACL with this number, created if needed
function aclFor(c, num, type) { const k = String(num); let acl = c.cfg.acls[k]; if (!acl) acl = c.cfg.acls[k] = { type, num: true, entries: [] }; return acl; }
// adds a standard ACL entry, refusing one that an earlier entry already covers (as IOS does)
export function addStd(c, acl, e, seq) {
  for (const p of acl.entries) if (covers(p, e)) {
    c.out(`% Access rule can't be configured at higher sequence num as it is part of the existing rule at sequence num ${p.seq}`);
    return;
  }
  addAclEntry(acl, e, seq);
}
// numbered ACLs: standard 1-99 and 1300-1999, extended 100-199 and 2000-2699
for (const [range, type, syntax] of [['1-99', 'standard', STD], ['1300-1999', 'standard', STD], ['100-199', 'extended', EXT], ['2000-2699', 'extended', EXT]]) {
  def(G, 'RSM', `access-list @num:<${range}> ${syntax}`, (c, a) => {
    mod(c);
    if (c.neg) { delete c.cfg.acls[String(a.num)]; return; }
    const acl = aclFor(c, a.num, type), entry = aclEntry(a, type);
    if (type === 'standard') addStd(c, acl, entry);
    else addAclEntry(acl, entry);
  }, { no: `access-list @num:<${range}> [@x:LINE]` });
}
def(G, 'RSM', 'access-list @rnum:<1-2699> remark @rem:LINE', (c, a) => {
  mod(c);
  const type = isStdNum(a.rnum) ? 'standard' : isExtNum(a.rnum) ? 'extended' : null;
  if (!type) { c.out('% Invalid access list number'); return; }
  addAclEntry(aclFor(c, a.rnum, type), { remark: a.rem });
}, { no: false });
def(G, 'RSM', 'ip access-list {standard@std | extended@ext} @aclname:WORD', (c, a) => {
  mod(c);
  const name = a.aclname;
  const type = a.std ? 'standard' : 'extended';
  if (/^\d+$/.test(name)) {
    const n = +name;
    if ((type === 'standard' && !isStdNum(n)) || (type === 'extended' && !isExtNum(n))) { c.out('% Invalid access list name.'); return; }
  }
  if (c.neg) { delete c.cfg.acls[name]; return; }
  let acl = c.cfg.acls[name];
  if (acl && acl.type !== type) { c.out(`% A named ${acl.type} IP access list with this name already exists`); return; }
  if (!acl) acl = c.cfg.acls[name] = { type, num: /^\d+$/.test(name), entries: [] };
  c.s.enter(a.std ? 'sacl' : 'eacl', { acl: name });
});
// ----- NAT
def(G, 'R', 'ip nat inside source static @local:A.B.C.D @global:A.B.C.D', (c, a) => {
  mod(c);
  const st = c.cfg.nat.statics;
  if (c.neg) { c.cfg.nat.statics = st.filter((s) => !(s.local === a.local && s.global === a.global)); c.dev.rt.nat = c.dev.rt.nat.filter((t) => !(t.il === a.local && t.type === 'static')); return; }
  if (st.some((s) => s.local === a.local)) { c.out(`% ${a.local} already mapped (${a.local} -> ${st.find((s) => s.local === a.local).global})`); return; }
  st.push({ local: a.local, global: a.global });
  c.dev.rt.nat.push({ il: a.local, ig: a.global, type: 'static', simple: true, t: Date.now() });
});
def(G, 'R', 'ip nat inside source list @acl:WORD {pool @npool:WORD | interface @natif:IFACE} [overload]', (c, a) => {
  mod(c);
  const l = c.cfg.nat.lists;
  if (c.neg) { c.cfg.nat.lists = l.filter((r) => String(r.acl) !== String(a.acl)); return; }
  const r = { acl: a.acl, pool: a.npool || null, ifn: a.natif || null, overload: !!a.overload };
  const i = l.findIndex((x) => String(x.acl) === String(a.acl));
  if (i >= 0) l[i] = r; else l.push(r);
}, { no: 'ip nat inside source list @acl:WORD [@x:LINE]' });
def(G, 'R', 'ip nat pool @npool:WORD @start:A.B.C.D @end:A.B.C.D {netmask @nm:A.B.C.D | prefix-length @pl:<1-32>}', (c, a) => {
  mod(c);
  if (c.neg) { delete c.cfg.nat.pools[a.npool]; return; }
  const mask = a.nm || lenToMask(a.pl);
  if (maskLen(mask) == null) { c.out('%Bad netmask'); return; }
  if (ip2n(a.end) < ip2n(a.start)) { c.out('%End address less than start address'); return; }
  const len = maskLen(mask);
  if (netN(ip2n(a.start), len) !== netN(ip2n(a.end), len)) { c.out('%Start and end addresses on different subnets'); return; }
  c.cfg.nat.pools[a.npool] = { start: a.start, end: a.end, mask, pl: a.pl != null };
}, { no: 'ip nat pool @npool:WORD [@x:LINE]' });
// ----- management services
def(G, 'RSM', 'ntp server @ntps:A.B.C.D [prefer@prefer]', (c, a) => {
  mod(c);
  const l = c.cfg.ntp.servers;
  if (c.neg) { c.cfg.ntp.servers = l.filter((s) => s.ip !== a.ntps); return; }
  if (!l.some((s) => s.ip === a.ntps)) l.push({ ip: a.ntps, prefer: !!a.prefer });
}, { no: 'ntp server @ntps:A.B.C.D' });
def(G, 'RM', 'ntp master [@stratum:<1-15>]', (c, a) => { mod(c); c.cfg.ntp.master = c.neg ? null : (a.stratum || 8); });
def(G, 'RSM', 'ntp update-calendar', (c) => { mod(c); c.cfg.ntp.cal = !c.neg; });
const LV = '{emergencies|alerts|critical|errors|warnings|notifications|informational|debugging|@lnum:<0-7>}=lvl';
def(G, 'RSM', `logging {host @lh:A.B.C.D | @lh2:A.B.C.D}`, (c, a) => {
  mod(c);
  const h = a.lh || a.lh2;
  const l = c.cfg.logging.hosts;
  if (c.neg) { c.cfg.logging.hosts = l.filter((x) => x !== h); return; }
  if (!l.includes(h)) l.push(h);
});
const lvlNum = (v) => (typeof v === 'number' ? v : LEVELS.indexOf(v));
def(G, 'RSM', `logging trap [${LV}]`, (c, a) => { mod(c); c.cfg.logging.trap = c.neg ? 6 : a.lvl != null ? lvlNum(a.lvl) : 6; });
def(G, 'RSM', `logging console [${LV}]`, (c, a) => { mod(c); c.cfg.logging.console = c.neg ? false : a.lvl != null ? lvlNum(a.lvl) : 7; });
def(G, 'RSM', `logging buffered [@bsize:<4096-2147483647>] [${LV}]`, (c, a) => { mod(c); c.cfg.logging.buffered = c.neg ? null : { size: a.bsize || 4096, lvl: a.lvl != null ? lvlNum(a.lvl) : 7 }; });
def(G, 'RSM', 'logging on', (c) => { mod(c); c.cfg.logging.on = !c.neg; });
def(G, 'RSM', 'snmp-server community @comm:WORD [{ro|rw}=rw] [@sacl:WORD]', (c, a) => {
  mod(c);
  if (c.neg) { delete c.cfg.snmp.comms[a.comm]; return; }
  c.cfg.snmp.comms[a.comm] = { rw: a.rw || 'ro', acl: a.sacl || null };
}, { no: 'snmp-server community @comm:WORD [@x:LINE]' });
def(G, 'RSM', 'snmp-server location @loc:LINE', (c, a) => { mod(c); c.cfg.snmp.location = c.neg ? null : a.loc; }, { no: 'snmp-server location [@loc:LINE]' });
def(G, 'RSM', 'snmp-server contact @contact:LINE', (c, a) => { mod(c); c.cfg.snmp.contact = c.neg ? null : a.contact; }, { no: 'snmp-server contact [@contact:LINE]' });
def(G, 'RSM', 'snmp-server host @shost:A.B.C.D [version {1|2c|3 [{auth|noauth|priv}=sec]}=sv] @scomm:WORD', (c, a) => {
  mod(c);
  const l = c.cfg.snmp.hosts;
  if (c.neg) { c.cfg.snmp.hosts = l.filter((h) => h.ip !== a.shost); return; }
  l.push({ ip: a.shost, ver: a.sv || '1', comm: a.scomm });
}, { no: 'snmp-server host @shost:A.B.C.D [@x:LINE]' });
def(G, 'RSM', 'snmp-server enable traps', (c) => { mod(c); c.cfg.snmp.traps = !c.neg; });
def(G, 'RSM', 'cdp run', (c) => { mod(c); c.cfg.cdp = !c.neg; });
def(G, 'RSM', 'cdp timer @t:<5-254>', (c, a) => { mod(c); c.cfg.cdpTimer = c.neg ? null : a.t; }, { no: 'cdp timer [@t:<5-254>]' });
def(G, 'RSM', 'cdp holdtime @h:<10-255>', (c, a) => { mod(c); c.cfg.cdpHold = c.neg ? null : a.h; }, { no: 'cdp holdtime [@h:<10-255>]' });
def(G, 'RSM', 'lldp run', (c) => { mod(c); c.cfg.lldp = !c.neg; });
def(G, 'RSM', 'lldp timer @t:<5-65534>', (c, a) => { mod(c); c.cfg.lldpTimer = c.neg ? null : a.t; }, { no: 'lldp timer [@t:<5-65534>]' });
def(G, 'RSM', 'lldp holdtime @h:<0-65535>', (c, a) => { mod(c); c.cfg.lldpHold = c.neg ? null : a.h; }, { no: 'lldp holdtime [@h:<0-65535>]' });
// ----- SSH
function genKeys(c, bits) {
  const fq = c.cfg.hostname + '.' + c.cfg.domainName;
  const out = [];
  if (bits < 360 || bits > 4096) { return ['% Key size must be between 360 and 4096 bits']; }
  out.push(`% Generating ${bits} bit RSA keys, keys will be non-exportable...`, { delay: bits >= 2048 ? 1400 : 600 }, '[OK] (elapsed time was 1 seconds)');
  const first = !c.cfg.rsa;
  c.cfg.rsa = { bits, name: fq };
  c.dev.rt.modified = true;
  if (first) c.net.emit(c.dev.id, `%SSH-5-ENABLED: SSH ${bits >= 768 && c.cfg.sshVer !== 1 ? (c.cfg.sshVer === 2 ? '2.0' : '1.99') : '1.5'} has been enabled`, { sev: 5, delay: 300 });
  return out;
}
def(G, 'RSM', 'crypto key generate rsa [general-keys] [modulus @bits:<360-4096>]', (c, a) => {
  if (c.cfg.hostname === 'Router' || c.cfg.hostname === 'Switch') { c.out(`% Please define a hostname other than ${c.cfg.hostname}.`); return; }
  if (!c.cfg.domainName) { c.out('% Please define a domain-name first.'); return; }
  const fq = c.cfg.hostname + '.' + c.cfg.domainName;
  const go = () => {
    if (a.bits) return [`The name for the keys will be: ${fq}`, '', `% The key modulus size is ${a.bits} bits`, ...genKeys(c, a.bits)];
    c.s.ask('How many bits in the modulus [512]: ', (v) => {
      const b = v.trim() ? +v.trim() : 512;
      if (!Number.isInteger(b)) return ['% Invalid key size'];
      return genKeys(c, b);
    });
    return [`The name for the keys will be: ${fq}`, 'Choose the size of the key modulus in the range of 360 to 4096 for your', '  General Purpose Keys. Choosing a key modulus greater than 512 may take', '  a few minutes.', ''];
  };
  if (c.cfg.rsa) {
    c.out(`% You already have RSA keys defined named ${c.cfg.rsa.name}.`);
    c.s.ask('% Do you really want to replace them? [yes/no]: ', (v) => (/^y/i.test(v.trim()) ? go() : []));
    return;
  }
  c.out(...go());
}, { no: false });
def(G, 'RSM', 'crypto key zeroize rsa', (c) => {
  if (!c.cfg.rsa) { c.out('% No Signature RSA Keys found in configuration.'); return; }
  c.s.ask('% All keys will be removed.\n% All router certs issued using these keys will also be removed.\nDo you really want to remove these keys? [yes/no]: ', (v) => {
    if (!/^y/i.test(v.trim())) return [];
    c.cfg.rsa = null;
    c.net.emit(c.dev.id, '%SSH-5-DISABLED: SSH 1.99 has been disabled', { sev: 5 });
    return [];
  });
}, { no: false });
def(G, 'RSM', 'ip ssh version {1|2}=sshv', (c, a) => {
  mod(c);
  if (c.neg) { c.cfg.sshVer = null; return; }
  c.cfg.sshVer = +a.sshv;
  if (a.sshv === '2' && (!c.cfg.rsa || c.cfg.rsa.bits < 768)) c.out('Please create RSA keys to enable SSH (and of atleast 768 bits for SSH v2).');
}, { no: 'ip ssh version [{1|2}=sshv]' });
def(G, 'RSM', 'ip ssh time-out @sto:<1-120>', (c, a) => { mod(c); c.cfg.sshTimeout = c.neg ? 120 : a.sto; }, { no: 'ip ssh time-out [@sto:<1-120>]' });
def(G, 'RSM', 'ip ssh authentication-retries @sr:<0-5>', (c, a) => { mod(c); c.cfg.sshRetries = c.neg ? 3 : a.sr; }, { no: 'ip ssh authentication-retries [@sr:<0-5>]' });
// ----- errdisable, MAC table, clock
def(G, 'SM', 'errdisable recovery cause {psecure-violation|bpduguard|all|channel-misconfig|dhcp-rate-limit|arp-inspection|link-flap|security-violation}=cause', (c, a) => {
  mod(c);
  const set = new Set(c.cfg.errRec.causes);
  const all = ['psecure-violation', 'bpduguard', 'channel-misconfig', 'dhcp-rate-limit', 'arp-inspection', 'link-flap', 'security-violation'];
  for (const x of a.cause === 'all' ? all : [a.cause]) c.neg ? set.delete(x) : set.add(x);
  c.cfg.errRec.causes = [...set];
});
def(G, 'SM', 'errdisable recovery interval @sec:<30-86400>', (c, a) => { mod(c); c.cfg.errRec.interval = c.neg ? 300 : a.sec; }, { no: 'errdisable recovery interval [@sec:<30-86400>]' });
def(G, 'SM', 'mac address-table static @maddr:H.H.H vlan @v:<1-4094> interface @if:IFACE', (c, a) => {
  mod(c);
  const l = c.cfg.macStatic;
  if (c.neg) { c.cfg.macStatic = l.filter((m) => !(m.mac === a.maddr && m.vlan === a.v)); return; }
  l.push({ mac: a.maddr, vlan: a.v, port: a.if });
}, { no: 'mac address-table static @maddr:H.H.H vlan @v:<1-4094> [@x:LINE]' });
def(G, 'SM', 'mac address-table aging-time @age:<0-1000000>', (c, a) => { mod(c); c.cfg.macAge = c.neg ? null : a.age; }, { no: 'mac address-table aging-time [@age:<0-1000000>]' });
def(G, 'RSM', 'clock timezone @tz:WORD @hoff:WORD [@moff:<0-59>]', (c, a) => {
  mod(c);
  if (c.neg) { c.cfg.tz = null; return; }
  const h = parseInt(a.hoff, 10);
  if (!/^-?\d{1,2}$/.test(a.hoff) || h < -23 || h > 23) { c.out('% Invalid input detected at \'^\' marker.'); return; }
  c.cfg.tz = { name: a.tz, off: h + (a.moff || 0) / 60 * Math.sign(h || 1), h, m: a.moff || 0 };
}, { no: 'clock timezone [@x:LINE]' });
def(G, 'RSM', 'clock summer-time @stz:WORD recurring', (c, a) => { mod(c); c.cfg.summer = c.neg ? null : a.stz; }, { no: 'clock summer-time [@x:LINE]' });
