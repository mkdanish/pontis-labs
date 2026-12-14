// Renders a device configuration as IOS running-config / startup-config text.
import { MODELS, ifType, isSub, sortIfs } from './ifnames.js';
import { fmtList } from '../core/util.js';
import { entryText } from '../net/acl.js';
import { LEVELS } from './cmds_util.js';
// a password as `show running-config` prints it: plain text, or `7` and its type 7 text
const pwText = (o) => (o.enc7 ? '7 ' + o.enc7 : o.pw);
// a secret as `show running-config` prints it: its type (5, 8 or 9) and its hash
function secretText(o) { return `${o.t || 5} ${o.hash}`; }
// the lines of one interface section
function ifaceLines(dev, cfg, n) {
  const i = cfg.ifaces[n];
  const L = [`interface ${n}`];
  const t = ifType(n);
  const isRouterPhys = dev.kind === 'router' && !isSub(n) && t !== 'Loopback';
  const l2 = i.sw === true;
  if (i.desc) L.push(` description ${i.desc}`);
  if (i.enc) L.push(` encapsulation dot1Q ${i.enc.vlan}${i.enc.native ? ' native' : ''}`);
  if (l2) {
    if (i.acc && i.acc !== 1) L.push(` switchport access vlan ${i.acc}`);
    if (i.trEnc === 'dot1q') L.push(' switchport trunk encapsulation dot1q');
    if (i.native && i.native !== 1) L.push(` switchport trunk native vlan ${i.native}`);
    if (i.allowed != null) L.push(` switchport trunk allowed vlan ${i.allowed === '' ? 'none' : i.allowed}`);
    if (i.mode !== 'dynamic auto') L.push(` switchport mode ${i.mode}`);
    if (i.noneg) L.push(' switchport nonegotiate');
    if (i.voice) L.push(` switchport voice vlan ${i.voice}`);
    if (i.ps) {
      if (i.ps.max && i.ps.max !== 1) L.push(` switchport port-security maximum ${i.ps.max}`);
      if (i.ps.on) L.push(' switchport port-security');
      if (i.ps.viol && i.ps.viol !== 'shutdown') L.push(` switchport port-security violation ${i.ps.viol}`);
      if (i.ps.age) L.push(` switchport port-security aging time ${i.ps.age}`);
      for (const m of i.ps.macs || []) L.push(` switchport port-security mac-address ${m.mac}`);
      if (i.ps.stickyOn) L.push(' switchport port-security mac-address sticky');
      for (const m of i.ps.sticky || []) L.push(` switchport port-security mac-address sticky ${m.mac}`);
    }
  }
  if (dev.kind === 'mls' && i.sw === false && !['Vlan', 'Loopback'].includes(t)) L.push(' no switchport');
  if (i.bw) L.push(` bandwidth ${i.bw}`);
  if (!l2 && i.sw !== undefined || dev.kind === 'router' || ['Vlan', 'Loopback'].includes(t)) {
    if (i.ip) {
      L.push(` ip address ${i.ip.addr} ${i.ip.mask}`);
      for (const s of i.sec || []) L.push(` ip address ${s.addr} ${s.mask} secondary`);
    } else if (i.ipDhcp) L.push(' ip address dhcp');
    else if (!(isSub(n) && !i.enc) && t !== 'Loopback') L.push(' no ip address');
  }
  for (const h of i.helper || []) L.push(` ip helper-address ${h}`);
  if (i.aclIn != null) L.push(` ip access-group ${i.aclIn} in`);
  if (i.aclOut != null) L.push(` ip access-group ${i.aclOut} out`);
  if (i.proxyArp === false) L.push(' no ip proxy-arp');
  if (i.mtu) L.push(` ip mtu ${i.mtu}`);
  if (i.nat) L.push(` ip nat ${i.nat}`);
  if (i.relayTrust) L.push(' ip dhcp relay information trusted');
  const o = i.ospf || {};
  if (o.net) L.push(` ip ospf network ${o.net}`);
  if (o.cost != null) L.push(` ip ospf cost ${o.cost}`);
  if (o.prio != null) L.push(` ip ospf priority ${o.prio}`);
  if (o.hello != null) L.push(` ip ospf hello-interval ${o.hello}`);
  if (o.dead != null) L.push(` ip ospf dead-interval ${o.dead}`);
  if (o.pid != null) L.push(` ip ospf ${o.pid} area ${o.area}`);
  if (isRouterPhys) { L.push(` duplex ${i.duplex || 'auto'}`); L.push(` speed ${i.speed || 'auto'}`); }
  else if (l2 && t !== 'Port-channel') {
    if (i.duplex && i.duplex !== 'auto') L.push(` duplex ${i.duplex}`);
    if (i.speed && i.speed !== 'auto') L.push(` speed ${i.speed}`);
  }
  for (const a of i.v6 || []) L.push(` ipv6 address ${a.addr.toUpperCase()}/${a.len}${a.eui ? ' eui-64' : ''}`);
  if (i.v6ll) L.push(` ipv6 address ${i.v6ll.toUpperCase()} link-local`);
  if (i.v6auto) L.push(' ipv6 address autoconfig');
  if (i.v6en) L.push(' ipv6 enable');
  if (i.hsrp) {
    if (i.hsrp.ver === 2) L.push(' standby version 2');
    for (const g of Object.keys(i.hsrp.groups).sort((a, b) => a - b)) {
      const G = i.hsrp.groups[g];
      const gs = +g === 0 ? '' : g + ' ';
      if (G.vip) L.push(` standby ${gs}ip ${G.vip}`);
      if (G.timers) L.push(` standby ${gs}timers ${G.timers[0]} ${G.timers[1]}`);
      if (G.prio != null && G.prio !== 100) L.push(` standby ${gs}priority ${G.prio}`);
      if (G.preempt) L.push(` standby ${gs}preempt`);
      if (G.name) L.push(` standby ${gs}name ${G.name}`);
    }
  }
  if (i.cg) L.push(` channel-group ${i.cg.id} mode ${i.cg.mode}`);
  const s = i.stp || {};
  if (s.pf === true) L.push(' spanning-tree portfast');
  else if (s.pf === 'edge') L.push(' spanning-tree portfast edge');
  else if (s.pf === 'trunk') L.push(' spanning-tree portfast trunk');
  else if (s.pf === 'disable') L.push(' spanning-tree portfast disable');
  if (s.bf != null) L.push(` spanning-tree bpdufilter ${s.bf ? 'enable' : 'disable'}`);
  if (s.bg != null) L.push(` spanning-tree bpduguard ${s.bg ? 'enable' : 'disable'}`);
  if (s.guard) L.push(` spanning-tree guard ${s.guard}`);
  if (s.link) L.push(` spanning-tree link-type ${s.link}`);
  if (s.cost != null) L.push(` spanning-tree cost ${s.cost}`);
  if (s.prio != null) L.push(` spanning-tree port-priority ${s.prio}`);
  for (const v of Object.keys(s.vcost || {})) L.push(` spanning-tree vlan ${v} cost ${s.vcost[v]}`);
  for (const v of Object.keys(s.vprio || {})) L.push(` spanning-tree vlan ${v} port-priority ${s.vprio[v]}`);
  if (i.snoopRate) L.push(` ip dhcp snooping limit rate ${i.snoopRate}`);
  if (i.snoopTrust) L.push(' ip dhcp snooping trust');
  if (i.daiTrust) L.push(' ip arp inspection trust');
  if (i.cdp === false) L.push(' no cdp enable');
  if (i.lldpT === false) L.push(' no lldp transmit');
  if (i.lldpR === false) L.push(' no lldp receive');
  if (i.shut) L.push(' shutdown');
  return L;
}
// the lines of one `line con` or `line vty` section
function lineBlock(name, l, vty) {
  const L = [name];
  if (l.timeout) L.push(` exec-timeout ${l.timeout[0]} ${l.timeout[1]}`);
  if (l.priv != null) L.push(` privilege level ${l.priv}`);
  if (l.pw) L.push(` password ${pwText(l.pw)}`);
  if (l.sync) L.push(' logging synchronous');
  if (l.hist != null) L.push(` history size ${l.hist}`);
  if (l.login === 'line') L.push(' login');
  else if (l.login === 'local') L.push(' login local');
  else if (vty && l.login === 'none') L.push(' no login');
  if (l.acIn != null) L.push(` access-class ${l.acIn} in`);
  if (l.acOut != null) L.push(` access-class ${l.acOut} out`);
  if (l.transport) L.push(` transport input ${l.transport.join(' ')}`);
  if (l.tout && l.tout.length) L.push(` transport output ${l.tout.join(' ')}`);
  return L;
}
// a whole configuration as IOS prints it, section by section in IOS order
function renderConfig(dev, cfg, opts = {}) {
  const m = MODELS[dev.model];
  const isR = dev.kind === 'router';
  const vdb = dev.vdb;
  const L = [];
  const bang = (n = 1) => { for (let k = 0; k < n; k++) L.push('!'); };
  L.push(isR ? 'version 15.7' : dev.kind === 'mls' ? 'version 16.9' : 'version 15.2');
  if (!isR) L.push('no service pad');
  L.push(cfg.timestamps ? 'service timestamps debug datetime msec' : 'no service timestamps debug datetime msec');
  L.push(cfg.timestamps ? 'service timestamps log datetime msec' : 'no service timestamps log datetime msec');
  L.push(cfg.pwEnc ? 'service password-encryption' : 'no service password-encryption');
  if (cfg.dhcp && cfg.dhcp.service === false) L.push('no service dhcp');
  bang();
  L.push(`hostname ${cfg.hostname}`);
  bang();
  L.push('boot-start-marker', 'boot-end-marker');
  bang();
  if (cfg.minLen) L.push(`security passwords min-length ${cfg.minLen}`);
  if (cfg.enableSecret) L.push(`enable secret ${secretText(cfg.enableSecret)}`);
  if (cfg.enablePassword) L.push(`enable password ${pwText(cfg.enablePassword)}`);
  bang();
  for (const u of Object.keys(cfg.users)) {
    const r = cfg.users[u];
    const pv = r.priv && r.priv !== 1 ? ` privilege ${r.priv}` : '';
    if (r.secret) L.push(`username ${u}${pv} secret ${secretText(r.secret)}`);
    else if (r.password) L.push(`username ${u}${pv} password ${r.password.enc7 ? '7 ' + r.password.enc7 : '0 ' + r.password.pw}`);
  }
  L.push('no aaa new-model');
  if (cfg.tz) L.push(`clock timezone ${cfg.tz.name} ${cfg.tz.h}${cfg.tz.m ? ' ' + cfg.tz.m : ''}`);
  if (!isR) L.push('system mtu routing 1500');
  bang();
  if (cfg.dhcp) {
    for (const [a, b] of cfg.dhcp.excl) L.push(`ip dhcp excluded-address ${a}${b ? ' ' + b : ''}`);
    if (cfg.dhcp.excl.length) bang();
    for (const name of Object.keys(cfg.dhcp.pools)) {
      const p = cfg.dhcp.pools[name];
      L.push(`ip dhcp pool ${name}`);
      if (p.net) L.push(` network ${p.net} ${p.mask}`);
      if (p.router.length) L.push(` default-router ${p.router.join(' ')}`);
      if (p.dns.length) L.push(` dns-server ${p.dns.join(' ')}`);
      if (p.domain) L.push(` domain-name ${p.domain}`);
      if (p.lease) L.push(` lease ${p.lease === 'infinite' ? 'infinite' : p.lease.join(' ').replace(/( 0)+$/, '')}`);
      for (const o of Object.keys(p.opts || {})) L.push(` option ${o} ip ${p.opts[o]}`);
      bang();
    }
    if (cfg.dhcp.trustAll) L.push('ip dhcp relay information trust-all');
  }
  if (cfg.snoop && cfg.snoop.on) {
    if (cfg.snoop.vlans.length) L.push(`ip dhcp snooping vlan ${fmtList(cfg.snoop.vlans)}`);
    if (cfg.snoop.opt82 === false) L.push('no ip dhcp snooping information option');
    L.push('ip dhcp snooping');
  } else if (cfg.snoop && cfg.snoop.vlans.length) L.push(`ip dhcp snooping vlan ${fmtList(cfg.snoop.vlans)}`);
  if (cfg.dai && cfg.dai.vlans.length) L.push(`ip arp inspection vlan ${fmtList(cfg.dai.vlans)}`);
  for (const f of (cfg.dai && cfg.dai.filters) || []) L.push(`ip arp inspection filter ${f.acl} vlan ${fmtList(f.vlans)}`);
  if (cfg.dai && cfg.dai.validate) L.push('ip arp inspection validate src-mac dst-mac ip');
  for (const [n, es] of Object.entries(cfg.arpAcls || {})) { L.push(`arp access-list ${n}`); for (const e of es) L.push(` ${e.act} ip host ${e.ip} mac host ${e.mac}`); }
  if (!cfg.domainLookup) L.push('no ip domain-lookup');
  if (cfg.domainName) L.push(`ip domain-name ${cfg.domainName}`);
  for (const h of Object.keys(cfg.hosts || {})) L.push(`ip host ${h} ${cfg.hosts[h]}`);
  if (cfg.nameServers.length) L.push(`ip name-server ${cfg.nameServers.join(' ')}`);
  if (dev.kind === 'mls' && cfg.ipRouting) L.push('ip routing');
  if (isR && !cfg.ipRouting) L.push('no ip routing');
  if (isR) L.push('ip cef');
  if (cfg.ipv6Routing) L.push('ipv6 unicast-routing');
  if (isR) L.push(cfg.ipv6Routing ? 'ipv6 cef' : 'no ipv6 cef');
  bang();
  if (isR) { L.push(`license udi pid ${m.platform} sn ${dev.serial}`); bang(); }
  if (vdb && vdb.vtp.mode === 'transparent') { if (vdb.vtp.domain) L.push(`vtp domain ${vdb.vtp.domain}`); L.push('vtp mode transparent'); bang(); }
  if (cfg.stp) {
    if (cfg.errRec.causes.length) { for (const c of cfg.errRec.causes) L.push(`errdisable recovery cause ${c}`); }
    if (cfg.errRec.interval !== 300) L.push(`errdisable recovery interval ${cfg.errRec.interval}`);
    if (cfg.ecLb) L.push(`port-channel load-balance ${cfg.ecLb}`);
    L.push(`spanning-tree mode ${cfg.stp.mode}`);
    if (cfg.stp.pfDefault) L.push('spanning-tree portfast default');
    if (cfg.stp.bgDefault) L.push('spanning-tree portfast bpduguard default');
    if (cfg.stp.bfDefault) L.push('spanning-tree portfast bpdufilter default');
    if (cfg.stp.lgDefault) L.push('spanning-tree loopguard default');
    if (cfg.stp.pathcost === 'long') L.push('spanning-tree pathcost method long');
    L.push('spanning-tree extend system-id');
    const pv = {};
    for (const v of Object.keys(cfg.stp.prio)) (pv[cfg.stp.prio[v]] = pv[cfg.stp.prio[v]] || []).push(+v);
    for (const p of Object.keys(pv)) L.push(`spanning-tree vlan ${fmtList(pv[p])} priority ${p}`);
    bang();
    for (const s of cfg.macStatic) L.push(`mac address-table static ${s.mac} vlan ${s.vlan} interface ${s.port}`);
    L.push('vlan internal allocation policy ascending');
    bang();
    if (vdb && vdb.vtp.mode === 'transparent') {
      for (const v of Object.keys(vdb.vlans).map(Number).sort((a, b) => a - b)) {
        if (v === 1 || v >= 1002 && v <= 1005) continue;
        L.push(`vlan ${v}`);
        const def = 'VLAN' + String(v).padStart(4, '0');
        if (vdb.vlans[v].name !== def) L.push(` name ${vdb.vlans[v].name}`);
        bang();
      }
    }
  } else if (cfg.errRec) bang();
  if (cfg.sshVer) L.push(`ip ssh version ${cfg.sshVer}`);
  if (cfg.sshTimeout !== 120) L.push(`ip ssh time-out ${cfg.sshTimeout}`);
  if (cfg.sshRetries !== 3) L.push(`ip ssh authentication-retries ${cfg.sshRetries}`);
  bang(2);
  const names = sortIfs(Object.keys(cfg.ifaces));
  for (const n of names) { if (opts.only && n !== opts.only) continue; L.push(...ifaceLines(dev, cfg, n)); bang(); }
  for (const pid of Object.keys(cfg.ospf)) {
    const p = cfg.ospf[pid];
    L.push(`router ospf ${pid}`);
    if (p.rid) L.push(` router-id ${p.rid}`);
    if (p.shut) L.push(' shutdown');
    if (p.refbw !== 100) L.push(` auto-cost reference-bandwidth ${p.refbw}`);
    if (p.passiveDefault) { L.push(' passive-interface default'); for (const x of p.nonPassive) L.push(` no passive-interface ${x}`); }
    for (const x of p.passive) L.push(` passive-interface ${x}`);
    for (const ns of p.networks) L.push(` network ${ns.addr} ${ns.wc} area ${ns.area}`);
    if (p.defaultInfo) L.push(` default-information originate${p.defaultInfo.always ? ' always' : ''}${p.defaultInfo.metric != null ? ' metric ' + p.defaultInfo.metric : ''}${p.defaultInfo.type === 1 ? ' metric-type 1' : ''}`);
    if (p.maxPaths !== 4) L.push(` maximum-paths ${p.maxPaths}`);
    if (p.distance) L.push(` distance ${p.distance}`);
    bang();
  }
  if (!isR && cfg.defaultGw) L.push(`ip default-gateway ${cfg.defaultGw}`);
  else if (isR && cfg.defaultGw) L.push(`ip default-gateway ${cfg.defaultGw}`);
  L.push('ip forward-protocol nd');
  L.push(cfg.httpServer ? 'ip http server' : 'no ip http server');
  L.push(cfg.httpsServer ? 'ip http secure-server' : 'no ip http secure-server');
  bang();
  if (cfg.nat) {
    for (const name of Object.keys(cfg.nat.pools)) { const p = cfg.nat.pools[name]; L.push(`ip nat pool ${name} ${p.start} ${p.end} ${p.pl ? 'prefix-length ' + maskLenOf(p.mask) : 'netmask ' + p.mask}`); }
    for (const r of cfg.nat.lists) L.push(`ip nat inside source list ${r.acl} ${r.ifn ? 'interface ' + r.ifn : 'pool ' + r.pool}${r.overload ? ' overload' : ''}`);
    for (const s of cfg.nat.statics) L.push(`ip nat inside source static ${s.local} ${s.global}`);
  }
  for (const r of cfg.routes) {
    L.push(`ip route ${r.net} ${r.mask}${r.ifn ? ' ' + r.ifn : ''}${r.nh ? ' ' + r.nh : ''}${r.ad ? ' ' + r.ad : ''}${r.name ? ' name ' + r.name : ''}${r.perm ? ' permanent' : ''}`);
  }
  for (const r of cfg.routes6) L.push(`ipv6 route ${r.pfx.toUpperCase()}/${r.len}${r.ifn ? ' ' + r.ifn : ''}${r.nh ? ' ' + r.nh.toUpperCase() : ''}${r.ad ? ' ' + r.ad : ''}`);
  bang();
  const aclNames = Object.keys(cfg.acls);
  for (const name of aclNames) {
    const A = cfg.acls[name];
    if (/^\d+$/.test(name) && A.num && !A.named) continue;
    L.push(`ip access-list ${A.type} ${name}`);
    for (const e of A.entries) L.push(` ${e.remark ? 'remark ' + e.remark : entryText(e, A.type, 'named')}`);
  }
  if (cfg.logging.trap !== 6) L.push(`logging trap ${LEVELS[cfg.logging.trap]}`);
  if (cfg.logging.console === false) L.push('no logging console');
  else if (typeof cfg.logging.console === 'number' && cfg.logging.console !== 7) L.push(`logging console ${LEVELS[cfg.logging.console]}`);
  if (cfg.logging.buffered) L.push(`logging buffered ${cfg.logging.buffered.size}${cfg.logging.buffered.lvl !== 7 ? ' ' + LEVELS[cfg.logging.buffered.lvl] : ''}`);
  for (const h of cfg.logging.hosts) L.push(`logging host ${h}`);
  for (const name of aclNames) {
    const A = cfg.acls[name];
    if (!(/^\d+$/.test(name) && A.num && !A.named)) continue;
    for (const e of A.entries) L.push(`access-list ${name} ${e.remark ? 'remark ' + e.remark : entryText(e, A.type, 'run')}`);
  }
  bang();
  for (const k of Object.keys(cfg.snmp.comms)) { const s = cfg.snmp.comms[k]; L.push(`snmp-server community ${k} ${s.rw.toUpperCase()}${s.acl ? ' ' + s.acl : ''}`); }
  if (cfg.snmp.location) L.push(`snmp-server location ${cfg.snmp.location}`);
  if (cfg.snmp.contact) L.push(`snmp-server contact ${cfg.snmp.contact}`);
  if (cfg.snmp.traps) L.push('snmp-server enable traps');
  for (const h of cfg.snmp.hosts) L.push(`snmp-server host ${h.ip}${h.ver !== '1' ? ' version ' + h.ver : ''} ${h.comm}`);
  if (!cfg.cdp) L.push('no cdp run');
  if (cfg.cdpTimer) L.push(`cdp timer ${cfg.cdpTimer}`);
  if (cfg.cdpHold) L.push(`cdp holdtime ${cfg.cdpHold}`);
  if (cfg.lldp) L.push('lldp run');
  bang();
  if (isR) { L.push('control-plane'); bang(); }
  for (const kind of ['exec', 'login', 'motd']) { const b = cfg.banner[kind]; if (b != null) L.push(`banner ${kind} ^C`, ...b.split('\n'), '^C'); }
  bang();
  L.push(...lineBlock('line con 0', cfg.lines.con, false));
  if (isR) L.push('line aux 0');
  const vmax = isR ? (cfg.lines.vtyMax || 4) : 15;
  const groups = [];
  const vty = cfg.lines.vty;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let start = 0;
  for (let k = 1; k <= vmax + 1; k++) { if (k === vmax + 1 || k === 5 || !same(vty[k], vty[start])) { groups.push([start, k - 1]); start = k; } }
  for (const [a, b] of groups) L.push(...lineBlock(a === b ? `line vty ${a}` : `line vty ${a} ${b}`, vty[a], true));
  bang();
  for (const s of cfg.ntp.servers) L.push(`ntp server ${s.ip}${s.prefer ? ' prefer' : ''}`);
  if (cfg.ntp.master != null) L.push(cfg.ntp.master === 8 ? 'ntp master' : `ntp master ${cfg.ntp.master}`);
  if (cfg.ntp.cal) L.push('ntp update-calendar');
  if (cfg.ntp.servers.length || cfg.ntp.master != null) bang();
  L.push('end');
  // collapse 3+ consecutive "!" lines into at most 2 for readability
  const out = [];
  for (const x of L) { if (x === '!' && out.length > 1 && out[out.length - 1] === '!' && out[out.length - 2] === '!') continue; out.push(x); }
  return out;
}
// the prefix length of a dotted mask
const maskLenOf = (m) => m.split('.').reduce((a, o) => a + ((+o).toString(2).match(/1/g) || []).length, 0);
// show running-config
export function renderRun(dev, opts = {}) {
  const body = renderConfig(dev, dev.cfg, opts);
  const bytes = body.join('\n').length + 1;
  return ['Building configuration...', '', `Current configuration : ${bytes} bytes`, '!', ...body];
}
// show running-config interface X
export function renderRunIf(dev, n) {
  const body = ifaceLines(dev, dev.cfg, n);
  const bytes = body.join('\n').length + 1;
  return ['Building configuration...', '', `Current configuration : ${bytes} bytes`, '!', ...body, 'end', ''];
}
// show startup-config
export function renderStartup(dev) {
  if (!dev.startup) return ['startup-config is not present'];
  const body = renderConfig(dev, dev.startup);
  const bytes = body.join('\n').length + 1;
  return [`Using ${bytes} out of 262144 bytes`, '!', ...body];
}
