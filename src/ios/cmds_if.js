// Interface configuration commands (config-if, config-subif, config-if-range).
import { def } from './grammar.js';
import { ip2n, n2ip, maskLen, netN, bcastN, parseList, fmtList, v6prefix } from '../core/util.js';
import { ifType, ifNum, isSub, parentOf, shortIf } from './ifnames.js';
import { swDefaults, l3defaults, newIface } from './device.js';
import { vlanTouch } from './cmds_util.js';
const IF = 'if,range';
const IFS = 'if,subif,range';
const mod = (c) => { c.dev.rt.modified = true; };
// runs a command handler on every interface being configured (one interface, or all of an `interface range`)
const each = (c, fn) => { mod(c); for (const n of c.ctx.ifs) { const i = c.dev.ensureIf(n); const r = fn(i, n); if (r === false) break; } propagate(c); };
const L2_KEYS = ['sw', 'mode', 'noneg', 'acc', 'voice', 'native', 'allowed', 'trEnc'];
// settings on a port-channel interface are copied to its member ports, as IOS does
function propagate(c) {
  for (const n of c.ctx.ifs) {
    if (ifType(n) !== 'Port-channel') continue;
    const po = c.cfg.ifaces[n];
    if (!po) continue;
    const id = +ifNum(n);
    for (const m of Object.keys(c.cfg.ifaces)) {
      const i = c.cfg.ifaces[m];
      if (!i.cg || i.cg.id !== id) continue;
      for (const k of L2_KEYS) if (k in po) i[k] = po[k];
      i.shut = i.shut && po.shut;
    }
  }
}
// refuses a switchport command on a router or a routed port; true when the port can take it
const l2only = (c, i, n) => {
  if (c.dev.kind === 'router' || i.sw === undefined) { c.out('% Invalid input detected at \'^\' marker.'); return false; }
  if (i.sw === false) { c.out(`% Command rejected: ${n} is not a switching port.`); return false; }
  return true;
};
def('if,subif,range', 'RSM', 'exit', (c) => c.s.enter('config'), { no: false });
def(IFS, 'RSM', 'description @desc:LINE', (c, a) => each(c, (i) => { i.desc = c.neg ? null : a.desc; }), { no: 'description [@desc:LINE]' });
def(IFS, 'RSM', 'shutdown', (c) => each(c, (i, n) => {
  i.shut = !c.neg;
  if (c.neg) delete c.dev.rt.errdis[n];
  if (c.neg && ifType(n) === 'Port-channel') {
    for (const m of Object.keys(c.cfg.ifaces)) { const x = c.cfg.ifaces[m]; if (x.cg && x.cg.id === +ifNum(n)) { delete c.dev.rt.errdis[m]; } }
  }
}));
// ----- IPv4
def(IFS, 'RSM', 'ip address @ipa:A.B.C.D @maska:A.B.C.D [secondary]', (c, a) => each(c, (i, n) => {
  a = { ...a, ip: a.ipa, mask: a.maska };
  if (c.dev.kind !== 'router' && i.sw === true && !['Vlan', 'Loopback'].includes(ifType(n))) {
    if (c.dev.kind === 'switch') c.out('% Invalid input detected at \'^\' marker.');
    else c.out('% IP addresses may not be configured on L2 links.');
    return false;
  }
  if (c.neg) { if (a.secondary) i.sec = (i.sec || []).filter((s) => s.addr !== a.ip); else { i.ip = null; i.sec = []; i.ipDhcp = false; } return; }
  const len = maskLen(a.mask);
  if (len === null || len === 0) { c.out(`Bad mask 0x${(ip2n(a.mask) >>> 0).toString(16).toUpperCase()} for address ${a.ip}`); return false; }
  const ipn = ip2n(a.ip);
  if (len < 31 && (ipn === netN(ipn, len) || ipn === bcastN(ipn, len))) { c.out(`Bad mask /${len} for address ${a.ip}`); return false; }
  if (isSub(n) && !i.enc) {
    c.out('', '% Configuring IP routing on a LAN subinterface is only allowed if that', 'subinterface is already configured as part of an IEEE 802.10, IEEE 802.1Q,', 'or ISL vLAN.', '');
    return false;
  }
  for (const [m, o] of Object.entries(c.cfg.ifaces)) {
    if (m === n || !o.ip) continue;
    const l2 = maskLen(o.ip.mask);
    const ml = Math.min(len, l2);
    if (netN(ipn, ml) === netN(ip2n(o.ip.addr), ml)) { c.out(`% ${n2ip(netN(ipn, len))} overlaps with ${m}`); return false; }
  }
  if (a.secondary) {
    if (!i.ip) { c.out(`% Secondary address cannot be configured without a primary`); return false; }
    i.sec = (i.sec || []).filter((s) => s.addr !== a.ip).concat([{ addr: a.ip, mask: a.mask }]);
  } else { i.ip = { addr: a.ip, mask: a.mask }; i.ipDhcp = false; }
}), { no: 'ip address [@ipa:A.B.C.D @maska:A.B.C.D [secondary]]' });
def(IFS, 'R', 'ip address dhcp', (c) => each(c, (i) => { i.ipDhcp = !c.neg; if (!c.neg) i.ip = null; }), { no: false });
def(IFS, 'RSM', 'ip helper-address @helper:A.B.C.D', (c, a) => each(c, (i) => {
  i.helper = i.helper || [];
  if (c.neg) i.helper = i.helper.filter((h) => h !== a.helper);
  else if (!i.helper.includes(a.helper)) i.helper.push(a.helper);
}), { no: 'ip helper-address [@helper:A.B.C.D]' });
def(IFS, 'RSM', 'ip access-group @acl:WORD {in|out}=dir', (c, a) => each(c, (i, n) => {
  if (i.sw === true && c.dev.kind !== 'router' && ifType(n) !== 'Vlan') { c.out('% Access-group is not supported on switchports in this simulator; apply ACLs to routed or SVI interfaces'); return false; }
  const k = a.dir === 'in' ? 'aclIn' : 'aclOut';
  if (c.neg) { if (!a.acl || String(i[k]) === String(a.acl)) i[k] = null; return; }
  i[k] = a.acl;
}), { no: 'ip access-group [@acl:WORD] {in|out}=dir' });
def(IFS, 'R', 'ip nat {inside|outside}=side', (c, a) => each(c, (i) => { i.nat = c.neg ? null : a.side; }));
def(IFS, 'RSM', 'ip proxy-arp', (c) => each(c, (i) => { i.proxyArp = !c.neg; }));
def(IFS, 'RSM', 'ip mtu @mtu:<68-1500>', (c, a) => each(c, (i) => { i.mtu = c.neg ? null : a.mtu; }), { no: 'ip mtu [@mtu:<68-1500>]' });
def(IFS, 'RM', 'ip dhcp relay information trusted', (c) => each(c, (i) => { i.relayTrust = !c.neg; }));
def(IFS, 'RSM', 'bandwidth @bw:<1-10000000>', (c, a) => each(c, (i) => { i.bw = c.neg ? null : a.bw; }), { no: 'bandwidth [@bw:<1-10000000>]' });
def(IF, 'RSM', 'duplex {auto|full|half}=dup', (c, a) => each(c, (i, n) => {
  if (['Vlan', 'Loopback', 'Port-channel'].includes(ifType(n))) { c.out('% Invalid input detected at \'^\' marker.'); return false; }
  i.duplex = c.neg ? 'auto' : a.dup;
}), { no: 'duplex [{auto|full|half}=dup]' });
def(IF, 'RSM', 'speed {10|100|1000|auto}=spd', (c, a) => each(c, (i, n) => {
  if (['Vlan', 'Loopback', 'Port-channel'].includes(ifType(n))) { c.out('% Invalid input detected at \'^\' marker.'); return false; }
  if (a.spd === '1000' && ifType(n) === 'FastEthernet') { c.out('% Invalid input detected at \'^\' marker.'); return false; }
  i.speed = c.neg ? 'auto' : a.spd;
}), { no: 'speed [{10|100|1000|auto}=spd]' });
// ----- OSPF interface settings
def(IFS, 'RM', 'ip ospf @pid:<1-65535> area @oarea:WORD', (c, a) => each(c, (i) => {
  a = { ...a, area: a.oarea };
  if (c.neg) { if (i.ospf) { delete i.ospf.pid; delete i.ospf.area; } return; }
  const ar = /^\d+$/.test(a.area) ? +a.area : /^\d+\.\d+\.\d+\.\d+$/.test(a.area) ? a.area : null;
  if (ar === null) { c.out('% Invalid input detected at \'^\' marker.'); return false; }
  i.ospf = i.ospf || {};
  i.ospf.pid = a.pid;
  i.ospf.area = ar;
  if (!c.cfg.ospf[a.pid]) c.cfg.ospf[a.pid] = { rid: null, networks: [], passive: [], passiveDefault: false, nonPassive: [], refbw: 100, defaultInfo: null, maxPaths: 4, distance: null };
}), { no: 'ip ospf @pid:<1-65535> area [@oarea:WORD]' });
// a handler for an `ip ospf ...` interface setting
const ospfSet = (key) => (c, a) => each(c, (i) => { i.ospf = i.ospf || {}; if (c.neg) delete i.ospf[key]; else i.ospf[key] = a[key]; });
def(IFS, 'RM', 'ip ospf cost @cost:<1-65535>', ospfSet('cost'), { no: 'ip ospf cost [@cost:<1-65535>]' });
def(IFS, 'RM', 'ip ospf priority @prio:<0-255>', ospfSet('prio'), { no: 'ip ospf priority [@prio:<0-255>]' });
def(IFS, 'RM', 'ip ospf hello-interval @hello:<1-65535>', ospfSet('hello'), { no: 'ip ospf hello-interval [@hello:<1-65535>]' });
def(IFS, 'RM', 'ip ospf dead-interval @dead:<1-65535>', ospfSet('dead'), { no: 'ip ospf dead-interval [@dead:<1-65535>]' });
def(IFS, 'RM', 'ip ospf network {point-to-point|broadcast}=net', (c, a) => each(c, (i) => { i.ospf = i.ospf || {}; if (c.neg) delete i.ospf.net; else i.ospf.net = a.net; }), { no: 'ip ospf network [{point-to-point|broadcast}=net]' });
// ----- IPv6
def(IFS, 'RSM', 'ipv6 address @v6:X:X:X:X::X/<0-128> [eui-64]', (c, a) => each(c, (i) => {
  const p = v6prefix(a.v6);
  i.v6 = i.v6 || [];
  const addr = a.v6.split('/')[0];
  if (c.neg) { i.v6 = i.v6.filter((x) => !(x.addr.toLowerCase() === addr.toLowerCase() && x.len === p.len)); return; }
  if (!i.v6.some((x) => x.addr.toLowerCase() === addr.toLowerCase() && x.len === p.len)) i.v6.push({ addr, len: p.len, eui: !!a['eui-64'] });
}), { no: 'ipv6 address [@v6:X:X:X:X::X/<0-128> [eui-64]]' });
def(IFS, 'RSM', 'ipv6 address @v6ll:X:X:X:X::X link-local', (c, a) => each(c, (i) => {
  if (!/^fe[89ab]/i.test(a.v6ll)) { c.out('% Invalid link-local address'); return false; }
  i.v6ll = c.neg ? null : a.v6ll;
}));
def(IFS, 'RSM', 'ipv6 address autoconfig [default]', (c) => each(c, (i) => { i.v6auto = !c.neg; }));
def(IFS, 'RSM', 'ipv6 enable', (c) => each(c, (i) => { i.v6en = !c.neg; }));
// ----- HSRP
def(IFS, 'RM', 'standby version {1|2}=sv', (c, a) => each(c, (i) => {
  i.hsrp = i.hsrp || { ver: 1, groups: {} };
  i.hsrp.ver = c.neg ? 1 : +a.sv;
}), { no: 'standby version [{1|2}=sv]' });
def(IFS, 'RM', 'standby [@grp:<0-4095>] {ip [@vip:A.B.C.D [secondary@vsec]] | priority @prio:<0-255> | preempt [delay [minimum] @pd:<0-3600>] | timers @th:<1-254> @thold:<1-255> | name @gname:WORD}', (c, a) => each(c, (i) => {
  if (!i.ip && !c.neg && a.ip) { c.out('% Warning: address is not within a subnet on this interface'); }
  i.hsrp = i.hsrp || { ver: 1, groups: {} };
  const g = a.grp ?? 0;
  if (i.hsrp.ver === 1 && g > 255) { c.out('% Invalid group number for HSRP version 1; use standby version 2 for groups above 255'); return false; }
  const G = (i.hsrp.groups[g] = i.hsrp.groups[g] || {});
  if (a.ip) {
    if (c.neg) { delete i.hsrp.groups[g]; return; }
    if (a.vip) {
      if (i.ip && netN(ip2n(a.vip), maskLen(i.ip.mask)) !== netN(ip2n(i.ip.addr), maskLen(i.ip.mask))) { c.out(`% Address ${a.vip} in group ${g} not within a subnet on this interface`); return false; }
      G.vip = a.vip;
    }
  }
  if (a.priority) { if (c.neg) delete G.prio; else G.prio = a.prio; }
  if (a.preempt) G.preempt = !c.neg;
  if (a.timers) G.timers = c.neg ? null : [a.th, a.thold];
  if (a.name) G.name = c.neg ? null : a.gname;
}), { no: 'standby [@grp:<0-4095>] {ip [@vip:A.B.C.D] | priority [@prio:<0-255>] | preempt [@x:LINE] | timers [@x2:LINE] | name [@gname:WORD]}' });
// ----- switchport
def(IF, 'M', 'switchport', (c) => each(c, (i, n) => {
  if (c.neg) {
    if (i.sw === false) return;
    if (i.cg) {
      const po = c.cfg.ifaces['Port-channel' + i.cg.id];
      if (po && po.sw !== false) { c.out(`Command rejected (Port-channel${i.cg.id}, ${n}): Either port is L2 and port-channel is L3, or vice-versa`); return false; }
    }
    Object.assign(i, l3defaults(), { sw: false });
    i.ospf = {};
    return;
  }
  if (i.sw === true) return;
  Object.assign(i, swDefaults(c.dev), { ip: null, sec: [] });
}));
def(IF, 'SM', 'switchport mode {access|trunk|dynamic {auto|desirable}=dyn}=sm', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  if (c.neg) { i.mode = 'dynamic auto'; return; }
  const m = a.sm === 'dynamic' ? 'dynamic ' + a.dyn : a.sm;
  if (m === 'trunk' && c.dev.model === '3650' && i.trEnc !== 'dot1q') {
    c.out(`Command rejected: An interface whose trunk encapsulation is "Auto" can not be configured to "trunk" mode.`);
    return false;
  }
  if (m.startsWith('dynamic') && i.ps && i.ps.on) { c.out(`Command rejected: ${n} is a port security port.`); return false; }
  if (m.startsWith('dynamic') && i.noneg) { c.out(`Conflict between 'nonegotiate' and 'dynamic' status on this interface: ${shortIf(n)}`); return false; }
  i.mode = m;
}), { no: 'switchport mode [@x:LINE]' });
def(IF, 'SM', 'switchport access vlan @vlan:<1-4094>', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  if (c.neg) { i.acc = 1; return; }
  const vdb = c.dev.vdb;
  if (!vdb.vlans[a.vlan]) {
    if (vdb.vtp.mode === 'client') { c.out(`% Access VLAN does not exist. Port will be inactive until VLAN ${a.vlan} is learned through VTP.`); }
    else if (a.vlan > 1005 && vdb.vtp.mode !== 'transparent') { c.out('% Access VLAN does not exist. Extended VLANs can only be created in VTP transparent mode.'); }
    else { c.out(`% Access VLAN does not exist. Creating vlan ${a.vlan}`); vdb.vlans[a.vlan] = { name: 'VLAN' + String(a.vlan).padStart(4, '0') }; vlanTouch(c.dev); }
  }
  i.acc = a.vlan;
}), { no: 'switchport access vlan [@vlan:<1-4094>]' });
def(IF, 'SM', 'switchport trunk native vlan @native:<1-4094>', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  i.native = c.neg ? 1 : a.native;
}), { no: 'switchport trunk native vlan [@native:<1-4094>]' });
def(IF, 'SM', 'switchport trunk allowed vlan {@vlist:VLANLIST | add @addl:VLANLIST | remove @reml:VLANLIST | except @excl:VLANLIST | all@all | none@none}', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  const cur = i.allowed == null ? null : parseList(i.allowed) || [];
  const full = () => { const r = []; for (let v = 1; v <= 4094; v++) r.push(v); return r; };
  if (c.neg || a.all) { i.allowed = null; return; }
  if (a.none) { i.allowed = ''; return; }
  if (a.vlist) { i.allowed = fmtList(a.vlist); return; }
  if (a.except) { const ex = new Set(a.excl); i.allowed = fmtList(full().filter((v) => !ex.has(v))); return; }
  if (a.add) { const base = cur || full(); i.allowed = fmtList([...base, ...a.addl]); if (i.allowed === '1-4094') i.allowed = null; return; }
  if (a.remove) { const rm = new Set(a.reml); i.allowed = fmtList((cur || full()).filter((v) => !rm.has(v))); }
}), { no: 'switchport trunk allowed vlan [@x:LINE]' });
def(IF, 'M', 'switchport trunk encapsulation {dot1q|isl|negotiate}=enc', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  if (a.enc === 'isl') { c.out('% ISL is not supported on this platform. Use dot1q.'); return false; }
  if (c.neg || a.enc === 'negotiate') {
    if (i.mode === 'trunk') { c.out('Command rejected: An interface whose trunk encapsulation is "Auto" can not be configured to "trunk" mode.'); return false; }
    i.trEnc = 'negotiate';
    return;
  }
  i.trEnc = 'dot1q';
}), { no: 'switchport trunk encapsulation [@x:LINE]' });
def(IF, 'SM', 'switchport nonegotiate', (c) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  if (!c.neg && i.mode.startsWith('dynamic')) { c.out(`Conflict between 'nonegotiate' and 'dynamic' status on this interface: ${shortIf(n)}`); return false; }
  i.noneg = !c.neg;
}));
def(IF, 'SM', 'switchport voice vlan @voice:<1-4094>', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  if (c.neg) { i.voice = null; return; }
  const vdb = c.dev.vdb;
  if (!vdb.vlans[a.voice] && vdb.vtp.mode !== 'client') { c.out(`% Voice VLAN does not exist. Creating vlan ${a.voice}`); vdb.vlans[a.voice] = { name: 'VLAN' + String(a.voice).padStart(4, '0') }; vlanTouch(c.dev); }
  i.voice = a.voice;
}), { no: 'switchport voice vlan [@voice:<1-4094>]' });
def(IF, 'SM', 'switchport host', (c) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  c.out('switchport mode will be set to access', 'spanning-tree portfast will be enabled', 'channel group will be disabled', '');
  i.mode = 'access';
  i.stp.pf = true;
  i.cg = null;
}), { no: false });
// ----- port security
const ps0 = () => ({ on: false, max: 1, viol: 'shutdown', stickyOn: false, sticky: [], macs: [] });
def(IF, 'SM', 'switchport port-security', (c) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  if (c.neg) { if (i.ps) i.ps.on = false; delete c.dev.rt.psec[n]; return; }
  if (i.mode.startsWith('dynamic')) { c.out(`Command rejected: ${n} is a dynamic port.`); return false; }
  i.ps = i.ps || ps0();
  i.ps.on = true;
}));
def(IF, 'SM', 'switchport port-security maximum @max:<1-132> [vlan [{access|voice}]]', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  i.ps = i.ps || ps0();
  i.ps.max = c.neg ? 1 : a.max;
}), { no: 'switchport port-security maximum [@max:<1-132>]' });
def(IF, 'SM', 'switchport port-security violation {protect|restrict|shutdown}=viol', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  i.ps = i.ps || ps0();
  i.ps.viol = c.neg ? 'shutdown' : a.viol;
}), { no: 'switchport port-security violation [{protect|restrict|shutdown}=viol]' });
def(IF, 'SM', 'switchport port-security mac-address sticky [@smac:H.H.H [vlan @sv:<1-4094>]]', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  i.ps = i.ps || ps0();
  if (a.smac) {
    if (c.neg) i.ps.sticky = i.ps.sticky.filter((x) => x.mac !== a.smac);
    else if (!i.ps.sticky.some((x) => x.mac === a.smac)) i.ps.sticky.push({ mac: a.smac, vlan: a.sv || i.acc || 1 });
    return;
  }
  i.ps.stickyOn = !c.neg;
  if (!c.neg) {
    // dynamically learned addresses become sticky
    const rt = c.dev.rt.psec[n];
    if (rt && rt.learned.length) { for (const m of rt.learned) i.ps.sticky.push({ mac: m, vlan: i.acc || 1 }); rt.learned = []; }
  } else { i.ps.sticky = []; }
}));
def(IF, 'SM', 'switchport port-security mac-address @pmac:H.H.H [vlan @pv:<1-4094>]', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  i.ps = i.ps || ps0();
  if (c.neg) { i.ps.macs = i.ps.macs.filter((x) => x.mac !== a.pmac); return; }
  if (i.ps.macs.length + i.ps.sticky.length >= i.ps.max) { c.out(`Total secure mac-addresses on interface ${n} has reached maximum limit.`); return false; }
  i.ps.macs.push({ mac: a.pmac, vlan: a.pv || i.acc || 1 });
}));
def(IF, 'SM', 'switchport port-security aging {time @at:<0-1440> | type {absolute|inactivity}=atype | static@astatic}', (c, a) => each(c, (i) => {
  i.ps = i.ps || ps0();
  if (a.time) i.ps.age = c.neg ? null : a.at;
  if (a.type) i.ps.ageType = c.neg ? null : a.atype;
}), { no: 'switchport port-security aging {time [@at:<0-1440>] | type [@x:LINE] | static}' });
// ----- spanning tree (interface)
const PF_WARN = () => ['%Warning: portfast should only be enabled on ports connected to a single', ' host. Connecting hubs, concentrators, switches, bridges, etc... to this', ' interface  when portfast is enabled, can cause temporary bridging loops.', ' Use with CAUTION', ''];
def(IF, 'SM', 'spanning-tree portfast [{trunk@pft | disable@pfd | edge@pfe [trunk@pfet]}]', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  if (c.neg) { i.stp.pf = null; return; }
  if (a.pfd) { i.stp.pf = 'disable'; return; }
  i.stp.pf = a.pft || a.pfet ? 'trunk' : a.pfe ? 'edge' : true;
  c.out(...PF_WARN());
  if (i.stp.pf !== 'trunk' && i.mode !== 'access') c.out(`%Portfast has been configured on ${n} but will only`, ' have effect when the interface is in a non-trunking mode.');
}), { no: 'spanning-tree portfast [@x:LINE]' });
def(IF, 'SM', 'spanning-tree bpduguard {enable|disable}=bg', (c, a) => each(c, (i, n) => { if (!l2only(c, i, n)) return false; i.stp.bg = c.neg ? null : a.bg === 'enable'; }), { no: 'spanning-tree bpduguard [{enable|disable}=bg]' });
def(IF, 'SM', 'spanning-tree bpdufilter {enable|disable}=bf', (c, a) => each(c, (i, n) => { if (!l2only(c, i, n)) return false; i.stp.bf = c.neg ? null : a.bf === 'enable'; }), { no: 'spanning-tree bpdufilter [{enable|disable}=bf]' });
def(IF, 'SM', 'spanning-tree guard {root|loop|none}=guard', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  i.stp.guard = c.neg || a.guard === 'none' ? null : a.guard;
  if (!c.neg && a.guard === 'root') c.out(`Root guard enabled on port ${n}.`);
  if (!c.neg && a.guard === 'loop') c.out(`Loop guard enabled on port ${n}.`);
}), { no: 'spanning-tree guard [{root|loop|none}=guard]' });
def(IF, 'SM', 'spanning-tree cost @cost:<1-200000000>', (c, a) => each(c, (i, n) => { if (!l2only(c, i, n)) return false; i.stp.cost = c.neg ? null : a.cost; }), { no: 'spanning-tree cost [@cost:<1-200000000>]' });
def(IF, 'SM', 'spanning-tree port-priority @pp:<0-240>', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  if (!c.neg && a.pp % 16) { c.out('% Port Priority in increments of 16 is required', '% Allowed values are:', '  0   16  32  48  64  80  96  112 128 144 160 176 192 208 224 240'); return false; }
  i.stp.prio = c.neg ? null : a.pp;
}), { no: 'spanning-tree port-priority [@pp:<0-240>]' });
def(IF, 'SM', 'spanning-tree vlan @vlans:VLANLIST {cost @vcost:<1-200000000> | port-priority @vpp:<0-240>}', (c, a) => each(c, (i, n) => {
  if (!l2only(c, i, n)) return false;
  i.stp.vcost = i.stp.vcost || {};
  i.stp.vprio = i.stp.vprio || {};
  for (const v of a.vlans) {
    if (a.cost) { if (c.neg) delete i.stp.vcost[v]; else i.stp.vcost[v] = a.vcost; }
    if (a['port-priority']) {
      if (!c.neg && a.vpp % 16) { c.out('% Port Priority in increments of 16 is required'); return false; }
      if (c.neg) delete i.stp.vprio[v]; else i.stp.vprio[v] = a.vpp;
    }
  }
}), { no: 'spanning-tree vlan @vlans:VLANLIST {cost [@vcost:<1-200000000>] | port-priority [@vpp:<0-240>]}' });
def(IF, 'SM', 'spanning-tree link-type {point-to-point|shared}=lt', (c, a) => each(c, (i, n) => { if (!l2only(c, i, n)) return false; i.stp.link = c.neg ? null : a.lt; }), { no: 'spanning-tree link-type [@x:LINE]' });
// ----- EtherChannel
const PROTO = { active: 'lacp', passive: 'lacp', desirable: 'pagp', auto: 'pagp', on: 'none' };
def(IF, 'SM', 'channel-group @group:<1-48> mode {active|passive|desirable|auto [non-silent]|on}=cgm', (c, a) => {
  mod(c);
  const po = 'Port-channel' + a.group;
  for (const n of c.ctx.ifs) {
    const i = c.cfg.ifaces[n];
    if (ifType(n) === 'Port-channel' || ifType(n) === 'Vlan') { c.out('% Invalid input detected at \'^\' marker.'); return; }
    if (c.neg) { i.cg = null; continue; }
    const pi = c.cfg.ifaces[po];
    // protocol must match existing members
    const others = Object.entries(c.cfg.ifaces).filter(([m, x]) => m !== n && x.cg && x.cg.id === a.group);
    if (others.length && PROTO[others[0][1].cg.mode] !== PROTO[a.cgm]) {
      c.out(`Command rejected (Channel protocol mismatch for interface ${n} in group ${a.group}): the interface can not be added to the channel group`);
      return;
    }
    if (pi && (pi.sw === false) !== (i.sw === false)) {
      c.out(`Command rejected (${po}, ${shortIf(n)}): Either port is L2 and port-channel is L3, or vice-versa`);
      return;
    }
    if (!pi) {
      c.out(`Creating a port-channel interface ${po}`, '');
      const p = newIface(c.dev, po);
      if (i.sw === false) Object.assign(p, l3defaults(), { sw: false });
      else for (const k of ['sw', 'mode', 'noneg', 'acc', 'voice', 'native', 'allowed', 'trEnc']) p[k] = i[k];
      c.cfg.ifaces[po] = p;
    } else if (pi.sw !== false) { for (const k of ['sw', 'mode', 'noneg', 'acc', 'voice', 'native', 'allowed', 'trEnc']) i[k] = pi[k]; }
    i.cg = { id: a.group, mode: a.cgm };
  }
}, { no: 'channel-group [@x:LINE]' });
// ----- subinterfaces
def('subif', 'R', 'encapsulation dot1Q @vlan:<1-4094> [native]', (c, a) => {
  mod(c);
  const n = c.ctx.ifs[0];
  const i = c.cfg.ifaces[n];
  if (c.neg) { i.enc = null; i.ip = null; return; }
  const parent = parentOf(n);
  for (const [m, x] of Object.entries(c.cfg.ifaces)) {
    if (m !== n && isSub(m) && parentOf(m) === parent && x.enc && x.enc.vlan === a.vlan) { c.out(`Configuration of multiple subinterfaces of the same main`, `interface with the same VID (${a.vlan}) is not permitted.`, `This VID is already configured on ${m}.`); return; }
  }
  i.enc = { vlan: a.vlan, native: !!a.native };
}, { no: 'encapsulation dot1Q [@x:LINE]' });
// ----- DHCP snooping / DAI / discovery
def(IF, 'SM', 'ip dhcp snooping trust', (c) => each(c, (i, n) => { if (!l2only(c, i, n)) return false; i.snoopTrust = !c.neg; }));
def(IF, 'SM', 'ip dhcp snooping limit rate @rate:<1-2048>', (c, a) => each(c, (i, n) => { if (!l2only(c, i, n)) return false; i.snoopRate = c.neg ? null : a.rate; }), { no: 'ip dhcp snooping limit rate [@rate:<1-2048>]' });
def(IF, 'SM', 'ip arp inspection trust', (c) => each(c, (i, n) => { if (!l2only(c, i, n)) return false; i.daiTrust = !c.neg; }));
def(IF, 'SM', 'ip arp inspection limit rate @darate:<0-2048>', (c, a) => each(c, (i) => { i.daiRate = c.neg ? null : a.darate; }), { no: 'ip arp inspection limit [@x:LINE]' });
def(IFS, 'RSM', 'cdp enable', (c) => each(c, (i) => { i.cdp = !c.neg; }));
def(IF, 'RSM', 'lldp transmit', (c) => each(c, (i) => { i.lldpT = !c.neg; }));
def(IF, 'RSM', 'lldp receive', (c) => each(c, (i) => { i.lldpR = !c.neg; }));
def(IF, 'RSM', 'mdix auto', () => {});
def(IF, 'RSM', 'load-interval @li:<30-600>', () => {}, { no: 'load-interval [@li:<30-600>]' });
def(IF, 'SM', 'storm-control {broadcast|multicast|unicast}=sct level @scl:WORD', () => {}, { no: 'storm-control [@x:LINE]' });
