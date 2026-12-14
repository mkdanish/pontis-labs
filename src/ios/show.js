// "show" command output, formatted like Cisco IOS 15.x. Each exported function returns the lines of one show command
// and is named after it: ipIntBrief prints `show ip interface brief`. `c` is the context the command parser passes:
// c.dev is the device, c.net the network, and S_(c) the network state computed from every configuration.
import { MODELS, ifType, ifNum, isSub, shortIf, portIndex } from './ifnames.js';
import { maskLen, pad, lpad, fmtList, wrapList, fmtUptime, hms, hash32, rng, macColon } from '../core/util.js';
import { renderRun, renderRunIf, renderStartup } from './runconfig.js';
import { portfastOn, ifBw } from '../net/net.js';
import { ntpSync } from '../net/fwd.js';
const S_ = (c) => c.net.st;
const up = (c, n) => { const s = S_(c).ifst[c.dev.id][n]; return s && s.link === 'up' && s.proto === 'up'; };
const uptime = (c) => Date.now() - c.dev.rt.boot;
// ---------------------------------------------------------------- clock
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function devTime(c, dev = c.dev) {
  const rt = dev.rt;
  const sync = !dev.isHost && dev.cfg.ntp && (dev.cfg.ntp.servers.length ? ntpSync(c.net, dev) : null);
  if (sync) { const src = c.net.devs[sync.dev]; if (src.isHost) return { ms: Date.now(), auth: true }; return { ms: devTime(c, src).ms, auth: true }; }
  if (rt.clockSet) return { ms: rt.clockSet.base + (Date.now() - rt.clockSet.at), auth: true };
  return { ms: Date.UTC(1993, 2, 1) + (Date.now() - rt.boot), auth: dev.cfg.ntp && dev.cfg.ntp.master != null };
}
export function fmtClock(c, dev = c.dev, withMs = true) {
  const t = devTime(c, dev);
  const tz = dev.cfg.tz;
  const d = new Date(t.ms + (tz ? tz.off * 3600000 : 0));
  const p2 = (x) => String(x).padStart(2, '0');
  const time = `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}${withMs ? '.' + String(d.getUTCMilliseconds()).padStart(3, '0') : ''}`;
  return `${t.auth ? '' : '*'}${time} ${tz ? tz.name : 'UTC'} ${DAYS[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${d.getUTCDate()} ${d.getUTCFullYear()}`;
}
export function clock(c, a) { const out = [fmtClock(c)]; if (a.detail) out.push(devTime(c).auth ? 'Time source is NTP' : 'No time source'); return out; }
// ---------------------------------------------------------------- version
export function version(c) {
  const d = c.dev, m = MODELS[d.model];
  const L = [`Cisco IOS Software, ${m.ios}`, 'Compiled Wed 14-Jun-23 05:11 by prod_rel_team', ''];
  if (d.kind === 'router') L.push('ROM: System Bootstrap, Version 15.0(1r)M16, RELEASE SOFTWARE (fc1)', '');
  else L.push(`ROM: Bootstrap program is ${d.kind === 'mls' ? 'CAT3K_CAA' : 'C2960'} boot loader`, `BOOTLDR: ${d.kind === 'mls' ? 'CAT3K_CAA Boot Loader (CAT3K_CAA-HBOOT-M) Version 4.78' : 'C2960 Boot Loader (C2960-HBOOT-M) Version 12.2(53r)SEY3'}, RELEASE SOFTWARE (fc1)`, '');
  L.push(`${d.cfg.hostname} uptime is ${fmtUptime(uptime(c))}`, `System returned to ROM by ${d.rt.reloads ? 'reload' : 'power-on'}`, `System image file is "${m.image}"`);
  if (d.kind === 'router') L.push('Last reload type: Normal Reload', '', `Cisco ${m.platform} (revision 1.0) with 483328K/40960K bytes of memory.`, `Processor board ID ${d.serial}`, `${m.ports.length} Gigabit Ethernet interfaces`, 'DRAM configuration is 64 bits wide with parity disabled.', '255K bytes of non-volatile configuration memory.', '249856K bytes of ATA System CompactFlash 0 (Read/Write)', '', '', 'License Info:', '', 'License UDI:', '', '-------------------------------------------------', 'Device#   PID                   SN', '-------------------------------------------------', `*1        ${m.platform.padEnd(22)}${d.serial}`, '', 'Technology Package License Information for Module:\'c2900\'', '', '-----------------------------------------------------------------', 'Technology    Technology-package           Technology-package', '              Current       Type           Next reboot', '------------------------------------------------------------------', 'ipbase        ipbasek9      Permanent      ipbasek9', 'security      securityk9    Permanent      securityk9', 'uc            None          None           None', 'data          None          None           None', '', 'Configuration register is 0x2102');
  else {
    const fe = m.ports.filter((p) => p.startsWith('Fast')).length, ge = m.ports.filter((p) => p.startsWith('Gig')).length;
    L.push('', `cisco ${m.platform} (${d.kind === 'mls' ? 'MIPS' : 'PowerPC405'}) processor (revision B0) with ${d.kind === 'mls' ? '4194304K' : '65536K'} bytes of memory.`, `Processor board ID ${d.serial}`, 'Last reset from power-on', '1 Virtual Ethernet interface');
    if (fe) L.push(`${fe} FastEthernet interfaces`);
    L.push(`${ge} Gigabit Ethernet interfaces`, 'The password-recovery mechanism is enabled.', '', '64K bytes of flash-simulated non-volatile configuration memory.', `Base ethernet MAC Address       : ${macColon(d.bridgeMac).replace(/-/g, ':')}`, 'Motherboard assembly number     : 73-10390-03', `Model number                    : ${m.platform}`, `System serial number            : ${d.serial}`, '', 'Switch Ports Model              SW Version            SW Image', '------ ----- -----              ----------            ----------', `*    1 ${String(m.ports.length).padEnd(5)} ${m.platform.padEnd(18)} ${(d.kind === 'mls' ? '16.9.8' : '15.2(7)E8').padEnd(21)} ${d.kind === 'mls' ? 'CAT3K_CAA-UNIVERSALK9' : 'C2960-LANBASEK9-M'}`, '', `Configuration register is ${d.kind === 'mls' ? '0x102' : '0xF'}`);
  }
  return L.concat(['']);
}
// ---------------------------------------------------------------- config
export function running(c, a) { if (a.if) return renderRunIf(c.dev, a.if); return renderRun(c.dev); }
export function startup(c) { return renderStartup(c.dev); }
// ---------------------------------------------------------------- interfaces
function ifStatus(c, n) {
  const s = S_(c).ifst[c.dev.id][n];
  if (!s) return { status: 'down', proto: 'down' };
  return { status: s.link === 'admin' ? 'administratively down' : s.link === 'up' ? 'up' : 'down', proto: s.proto === 'up' && s.link === 'up' ? 'up' : 'down', err: s.link === 'err' };
}
export function ipIntBrief(c) {
  const d = c.dev;
  const L = ['Interface              IP-Address      OK? Method Status                Protocol'];
  for (const n of d.ifNames(true)) {
    const i = d.cfg.ifaces[n];
    const st = ifStatus(c, n);
    const ls = !i.ip && i.ipDhcp && d.rt.dhcpIf && d.rt.dhcpIf[n];
    const ip = i.ip ? i.ip.addr : ls && ls.ip ? ls.ip : 'unassigned';
    const method = i.ip ? (d.rt.nvram && d.rt.nvram[n] ? 'NVRAM' : 'manual') : i.ipDhcp ? 'DHCP' : 'unset';
    L.push(`${pad(n, 23)}${pad(ip, 16)}YES ${pad(method, 7)}${pad(st.status, 22)}${st.proto}`);
  }
  return L;
}
export function ipInterface(c, a) {
  const d = c.dev;
  const L = [];
  for (const n of a.if ? [a.if] : d.ifNames(true)) {
    const i = d.cfg.ifaces[n];
    const st = ifStatus(c, n);
    L.push(`${n} is ${st.status}, line protocol is ${st.proto}`);
    const ls = !i.ip && i.ipDhcp && d.rt.dhcpIf && d.rt.dhcpIf[n];
    const ipc = i.ip || (ls && ls.ip ? { addr: ls.ip, mask: ls.mask } : null);
    if (!ipc) { L.push('  Internet protocol processing disabled'); continue; }
    L.push(`  Internet address is ${ipc.addr}/${maskLen(ipc.mask)}`, '  Broadcast address is 255.255.255.255', i.ip ? '  Address determined by setup command' : '  Address determined by DHCP', `  MTU is ${i.mtu || 1500} bytes`);
    L.push(i.helper && i.helper.length ? `  Helper address${i.helper.length > 1 ? 'es are' : ' is'} ${i.helper.join(' ')}` : '  Helper address is not set');
    for (const s of i.sec || []) L.push(`  Secondary address ${s.addr}/${maskLen(s.mask)}`);
    L.push('  Directed broadcast forwarding is disabled');
    const groups = [];
    const P = S_(c).ospf[d.id];
    if (P) for (const pid of Object.keys(P)) { const f = P[pid].ifs[n]; if (f && f.up && !f.passive) { groups.push('224.0.0.5'); if (f.role === 'DR' || f.role === 'BDR') groups.push('224.0.0.6'); } }
    if (i.hsrp) groups.push(i.hsrp.ver === 2 ? '224.0.0.102' : '224.0.0.2');
    if (groups.length) L.push(`  Multicast reserved groups joined: ${groups.join(' ')}`);
    L.push('  Outgoing Common access list is not set ', `  Outgoing access list is ${i.aclOut != null ? i.aclOut : 'not set'}`, '  Inbound Common access list is not set ', `  Inbound  access list is ${i.aclIn != null ? i.aclIn : 'not set'}`);
    L.push(`  Proxy ARP is ${i.proxyArp === false ? 'disabled' : 'enabled'}`, '  Local Proxy ARP is disabled', '  Security level is default', '  Split horizon is enabled', '  ICMP redirects are always sent', '  ICMP unreachables are always sent', '  ICMP mask replies are never sent', '  IP fast switching is enabled', '  IP Flow switching is disabled', '  IP CEF switching is enabled', '  IP CEF switching turbo vector', '  IP Null turbo vector', '  Associated unicast routing topologies:', '        Topology "base", operation state is ' + (st.proto === 'up' ? 'UP' : 'DOWN'), '  IP multicast fast switching is enabled', '  IP multicast distributed fast switching is disabled', '  IP route-cache flags are Fast, CEF', '  Router Discovery is disabled', '  IP output packet accounting is disabled', '  IP access violation accounting is disabled', '  TCP/IP header compression is disabled', '  RTP/IP header compression is disabled', '  Probe proxy name replies are disabled', '  Policy routing is disabled');
    L.push(i.nat ? `  Network address translation is enabled, interface in domain ${i.nat}` : '  Network address translation is disabled');
    L.push('  BGP Policy Mapping is disabled', '  Input features: MCI Check', '  IPv4 WCCP Redirect outbound is disabled', '  IPv4 WCCP Redirect inbound is disabled', '  IPv4 WCCP Redirect exclude is disabled');
  }
  return L;
}
function hwName(d, n) {
  const t = ifType(n);
  if (t === 'Loopback') return 'Loopback';
  if (t === 'Vlan') return 'EtherSVI';
  if (t === 'Port-channel') return 'EtherChannel';
  if (d.kind === 'router') return 'CN Gigabit Ethernet';
  return t === 'FastEthernet' ? 'Fast Ethernet' : 'Gigabit Ethernet';
}
function swState(c, n) {
  const S = S_(c);
  const d = c.dev;
  const s = S.ifst[d.id][n];
  if (!s) return '';
  if (s.link === 'err') return ' (err-disabled)';
  if (s.link === 'admin') return ' (disabled)';
  const i = d.cfg.ifaces[n];
  if (i.cg) { const r = S.ec[d.id][i.cg.id]; const f = r && r.members[n]; if (f === 's') return ' (suspended)'; if (s.link === 'up') return ' (connected)'; }
  if (s.link !== 'up') return ' (notconnect)';
  return ' (connected)';
}
function counters(c, n) {
  const r = rng(hash32(c.dev.id + n));
  const age = Math.max(1, Math.floor(uptime(c) / 1000));
  const live = up(c, n);
  const pin = live ? Math.floor(age * (0.4 + r())) + 12 : Math.floor(r() * 5);
  const pout = live ? Math.floor(age * (0.5 + r())) + 20 : Math.floor(r() * 5);
  return { pin, pout, bin: pin * (60 + Math.floor(r() * 40)), bout: pout * (60 + Math.floor(r() * 40)), bc: Math.floor(pin / 3) };
}
export function interfaces(c, a) {
  const d = c.dev, S = S_(c);
  const L = [];
  const list = a.if ? [a.if] : d.ifNames(true);
  for (const n of list) {
    const i = d.cfg.ifaces[n];
    const st = ifStatus(c, n);
    const isSw = i.sw === true && d.kind !== 'router';
    L.push(`${n} is ${st.err ? 'down' : st.status}, line protocol is ${st.proto}${isSw || (d.kind !== 'router' && ['Vlan'].includes(ifType(n)) && false) ? swState(c, n) : ''} `);
    const mac = d.macOf(n);
    if (ifType(n) === 'Loopback') L.push('  Hardware is Loopback');
    else L.push(`  Hardware is ${hwName(d, n)}, address is ${mac} (bia ${mac})`);
    if (i.desc) L.push(`  Description: ${i.desc}`);
    { const ls = !i.ip && i.ipDhcp && d.rt.dhcpIf && d.rt.dhcpIf[n]; const ipc = i.ip || (ls && ls.ip ? { addr: ls.ip, mask: ls.mask } : null); if (ipc) L.push(`  Internet address is ${ipc.addr}/${maskLen(ipc.mask)}`); }
    const bw = ifBw(d, n, S);
    const dly = ifType(n) === 'Loopback' ? 5000 : bw >= 1000000 ? 10 : 100;
    L.push(`  MTU ${ifType(n) === 'Loopback' ? 1514 : 1500} bytes, BW ${bw} Kbit/sec, DLY ${dly} usec, `, '     reliability 255/255, txload 1/255, rxload 1/255');
    if (isSub(n)) { L.push(`  Encapsulation 802.1Q Virtual LAN, Vlan ID  ${i.enc ? i.enc.vlan : 1}.`, '  ARP type: ARPA, ARP Timeout 04:00:00', '  Keepalive set (10 sec)', '  Last clearing of "show interface" counters never'); continue; }
    L.push('  Encapsulation ARPA, loopback not set');
    if (ifType(n) === 'Loopback') { L.push('  Keepalive set (10 sec)', '  Last input never, output never, output hang never', '  Last clearing of "show interface" counters never', '  Input queue: 0/75/0/0 (size/max/drops/flushes); Total output drops: 0', '  Queueing strategy: fifo', '  Output queue: 0/0 (size/max)'); continue; }
    L.push('  Keepalive set (10 sec)');
    const ph = S.phys[d.id][n];
    if (ph) {
      if (ph.up) L.push(`  ${ph.duplex === 'half' ? 'Half' : 'Full'}${d.kind === 'router' ? ' Duplex' : '-duplex'}, ${ph.speed >= 1000 ? ph.speed / 1000 + 'Gb/s' : ph.speed + 'Mb/s'}, media type is ${ifType(n) === 'FastEthernet' ? '10/100BaseTX' : d.kind === 'router' ? 'RJ45' : '10/100/1000BaseTX'}`);
      else L.push(`  Auto-duplex, Auto-speed, media type is ${ifType(n) === 'FastEthernet' ? '10/100BaseTX' : d.kind === 'router' ? 'RJ45' : '10/100/1000BaseTX'}`);
      L.push('  input flow-control is off, output flow-control is unsupported ');
    }
    L.push('  ARP type: ARPA, ARP Timeout 04:00:00');
    const k = counters(c, n);
    L.push(`  Last input ${up(c, n) ? '00:00:0' + (k.pin % 9) : 'never'}, output ${up(c, n) ? '00:00:0' + (k.pout % 9) : 'never'}, output hang never`, '  Last clearing of "show interface" counters never', '  Input queue: 0/75/0/0 (size/max/drops/flushes); Total output drops: 0', '  Queueing strategy: fifo', '  Output queue: 0/40 (size/max)', '  5 minute input rate 0 bits/sec, 0 packets/sec', '  5 minute output rate 0 bits/sec, 0 packets/sec');
    // a duplex mismatch: the half-duplex end sees (late) collisions, the full-duplex end runts and CRC errors
    const mis = ph && ph.up && ph.duplexMismatch;
    const e = mis ? (ph.duplex === 'half' ? { col: Math.floor(k.pout * 0.09) + 7, late: Math.floor(k.pout * 0.04) + 3, defr: Math.floor(k.pout * 0.02) } : { runts: Math.floor(k.pin * 0.03) + 4, crc: Math.floor(k.pin * 0.05) + 6 }) : {};
    const ie = (e.runts || 0) + (e.crc || 0);
    L.push(`     ${k.pin} packets input, ${k.bin} bytes, 0 no buffer`, `     Received ${k.bc} broadcasts (0 IP multicasts)`, `     ${e.runts || 0} runts, 0 giants, 0 throttles`, `     ${ie} input errors, ${e.crc || 0} CRC, 0 frame, 0 overrun, 0 ignored`, '     0 watchdog, 0 multicast, 0 pause input', `     ${k.pout} packets output, ${k.bout} bytes, 0 underruns`, `     ${e.late || 0} output errors, ${e.col || 0} collisions, ${i.shut ? 1 : 2} interface resets`, '     0 unknown protocol drops', `     0 babbles, ${e.late || 0} late collision, ${e.defr || 0} deferred`, '     0 lost carrier, 0 no carrier, 0 pause output', '     0 output buffer failures, 0 output buffers swapped out');
  }
  return L;
}
export function intDesc(c) {
  const d = c.dev;
  const L = ['Interface                      Status         Protocol Description'];
  for (const n of d.ifNames(true)) {
    const st = ifStatus(c, n);
    const s = st.status === 'administratively down' ? 'admin down' : st.status;
    L.push(`${pad(shortIf(n), 31)}${pad(s, 15)}${pad(st.proto, 9)}${d.cfg.ifaces[n].desc || ''}`.replace(/\s+$/, ''));
  }
  return L;
}
function lpOf(c, n) { const S = S_(c); const m = S.memberLp[c.dev.id] && S.memberLp[c.dev.id][n]; return m ? S.lp[c.dev.id][m] : S.lp[c.dev.id] && S.lp[c.dev.id][n]; }
const vlanName = (c, v) => { const x = c.dev.vdb.vlans[v]; return x ? x.name : null; };
export function intSwitchport(c, a) {
  const d = c.dev;
  const L = [];
  const list = a.if ? [a.if] : d.ifNames(true).filter((n) => d.cfg.ifaces[n].sw !== undefined && ifType(n) !== 'Vlan');
  for (const n of list) {
    const i = d.cfg.ifaces[n];
    L.push(`Name: ${shortIf(n)}`);
    if (i.sw === false) { L.push('Switchport: Disabled', ''); continue; }
    if (i.sw === undefined) { L.push('Switchport: Disabled', ''); continue; }
    const lp = lpOf(c, n);
    const admin = i.mode === 'access' ? 'static access' : i.mode;
    let oper = 'down';
    if (lp && lp.up) oper = lp.oper === 'trunk' ? 'trunk' : 'static access';
    if (i.cg && lp && lp.name !== n && lp.up) oper = lp.oper === 'trunk' ? 'trunk (member of bundle ' + lp.name.replace('Port-channel', 'Po') + ')' : 'static access (member of bundle ' + lp.name.replace('Port-channel', 'Po') + ')';
    const accName = vlanName(c, i.acc);
    const natName = vlanName(c, i.native);
    L.push('Switchport: Enabled', `Administrative Mode: ${admin}`, `Operational Mode: ${oper}`);
    L.push(`Administrative Trunking Encapsulation: ${d.model === '3650' ? (i.trEnc === 'dot1q' ? 'dot1q' : 'negotiate') : 'dot1q'}`);
    if (lp && lp.oper === 'trunk' && lp.up) L.push('Operational Trunking Encapsulation: dot1q');
    else if (oper !== 'down') L.push('Operational Trunking Encapsulation: native');
    L.push(`Negotiation of Trunking: ${i.mode === 'access' || i.noneg ? 'Off' : 'On'}`);
    L.push(`Access Mode VLAN: ${i.acc} (${accName ? accName : 'Inactive'})`, `Trunking Native Mode VLAN: ${i.native} (${natName || 'Inactive'})`, 'Administrative Native VLAN tagging: enabled');
    L.push(`Voice VLAN: ${i.voice ? i.voice + ' (' + (vlanName(c, i.voice) || 'Inactive') + ')' : 'none'}`);
    L.push('Administrative private-vlan host-association: none ', 'Administrative private-vlan mapping: none ', 'Administrative private-vlan trunk native VLAN: none', 'Administrative private-vlan trunk Native VLAN tagging: enabled', 'Administrative private-vlan trunk encapsulation: dot1q', 'Administrative private-vlan trunk normal VLANs: none', 'Administrative private-vlan trunk associations: none', 'Administrative private-vlan trunk mappings: none', 'Operational private-vlan: none');
    L.push(`Trunking VLANs Enabled: ${i.allowed == null ? 'ALL' : i.allowed === '' ? 'NONE' : i.allowed}`, 'Pruning VLANs Enabled: 2-1001', 'Capture Mode Disabled', 'Capture VLANs Allowed: ALL', '', 'Protected: false', 'Unknown unicast blocked: disabled', 'Unknown multicast blocked: disabled', 'Appliance trust: none', '');
  }
  return L;
}
export function intStatus(c, a) {
  const d = c.dev, S = S_(c);
  const L = ['', 'Port      Name               Status       Vlan       Duplex  Speed Type'];
  for (const n of d.ifNames(true)) {
    const t = ifType(n);
    if (t === 'Vlan' || t === 'Loopback') continue;
    const i = d.cfg.ifaces[n];
    const s = S.ifst[d.id][n];
    let status = s.link === 'admin' ? 'disabled' : s.link === 'err' ? 'err-disabled' : s.link === 'up' ? 'connected' : 'notconnect';
    if (i.cg) { const r = S.ec[d.id][i.cg.id]; if (r && r.members[n] === 's') status = 'suspended'; }
    if (a.errd && status !== 'err-disabled') continue;
    const lp = lpOf(c, n);
    let vlan = i.sw === false ? 'routed' : lp && lp.up && lp.oper === 'trunk' ? 'trunk' : String(i.acc || 1);
    if (t === 'Port-channel' && i.sw !== false && i.mode === 'trunk') vlan = 'trunk';
    const ph = S.phys[d.id][n];
    let dup = 'auto', spd = 'auto';
    if (ph && ph.up) { dup = (i.duplex && i.duplex !== 'auto' ? '' : 'a-') + ph.duplex; spd = (i.speed && i.speed !== 'auto' ? '' : 'a-') + ph.speed; }
    else if (t === 'Port-channel') { const r = S.ec[d.id][ifNum(n)]; if (r && r.up) { dup = 'a-full'; const lpc = S.lp[d.id][n]; spd = 'a-' + (lpc ? lpc.speeds[0] : 1000); } }
    const type = t === 'Port-channel' ? '' : t === 'FastEthernet' ? '10/100BaseTX' : '10/100/1000BaseTX';
    if (a.errd) { L[1] = 'Port      Name               Status       Reason               Err-disabled Vlans'; L.push(`${pad(shortIf(n), 10)}${pad(i.desc || '', 19).slice(0, 19)}${pad(status, 13)}${d.rt.errdis[n]}`); continue; }
    L.push(`${pad(shortIf(n), 10)}${pad((i.desc || '').slice(0, 18), 19)}${pad(status, 13)}${pad(vlan, 11)}${lpad(dup, 6)} ${lpad(spd, 6)} ${type}`.replace(/\s+$/, ''));
  }
  return L;
}
export function intTrunk(c) {
  const d = c.dev, S = S_(c);
  const lps = Object.values(S.lp[d.id] || {}).filter((lp) => lp.up && lp.oper === 'trunk').sort((x, y) => (x.name < y.name ? -1 : 1));
  const order = d.ifNames(true);
  lps.sort((x, y) => order.indexOf(x.name) - order.indexOf(y.name));
  if (!lps.length) return [''];
  const L = ['', 'Port        Mode             Encapsulation  Status        Native vlan'];
  for (const lp of lps) {
    const i = lp.cfg;
    const mode = i.mode === 'trunk' ? 'on' : i.mode === 'dynamic desirable' ? 'desirable' : 'auto';
    const enc = i.mode === 'trunk' ? '802.1q' : 'n-802.1q';
    L.push(`${pad(shortIf(lp.name), 12)}${pad(mode, 17)}${pad(enc, 15)}${pad('trunking', 14)}${lp.native}`);
  }
  const sect = (title, fn) => {
    L.push('', `Port        ${title}`);
    for (const lp of lps) {
      const lines = wrapList(fn(lp) || 'none');
      L.push(`${pad(shortIf(lp.name), 12)}${lines[0]}`);
      for (const x of lines.slice(1)) L.push(' '.repeat(12) + x);
    }
  };
  sect('Vlans allowed on trunk', (lp) => (lp.cfg.allowed == null ? '1-4094' : lp.cfg.allowed === '' ? 'none' : lp.cfg.allowed));
  sect('Vlans allowed and active in management domain', (lp) => fmtList(lp.active));
  sect('Vlans in spanning tree forwarding state and not pruned', (lp) => fmtList(lp.active.filter((v) => { const inst = S.stp[d.id] && S.stp[d.id][v]; return inst && inst.ports[lp.name] && inst.ports[lp.name].state === 'FWD'; })));
  return L;
}
// ---------------------------------------------------------------- VLAN / VTP
function vlanPorts(c, v) {
  const d = c.dev, S = S_(c);
  const out = [];
  for (const n of d.ifNames(true)) {
    const t = ifType(n);
    if (t === 'Vlan' || t === 'Loopback') continue;
    const i = d.cfg.ifaces[n];
    if (i.sw !== true) continue;
    if (i.cg) { const r = S.ec[d.id][i.cg.id]; if (r && r.members[n] === 'P') continue; }
    const lp = lpOf(c, n);
    if (lp && lp.up && lp.oper === 'trunk') continue;
    if (t === 'Port-channel' && !(lp && lp.up)) continue;
    if (i.acc === v) out.push(shortIf(n));
    else if (i.voice === v) out.push(shortIf(n));
  }
  return out;
}
export function vlan(c, a) {
  const vdb = c.dev.vdb;
  const L = ['', 'VLAN Name                             Status    Ports', '---- -------------------------------- --------- -------------------------------'];
  let ids = Object.keys(vdb.vlans).map(Number).sort((x, y) => x - y);
  if (a.vid) { if (!vdb.vlans[a.vid]) return [`VLAN id ${a.vid} not found in current VLAN database`]; ids = [a.vid]; }
  if (a.vname) { ids = ids.filter((v) => vdb.vlans[v].name === a.vname); if (!ids.length) return [`VLAN ${a.vname} not found in current VLAN database`]; }
  for (const v of ids) {
    const x = vdb.vlans[v];
    const status = v >= 1002 ? 'act/unsup' : x.susp ? 'suspended' : 'active';
    const ports = vlanPorts(c, v);
    const rows = [];
    for (let k = 0; k < ports.length; k += 4) rows.push(ports.slice(k, k + 4).join(', ') + (k + 4 < ports.length ? ',' : ''));
    L.push(`${pad(v, 5)}${pad(x.name, 33)}${pad(status, 10)}${rows[0] || ''}`.replace(/\s+$/, ''));
    for (const r of rows.slice(1)) L.push(' '.repeat(48) + r);
  }
  if (a.brief) return L;
  L.push('', 'VLAN Type  SAID       MTU   Parent RingNo BridgeNo Stp  BrdgMode Trans1 Trans2', '---- ----- ---------- ----- ------ ------ -------- ---- -------- ------ ------');
  for (const v of ids) {
    const type = v === 1002 || v === 1004 ? 'fddi' : v === 1003 ? 'tr' : v === 1005 ? 'tr' : 'enet';
    const said = 100000 + v;
    L.push(`${pad(v, 5)}${pad(type, 6)}${pad(said, 11)}${pad(1500, 6)}${pad('-', 7)}${pad('-', 7)}${pad('-', 9)}${pad(v === 1004 ? 'ieee' : v === 1005 ? 'ibm' : '-', 5)}${pad(v === 1003 ? 'srb' : '-', 9)}${pad(0, 7)}0`);
  }
  L.push('', 'Remote SPAN VLANs', '------------------------------------------------------------------------------', '', '', 'Primary Secondary Type              Ports', '------- --------- ----------------- ------------------------------------------', '');
  return L;
}
export function vtpStatus(c) {
  const d = c.dev, v = d.vdb.vtp;
  const digest = [];
  const r = rng(hash32(JSON.stringify(d.vdb.vlans) + v.domain + v.pw));
  for (let k = 0; k < 16; k++) digest.push('0x' + Math.floor(r() * 256).toString(16).toUpperCase().padStart(2, '0'));
  const ex = Object.keys(d.vdb.vlans).length;
  const t = v.updated ? new Date(Date.UTC(1993, 2, 1) + (v.updated - d.rt.boot)) : null;
  const ts = t ? `${t.getUTCMonth() + 1}-${t.getUTCDate()}-${String(t.getUTCFullYear()).slice(2)} ${hms((v.updated - d.rt.boot) / 1000)}` : '0-0-00 00:00:00';
  const sv = S_(c).l3[d.id].find((x) => x.up && x.ifn.startsWith('Vlan'));
  return [
    'VTP Version capable             : 1 to 3',
    `VTP version running             : ${v.ver}`,
    `VTP Domain Name                 : ${v.domain}`,
    'VTP Pruning Mode                : Disabled',
    'VTP Traps Generation            : Disabled',
    `Device ID                       : ${d.bridgeMac}`,
    `Configuration last modified by ${v.updater || '0.0.0.0'} at ${ts}`,
    v.mode === 'server' ? `Local updater ID is ${sv ? sv.ip : '0.0.0.0'} ${sv ? 'on interface ' + shortIf(sv.ifn).replace('Vl', 'Vl') + ' (lowest numbered VLAN interface found)' : '(no valid interface found)'}` : null,
    '',
    'Feature VLAN:',
    '--------------',
    `VTP Operating Mode                : ${v.mode[0].toUpperCase() + v.mode.slice(1)}`,
    'Maximum VLANs supported locally   : 255',
    `Number of existing VLANs          : ${ex}`,
    `Configuration Revision            : ${v.mode === 'transparent' ? 0 : v.rev}`,
    `MD5 digest                        : ${digest.slice(0, 8).join(' ')} `,
    `                                    ${digest.slice(8).join(' ')} `,
  ].filter((x) => x !== null);
}
export function vtpPassword(c) { const v = c.dev.vdb.vtp; return [v.pw ? `VTP Password: ${v.pw}` : 'The VTP password is not configured.']; }
// ---------------------------------------------------------------- spanning tree
const vname = (v) => 'VLAN' + String(v).padStart(4, '0');
function stpPortRow(c, name, p, d) {
  const sh = shortIf(name);
  const sts = p.state === 'BKN' ? 'BKN*' : p.state;
  let type = 'P2p';
  if (p.edge) type = 'P2p Edge';
  if (d.cfg.ifaces[name] && d.cfg.ifaces[name].stp && d.cfg.ifaces[name].stp.link === 'shared') type = 'Shr';
  if (p.incon) type += ' *' + p.incon;
  return `${pad(sh, 20)}${pad(p.role, 5)}${pad(sts, 4)}${pad(p.cost, 10)}${pad(p.pid.pr + '.' + p.pid.num, 9)}${type}`;
}
function stpInstLines(c, v, inst) {
  const d = c.dev;
  const proto = d.cfg.stp.mode === 'rapid-pvst' ? 'rstp' : 'ieee';
  const L = [vname(v), `  Spanning tree enabled protocol ${proto}`];
  L.push(`  Root ID    Priority    ${inst.root.prio}`, `             Address     ${inst.root.mac}`);
  if (inst.isRoot) L.push('             This bridge is the root');
  else {
    L.push(`             Cost        ${inst.rootCost}`);
    if (inst.rootPort) L.push(`             Port        ${portIndex(d.model, inst.rootPort)} (${inst.rootPort})`);
  }
  L.push('             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec', '');
  const base = inst.bid.prio - v;
  L.push(`  Bridge ID  Priority    ${inst.bid.prio}  (priority ${base} sys-id-ext ${v})`, `             Address     ${inst.bid.mac}`, '             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec', `             Aging Time  300 sec`, '');
  L.push('Interface           Role Sts Cost      Prio.Nbr Type', '------------------- ---- --- --------- -------- --------------------------------');
  const order = d.ifNames(true);
  const names = Object.keys(inst.ports).sort((x, y) => order.indexOf(x) - order.indexOf(y));
  for (const n of names) L.push(stpPortRow(c, n, inst.ports[n], d));
  L.push('');
  return L;
}
export function spanningTree(c, a) {
  const d = c.dev, S = S_(c);
  const all = S.stp[d.id] || {};
  let vl = Object.keys(all).map(Number).sort((x, y) => x - y);
  if (a.vlans) {
    const missing = a.vlans.filter((v) => !all[v]);
    vl = a.vlans.filter((v) => all[v]);
    if (!vl.length) return [`Spanning tree instance(s) for vlan ${fmtList(a.vlans)} does not exist.`];
    if (missing.length && a.vlans.length === 1) return [`Spanning tree instance(s) for vlan ${fmtList(missing)} does not exist.`];
  }
  if (!vl.length) return ['No spanning tree instance exists.'];
  if (a.root) return stpRoot(c, vl);
  const L = [];
  for (const v of vl) L.push(...stpInstLines(c, v, all[v]));
  return L;
}
export function stpRoot(c, only) {
  const d = c.dev, S = S_(c);
  const all = S.stp[d.id] || {};
  const vl = Array.isArray(only) ? only : Object.keys(all).map(Number).sort((x, y) => x - y);
  const L = ['', '                                        Root    Hello Max Fwd', 'Vlan                   Root ID          Cost    Time  Age Dly  Root Port', '---------------- -------------------- --------- ----- --- ---  ------------'];
  for (const v of vl) {
    const i = all[v];
    L.push(`${pad(vname(v), 17)}${lpad(i.root.prio, 5)} ${i.root.mac}  ${lpad(i.rootCost, 8)}    2   20  15  ${i.rootPort ? shortIf(i.rootPort) : ''}`.replace(/\s+$/, ''));
  }
  return L;
}
export function stpSummary(c) {
  const d = c.dev, S = S_(c);
  const all = S.stp[d.id] || {};
  const vl = Object.keys(all).map(Number).sort((x, y) => x - y);
  const roots = vl.filter((v) => all[v].isRoot).map(vname);
  const st = d.cfg.stp;
  const L = [`Switch is in ${st.mode} mode`, `Root bridge for: ${roots.length ? roots.join(', ') : 'none'}`];
  const row = (k, v) => L.push(`${pad(k, 40)}is ${v}`);
  row('Extended system ID', 'enabled');
  row('Portfast Default', st.pfDefault ? 'enabled' : 'disabled');
  row('PortFast BPDU Guard Default', st.bgDefault ? 'enabled' : 'disabled');
  row('Portfast BPDU Filter Default', st.bfDefault ? 'enabled' : 'disabled');
  row('Loopguard Default', st.lgDefault ? 'enabled' : 'disabled');
  row('EtherChannel misconfig guard', 'enabled');
  L.push(`Configured Pathcost method used is ${st.pathcost}`);
  row('UplinkFast', 'disabled');
  row('BackboneFast', 'disabled');
  L.push('', 'Name                   Blocking Listening Learning Forwarding STP Active', '---------------------- -------- --------- -------- ---------- ----------');
  let tb = 0, tf = 0;
  for (const v of vl) {
    const ps = Object.values(all[v].ports);
    const b = ps.filter((p) => p.state !== 'FWD').length, f = ps.filter((p) => p.state === 'FWD').length;
    tb += b; tf += f;
    L.push(`${pad(vname(v), 23)}${lpad(b, 8)}${lpad(0, 10)}${lpad(0, 9)}${lpad(f, 11)}${lpad(b + f, 11)}`);
  }
  L.push('---------------------- -------- --------- -------- ---------- ----------', `${pad(vl.length + ' vlan' + (vl.length === 1 ? '' : 's'), 23)}${lpad(tb, 8)}${lpad(0, 10)}${lpad(0, 9)}${lpad(tf, 11)}${lpad(tb + tf, 11)}`);
  return L;
}
export function stpInterface(c, a) {
  const d = c.dev, S = S_(c);
  const all = S.stp[d.id] || {};
  const lp = lpOf(c, a.if);
  const name = lp ? lp.name : a.if;
  const vl = Object.keys(all).map(Number).sort((x, y) => x - y).filter((v) => all[v].ports[name]);
  if (a.portfast) return vl.map((v) => `${pad(vname(v), 20)}${portfastOn(d, lp) ? 'enabled' : 'disabled'}`);
  if (!vl.length) return ['no spanning tree info available for ' + a.if];
  const L = ['', 'Vlan                Role Sts Cost      Prio.Nbr Type', '------------------- ---- --- --------- -------- --------------------------------'];
  for (const v of vl) { const row = stpPortRow(c, name, all[v].ports[name], d); L.push(pad(vname(v), 20) + row.slice(20)); }
  return L;
}
// ---------------------------------------------------------------- EtherChannel
export function etherchannel(c, a) {
  const d = c.dev, S = S_(c);
  const ec = S.ec[d.id] || {};
  const groups = Object.keys(ec).map(Number).sort((x, y) => x - y);
  if (a.pc) {
    const L = ['                Channel-group listing: ', '                ----------------------', ''];
    for (const g of groups) {
      const r = ec[g];
      L.push(`Group: ${g} `, '----------', '                Port-channels in the group: ', '                ---------------------------', '', `Port-channel: ${shortIf(r.po)}    (Primary Aggregator)`, '', '------------', '', `Age of the Port-channel   = 0d:00h:${String(Math.floor(uptime(c) / 60000) % 60).padStart(2, '0')}m:${String(Math.floor(uptime(c) / 1000) % 60).padStart(2, '0')}s`, 'Logical slot/port   = 16/' + g + '          Number of ports = ' + Object.values(r.members).filter((f) => f === 'P').length, `HotStandBy port = null `, `Port state          = Port-channel ${r.up ? 'Ag-Inuse' : 'Ag-Not-Inuse'} `, `Protocol            =   ${r.proto === '-' ? '-' : r.proto}`, 'Port security      = Disabled', '', 'Ports in the Port-channel: ', '', 'Index   Load   Port     EC state        No of bits', '------+------+------+------------------+-----------');
      let k = 0;
      for (const p of Object.keys(r.members)) if (r.members[p] === 'P') L.push(`  ${k}     ${['00', 'FF', '55', 'AA'][k % 4]}     ${pad(shortIf(p), 7)}${pad(d.cfg.ifaces[p].cg.mode === 'on' ? 'On' : d.cfg.ifaces[p].cg.mode[0].toUpperCase() + d.cfg.ifaces[p].cg.mode.slice(1), 19)}${k++ === 0 ? 4 : 4}`);
      L.push('', '');
    }
    return L;
  }
  const L = ['Flags:  D - down        P - bundled in port-channel', '        I - stand-alone s - suspended', '        H - Hot-standby (LACP only)', '        R - Layer3      S - Layer2', '        U - in use      N - not in use, no aggregation', '        f - failed to allocate aggregator', '', '        M - not in use, minimum links not met', '        m - not in use, port not aggregated due to minimum links not met', '        u - unsuitable for bundling', '        w - waiting to be aggregated', '        d - default port', '', '        A - formed by Auto LAG', '', ''];
  L.push(`Number of channel-groups in use: ${groups.length}`, `Number of aggregators:           ${groups.length}`, '', 'Group  Port-channel  Protocol    Ports', '------+-------------+-----------+-----------------------------------------------');
  for (const g of groups) {
    const r = ec[g];
    const pi = d.cfg.ifaces[r.po];
    const fl = (r.l3 || (pi && pi.sw === false) ? 'R' : 'S') + (r.up ? 'U' : 'D');
    const ports = Object.keys(r.members).map((p) => `${shortIf(p)}(${r.members[p]})`);
    const rows = [];
    for (let k = 0; k < ports.length; k += 3) rows.push(ports.slice(k, k + 3).map((x) => pad(x, 12)).join('').replace(/\s+$/, ''));
    L.push(`${pad(g, 7)}${pad(shortIf(r.po) + '(' + fl + ')', 16)}${pad(r.proto, 12)}${rows[0] || ''}`);
    for (const x of rows.slice(1)) L.push(' '.repeat(35) + x);
  }
  return L;
}
// For each channel group running `proto`: its bundled ports, each with the neighbor device and that end's channel-group settings
function channelNeighbors(c, proto, modes) {
  const d = c.dev, S = S_(c), groups = [];
  for (const g of Object.keys(S.ec[d.id] || {})) {
    const r = S.ec[d.id][g];
    if (r.proto !== proto) continue;
    const rows = [];
    for (const p of Object.keys(r.members)) {
      const peer = S.phys[d.id][p].peer;
      if (!peer || r.members[p] === 'D') continue;
      const pd = c.net.devs[peer.dev];
      const pcg = pd.cfg.ifaces[peer.ifn].cg;
      if (pcg && modes.includes(pcg.mode)) rows.push({ p, peer, pd, pcg });
    }
    groups.push({ g, rows });
  }
  return groups;
}
export function lacpNeighbor(c) {
  const L = ['Flags:  S - Device is requesting Slow LACPDUs ', '        F - Device is requesting Fast LACPDUs', '        A - Device is in Active mode       P - Device is in Passive mode     ', ''];
  for (const { g, rows } of channelNeighbors(c, 'LACP', ['active', 'passive'])) {
    L.push(`Channel group ${g} neighbors`, '', 'Partner\'s information:', '', '                  LACP port                        Admin  Oper   Port    Port', 'Port      Flags   Priority  Dev ID          Age    key    Key    Number  State');
    for (const { p, peer, pd, pcg } of rows) {
      L.push(`${pad(shortIf(p), 10)}${pad('S' + (pcg.mode === 'active' ? 'A' : 'P'), 8)}${pad(32768, 10)}${pad(pd.bridgeMac, 16)}${pad(Math.floor(Math.random() * 25) + 's', 7)}${pad('0x0', 7)}${pad('0x' + pcg.id, 7)}${pad('0x' + (0x100 + portIndex(pd.model, peer.ifn)).toString(16).toUpperCase(), 8)}0x3D  `);
    }
    L.push('');
  }
  return L;
}
export function pagpNeighbor(c) {
  const L = ['Flags:  S - Device is sending Slow hello.  C - Device is in Consistent state.', '        A - Device is in Auto mode.        P - Device learns on physical port.', ''];
  for (const { g, rows } of channelNeighbors(c, 'PAgP', ['desirable', 'auto'])) {
    L.push(`Channel group ${g} neighbors`, '          Partner              Partner          Partner         Partner Group', 'Port      Name                 Device ID        Port       Age  Flags   Cap.');
    for (const { p, peer, pd, pcg } of rows) {
      L.push(`${pad(shortIf(p), 10)}${pad(pd.cfg.hostname, 21)}${pad(pd.bridgeMac, 17)}${pad(shortIf(peer.ifn), 11)}${lpad(Math.floor(Math.random() * 20 + 1) + 's', 3)} ${pad(pcg.mode === 'auto' ? 'SAC' : 'SC', 8)}${(0x10000 + pcg.id).toString(16).toUpperCase()}`);
    }
    L.push('');
  }
  return L;
}
export * from './show2.js';
