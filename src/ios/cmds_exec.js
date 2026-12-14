// User / privileged EXEC commands.
import { def } from './grammar.js';
import { checkPw } from './session.js';
import { isIp, isV6, clone, stable } from '../core/util.js';
import { ping, traceroute, resolveName, ping6, recordPing } from '../net/fwd.js';
import * as SH from './show.js';
import { renderBoot } from './boot.js';
import { renderRun } from './runconfig.js';
import { defaultVdb, newRuntime } from './device.js';
const X = 'user,priv';
const P = 'priv';
def(X, 'RSM', 'enable [@lvl:<0-15>]', (c) => {
  const s = c.s, cfg = c.cfg;
  if (c.mode === 'priv') return;
  const stored = cfg.enableSecret || cfg.enablePassword;
  if (!stored) { if (s.via !== 'console') { c.out('% No password set'); return; } s.enter('priv'); return; }
  let tries = 0;
  const ask = () => s.ask('Password: ', (v) => {
    const ok = cfg.enableSecret ? checkPw(cfg.enableSecret, v) : checkPw(cfg.enablePassword, v);
    if (ok) { s.enter('priv'); return []; }
    if (++tries >= 3) return ['% Bad secrets', ''];
    ask();
    return [];
  }, { secret: true });
  ask();
});
def(P, 'RSM', 'disable', (c) => c.s.enter('user'));
// exit or logout: ends a Telnet or SSH session, or returns the console to "Press RETURN"
const doExit = (c) => { const s = c.s; if (s.via === 'console') { const o = s.start('idle'); c.out(...o); return; } s.close(); };
def(X, 'RSM', 'exit', doExit);
def(X, 'RSM', 'logout', doExit);
def(X, 'RSM', 'quit', doExit);
def(P, 'RSM', 'configure [terminal]', (c, a) => {
  const go = () => { c.s.enter('config'); return ['Enter configuration commands, one per line.  End with CNTL/Z.']; };
  if (a.terminal) { c.out(...go()); return; }
  c.s.ask('Configuring from terminal, memory, or network [terminal]? ', (v) => (!v.trim() || 'terminal'.startsWith(v.trim().toLowerCase()) ? go() : ['?Must be "terminal", "memory" or "network"']));
});
// copy running-config startup-config
function saveConfig(c) { const d = c.dev; d.startup = clone(d.cfg); d.rt.savedAt = Date.now(); }
def(P, 'RSM', 'copy running-config startup-config', (c) => {
  c.s.ask('Destination filename [startup-config]? ', () => { saveConfig(c); return ['Building configuration...', { delay: 500 }, '[OK]']; });
}, { changes: true });
def(P, 'RSM', 'copy startup-config running-config', (c) => {
  c.s.ask('Destination filename [running-config]? ', () => {
    const d = c.dev;
    if (!d.startup) return ['%% Non-volatile configuration memory has not been set up or not present'];
    d.cfg = clone(d.startup);
    c.net.compute();
    c.net.emit(d.id, '%SYS-5-CONFIG_I: Configured from memory by console', { sev: 5 });
    const len = renderRun(d).join('\n').length;
    return [`${len} bytes copied in 0.416 secs (${Math.round(len / 0.416)} bytes/sec)`];
  });
}, { changes: true });
def(P, 'RSM', 'write [{memory|erase|terminal}=w]', (c, a) => {
  if (!a.w || a.w === 'memory') { saveConfig(c); c.out('Building configuration...', { delay: 400 }, '[OK]'); return; }
  if (a.w === 'terminal') { c.out(...renderRun(c.dev)); return; }
  eraseNv(c);
}, { changes: true });
// erase startup-config, after a [confirm] question
function eraseNv(c) {
  c.s.ask('Erasing the nvram filesystem will remove all configuration files! Continue? [confirm]', (v) => {
    if (v.trim() && !/^y/i.test(v.trim())) return [];
    c.dev.startup = null;
    c.net.emit(c.dev.id, '%SYS-7-NV_BLOCK_INIT: Initialized the geometry of nvram', { sev: 7 });
    return ['[OK]', 'Erase of nvram: complete'];
  });
}
def(P, 'RSM', 'erase {startup-config|nvram:}', (c) => eraseNv(c));
def(P, 'SM', 'delete {flash:vlan.dat|vlan.dat}', (c) => {
  c.s.ask('Delete filename [vlan.dat]? ', () => {
    c.s.ask('Delete flash:/vlan.dat? [confirm]', (v) => { if (v.trim() && !/^y/i.test(v.trim())) return []; c.dev.vlanDatDeleted = true; return []; });
    return [];
  });
});
def(P, 'RSM', 'reload', (c) => {
  const d = c.dev;
  const proceed = () => {
    c.s.ask('Proceed with reload? [confirm]', (v) => { if (v.trim() && !/^y/i.test(v.trim())) return []; return doReload(c); });
    return [];
  };
  const dirty = d.startup ? stable(d.startup) !== stable(d.cfg) : !!d.rt.modified;
  if (dirty) {
    c.s.ask('System configuration has been modified. Save? [yes/no]: ', (v) => {
      const t = v.trim().toLowerCase();
      if (t.startsWith('y')) { saveConfig(c); return ['Building configuration...', '[OK]', ...proceed()]; }
      if (t.startsWith('n')) return proceed();
      return ['% Please answer \'yes\' or \'no\'.'];
    });
  } else proceed();
}, { changes: true });
// reload: the device boots again from its startup-config
function doReload(c) {
  const d = c.dev, net = c.net;
  const fresh = d.startup ? clone(d.startup) : null;
  const base = new (d.constructor)(net, { id: d.id, model: d.model, x: d.x, y: d.y });
  d.cfg = fresh || base.cfg;
  if (d.vlanDatDeleted && d.vdb) { d.vdb = defaultVdb(); d.vlanDatDeleted = false; }
  const keep = { cmds: d.rt.cmds, syslogRx: d.rt.syslogRx };
  d.rt = newRuntime();
  Object.assign(d.rt, keep);
  d.rt.reloads = (d.rt.reloads || 0) + 1;
  net.compute();
  if (c.s.via !== 'console') { c.s.close(); return []; }
  c.s.enter('user');
  c.s.state = 'idle';
  return [{ delay: 900 }, ...renderBoot(d)];
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MALT = '{' + MONTHS.join('|') + '}=month';
def(P, 'RSM', `clock set @time:hh:mm:ss {@day:<1-31> ${MALT} | ${MALT.replace('=month', '=month2')} @day2:<1-31>} @year:<1993-2035>`, (c, a) => {
  const mon = a.month || a.month2;
  const day = a.day || a.day2;
  const mi = MONTHS.findIndex((m) => m.toLowerCase() === mon);
  const [h, m, s] = a.time.split(':').map(Number);
  const tz = c.cfg.tz ? c.cfg.tz.off * 3600000 : 0;
  c.dev.rt.clockSet = { base: Date.UTC(a.year, mi, day, h, m, s) - tz, at: Date.now() };
});
// ----- clear
def(P, 'RSM', 'clear arp-cache', (c) => { c.dev.rt.arp = {}; });
def(P, 'R', 'clear ip nat translation *', (c) => { c.dev.rt.nat = c.dev.rt.nat.filter((t) => t.type === 'static' && !t.proto); });
def(P, 'RM', 'clear ip ospf [@pid:<1-65535>] process', (c, a) => {
  c.s.ask(`Reset ${a.pid ? 'OSPF process ' + a.pid : 'ALL OSPF processes'}? [no]: `, (v) => {
    if (!/^y/i.test(v.trim())) return [];
    for (const pid of Object.keys(c.cfg.ospf)) if (!a.pid || +pid === a.pid) delete c.dev.rt.ospf[pid];
    // a reset tears adjacencies down and restarts DR elections on this router's segments
    for (const k of Object.keys(c.net.mem.dr)) {
      const m = c.net.mem.dr[k];
      if (m.dr && m.dr.startsWith(c.dev.id + '|')) m.dr = null;
      if (m.bdr && m.bdr.startsWith(c.dev.id + '|')) m.bdr = null;
    }
    c.net.compute();
    return [];
  });
});
def(P, 'RM', 'clear ip dhcp binding {*|@bip:A.B.C.D}', (c, a) => { if (a.bip) delete c.dev.rt.dhcpBind[a.bip]; else c.dev.rt.dhcpBind = {}; });
def(P, 'RM', 'clear ip dhcp conflict *', (c) => { c.dev.rt.dhcpConflict = {}; });
def(P, 'SM', 'clear mac address-table dynamic [{interface @if:IFACE | vlan @v:<1-4094>}]', (c, a) => {
  for (const k of Object.keys(c.dev.rt.mac)) {
    const e = c.dev.rt.mac[k];
    if (e.type !== 'DYNAMIC') continue;
    if (a.if && e.port !== a.if) continue;
    if (a.v && e.vlan !== a.v) continue;
    delete c.dev.rt.mac[k];
  }
});
def(P, 'RSM', 'clear counters [@if:IFACE]', (c) => {
  c.s.ask('Clear "show interface" counters on all interfaces [confirm]', () => { c.dev.rt.counters = {}; return []; });
});
def(P, 'SM', 'clear port-security {all|sticky|dynamic|configured}=what [interface @if:IFACE]', (c, a) => {
  for (const n of Object.keys(c.cfg.ifaces)) {
    if (a.if && n !== a.if) continue;
    const i = c.cfg.ifaces[n];
    if (!i.ps) continue;
    if (a.what === 'all' || a.what === 'dynamic') { if (c.dev.rt.psec[n]) c.dev.rt.psec[n].learned = []; }
    if (a.what === 'all' || a.what === 'sticky') i.ps.sticky = [];
    if (a.what === 'all' || a.what === 'configured') i.ps.macs = [];
  }
});
def(P, 'SM', 'clear errdisable interface @if:IFACE [vlan [@vl:VLANLIST]]', (c, a) => { delete c.dev.rt.errdis[a.if]; });
def(P, 'SM', 'clear ip dhcp snooping binding *', (c) => { c.dev.rt.snoopBind = {}; });
def(X, 'RSM', 'terminal length @len:<0-512>', (c, a) => { c.s.termLen = a.len; });
def(X, 'RSM', 'terminal monitor', (c) => { c.s.monitor = true; });
def(X, 'RSM', 'terminal no monitor', (c) => { c.s.monitor = false; });
def(X, 'RSM', 'terminal history size @n:<0-256>', () => {});
def(P, 'RSM', 'debug {ip {icmp|ospf {adj|events|hello}|nat|dhcp server packet|packet}|spanning-tree events|standby}', (c, a) => {
  const what = a.icmp ? 'ICMP packet' : a.adj ? 'OSPF adjacency events' : a.events ? (a.ospf ? 'OSPF events' : 'Spanning Tree event') : a.hello ? 'OSPF hello events' : a.nat ? 'IP NAT' : a.dhcp ? 'DHCP server packet' : a.standby ? 'HSRP' : 'IP packet';
  c.dev.rt.debug = (c.dev.rt.debug || []).concat(what);
  c.out(`${what} debugging is on`);
});
def(P, 'RSM', 'undebug all', (c) => { c.dev.rt.debug = []; c.out('All possible debugging has been turned off'); });
def(P, 'RSM', 'no debug all', (c) => { c.dev.rt.debug = []; c.out('All possible debugging has been turned off'); });
// ----- ping / traceroute
const POPT = '{repeat @count:<1-2147483647> | size @size:<36-18024> | source {@srcip:A.B.C.D | @srcif:IFACE} | timeout @to:<0-3600> | df-bit@df}*';
def(X, 'RSM', `ping [ip@pip] @target:WORD ${POPT}`, (c, a) => {
  if (isV6(a.target)) { c.out(...ipv6Ping(c, a.target, a)); return; }
  c.out(...runPing(c, a.target, { count: a.count, size: a.size, source: a.srcif || a.srcip }));
});
def(X, 'RSM', `ping ipv6 @t6:X:X:X:X::X ${POPT}`, (c, a) => c.out(...ipv6Ping(c, a.t6, a)));
def(P, 'RSM', 'ping', (c) => extendedPing(c));
// ping for an IPv6 address
function ipv6Ping(c, target, a) {
  const res = ping6(c.net, c.dev.id, target, { count: a.count });
  recordPing(c.net, c.dev, target, res);
  const ok = res.filter((r) => r.sym === '!');
  const out = ['Type escape sequence to abort.', `Sending ${res.length}, 100-byte ICMP Echos to ${target.toUpperCase()}, timeout is 2 seconds:`];
  for (const r of res) out.push({ delay: r.sym === '!' ? 120 : 900 }, { t: r.sym });
  out.push({ t: '', nl: true });
  out.push(`Success rate is ${Math.round((ok.length * 100) / res.length)} percent (${ok.length}/${res.length})` + (ok.length ? `, round-trip min/avg/max = ${minAvgMax(ok)} ms` : ''));
  return out;
}
// the round-trip times IOS prints after a ping: minimum/average/maximum
const minAvgMax = (ok) => { const r = ok.map((x) => x.rtt || 0); return `${Math.min(...r)}/${Math.round(r.reduce((a, b) => a + b, 0) / r.length)}/${Math.max(...r)}`; };
// ping: sends the echoes and prints !!!!! and the success rate
function runPing(c, target, o = {}) {
  const out = [];
  let ip = target;
  if (!isIp(target)) {
    const r = resolveName(c.net, c.dev, target);
    if (!r.ip) {
      if (c.cfg.domainLookup) out.push(`Translating "${target}"...domain server (255.255.255.255)`, { delay: 1500 });
      out.push('% Unrecognized host or address, or protocol not running.', '');
      return out;
    }
    ip = r.ip;
  }
  const count = o.count || 5;
  const size = o.size || 100;
  out.push('Type escape sequence to abort.', `Sending ${count}, ${size}-byte ICMP Echos to ${ip}, timeout is 2 seconds:`);
  if (o.source) {
    const e = c.net.st.l3[c.dev.id].find((x) => x.ifn === o.source || x.ip === o.source);
    if (!e) { out.push(`% Invalid source address- IP address not on any of our up interfaces`); return out; }
    out.push(`Packet sent with a source address of ${e.ip} `);
  }
  const r = ping(c.net, c.dev.id, ip, { count, size, source: o.source });
  recordPing(c.net, c.dev, ip, r.results);
  for (const x of r.results) out.push({ delay: x.sym === '!' ? 90 : x.sym === 'U' ? 300 : 1100 }, { t: x.sym });
  out.push({ t: '', nl: true });
  const ok = r.results.filter((x) => x.sym === '!');
  out.push(`Success rate is ${Math.round((ok.length * 100) / count)} percent (${ok.length}/${count})` + (ok.length ? `, round-trip min/avg/max = ${minAvgMax(ok)} ms` : ''));
  return out;
}
// ping with no address: asks for the target, count, size and source one question at a time
function extendedPing(c) {
  const s = c.s;
  const o = { proto: 'ip', count: 5, size: 100 };
  const q = (prompt, fn) => s.ask(prompt, (v) => fn(v.trim()) || []);
  q('Protocol [ip]: ', (v) => {
    if (v && !'ip'.startsWith(v.toLowerCase())) return ['% Protocol not supported in this simulator, use ip'];
    q('Target IP address: ', (t) => {
      if (!t) return ['% Bad IP address'];
      o.target = t;
      q('Repeat count [5]: ', (n) => {
        if (n) o.count = Math.max(1, Math.min(1000, +n || 5));
        q('Datagram size [100]: ', (sz) => {
          if (sz) o.size = +sz || 100;
          q('Timeout in seconds [2]: ', () => {
            q('Extended commands [n]: ', (x) => {
              if (!/^y/i.test(x)) return runPing(c, o.target, o);
              q('Source address or interface: ', (src) => {
                if (src) {
                  const ifn = c.dev.ifNames().find((n) => n.toLowerCase() === src.toLowerCase() || n.replace('GigabitEthernet', 'g').replace('FastEthernet', 'f').toLowerCase() === src.toLowerCase().replace(/igabitethernet|astethernet/, ''));
                  o.source = isIp(src) ? src : ifn || src;
                }
                q('Type of service [0]: ', () => {
                  q('Set DF bit in IP header? [no]: ', () => {
                    q('Validate reply data? [no]: ', () => {
                      q('Data pattern [0xABCD]: ', () => {
                        q('Loose, Strict, Record, Timestamp, Verbose[none]: ', () => { q('Sweep range of sizes [n]: ', () => runPing(c, o.target, o)); });
                      });
                    });
                  });
                });
              });
            });
          });
        });
      });
    });
  });
}
def(X, 'RSM', `traceroute [ip@pip] @target:WORD {source {@srcip:A.B.C.D | @srcif:IFACE} | probe @probe:<1-65535> | ttl @minttl:<0-255> @maxttl:<0-255> | numeric@numeric | timeout @to:<0-3600>}*`, (c, a) => {
  let ip = a.target;
  const out = [];
  if (!isIp(ip)) {
    const r = resolveName(c.net, c.dev, ip);
    if (!r.ip) { c.out(`Translating "${ip}"...domain server (255.255.255.255)`, '% Unrecognized host or address, or protocol not running.', ''); return; }
    ip = r.ip;
  }
  out.push('Type escape sequence to abort.', `Tracing the route to ${ip}`, 'VRF info: (vrf in name/id, vrf out name/id)');
  const r = traceroute(c.net, c.dev.id, ip, { source: a.srcif || a.srcip, maxTtl: a.maxttl || 30 });
  r.hops.forEach((probes, i) => {
    let line = `  ${i + 1}`.padEnd(4);
    let lastIp = null;
    for (const p of probes) {
      if (p.t === '*') line += ' * ';
      else { if (p.ip !== lastIp) { line += ' ' + p.ip; lastIp = p.ip; } line += p.flag ? ` !${p.flag} ` : ` ${p.ms} msec`; }
    }
    out.push({ delay: probes.every((p) => p.t === '*') ? 1500 : 250 }, line.replace(/\s+$/, ''));
  });
  c.out(...out);
});
// ----- telnet / ssh
def(X, 'RSM', 'telnet @host:WORD [@port:<1-65535>]', (c, a) => c.out(...c.s.openRemote('telnet', a.host, null, a.port)));
def(X, 'RSM', 'ssh [-v @ver:<1-2>] -l @user:WORD @host:WORD', (c, a) => c.out(...c.s.openRemote('ssh', a.host, a.user)));
def(X, 'RSM', 'show sessions', (c) => c.out(...(c.s.child ? [`Conn Host                Address             Byte  Idle Conn Name`, `*  1 ${c.s.childTarget.padEnd(19)} ${c.s.childTarget.padEnd(19)}    0     0 ${c.s.childTarget}`] : ['% No connections open'])));
// ----- show
const sh = (syntax, fn, dev = 'RSM', o = {}) => def(o.priv ? P : X, dev, 'show ' + syntax, (c, a) => c.out(...fn(c, a)), o);
sh('version', SH.version);
// a router's own DHCP client leases (`ip address dhcp`)
sh('dhcp lease', (c) => {
  const L = [];
  for (const [n, ls] of Object.entries(c.dev.rt.dhcpIf || {})) {
    if (!ls || !ls.ip) continue;
    L.push(`Temp IP addr: ${ls.ip}  for peer on Interface: ${n}`, `Temp  sub net mask: ${ls.mask}`, `   DHCP Lease server: ${ls.server || '0.0.0.0'}, state: 5 Bound`, `   DHCP transaction id: ${(0x1a2b + n.length * 97).toString(16).toUpperCase()}`, '   Lease: 86400 secs,  Renewal: 43200 secs,  Rebind: 75600 secs', `Temp default-gateway addr: ${ls.gw || '0.0.0.0'}`, '   Next timer fires after: 11:59:48', '   Retry count: 0   Client-ID: cisco-' + c.dev.macOf(n).replace(/\./g, '') + '-' + n.replace('GigabitEthernet', 'Gi'), `   Client-ID hex dump: ${Array.from('cisco-' + c.dev.macOf(n).replace(/\./g, '')).map((x) => x.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')).join('')}`, `   Hostname: ${c.dev.cfg.hostname}`, '');
  }
  return L.length ? L : [''];
}, 'R');
sh('running-config [{interface @if:IFACE | all@all | brief@brief}]', SH.running, 'RSM', { priv: true });
sh('startup-config', SH.startup, 'RSM', { priv: true });
sh('ip interface brief', SH.ipIntBrief);
sh('ip interface [@if:IFACE]', SH.ipInterface);
sh('interfaces [@if:IFACE]', SH.interfaces);
sh('interfaces [@if:IFACE] switchport', SH.intSwitchport, 'SM');
sh('interfaces status [err-disabled@errd]', SH.intStatus, 'SM');
sh('interfaces trunk', SH.intTrunk, 'SM');
sh('interfaces description', SH.intDesc);
sh('vlan [{brief@brief | id @vid:<1-4094> | name @vname:WORD}]', SH.vlan, 'SM');
sh('vtp status', SH.vtpStatus, 'SM');
sh('vtp password', SH.vtpPassword, 'SM');
sh('spanning-tree [vlan @vlans:VLANLIST] [{brief@brief | root@root | detail@detail}]', SH.spanningTree, 'SM');
sh('spanning-tree summary', SH.stpSummary, 'SM');
sh('spanning-tree root', SH.stpRoot, 'SM');
sh('spanning-tree interface @if:IFACE [{detail@detail | portfast@portfast}]', SH.stpInterface, 'SM');
sh('etherchannel [{summary@summary | port-channel@pc | detail@detail}]', SH.etherchannel, 'SM');
sh('lacp neighbor', SH.lacpNeighbor, 'SM');
sh('pagp neighbor', SH.pagpNeighbor, 'SM');
sh('ip route [{static@static | connected@connected | ospf@ospf | @dest:A.B.C.D [@dmask:A.B.C.D]}]', SH.ipRoute, 'RSM');
sh('ip ospf [@pid:<1-65535>]', SH.ospfProcess, 'RM');
sh('ip ospf neighbor [@if:IFACE] [detail@detail]', SH.ospfNeighbor, 'RM');
sh('ip ospf interface [{brief@brief | @if:IFACE}]', SH.ospfInterface, 'RM');
sh('ip ospf database', SH.ospfDatabase, 'RM');
sh('ip protocols', SH.ipProtocols, 'RM');
sh('standby [@if:IFACE] [brief@brief]', SH.standby, 'RM');
sh('access-lists [@name:WORD]', SH.accessLists, 'RSM');
sh('ip access-lists [@name:WORD]', SH.accessLists, 'RSM');
sh('ip nat translations [verbose@verbose]', SH.natTranslations, 'R');
sh('ip nat statistics', SH.natStatistics, 'R');
sh('ip dhcp binding', SH.dhcpBinding, 'RM');
sh('ip dhcp pool [@name:WORD]', SH.dhcpPool, 'RM');
sh('ip dhcp conflict', SH.dhcpConflict, 'RM');
sh('ip dhcp snooping', SH.snooping, 'SM');
sh('ip dhcp snooping binding', SH.snoopingBinding, 'SM');
sh('ip arp inspection [{vlan @v:VLANLIST | interfaces@ifs}]', SH.daiShow, 'SM');
sh('port-security', SH.portSecurity, 'SM');
sh('port-security interface @if:IFACE', SH.portSecurityIf, 'SM');
sh('port-security address', SH.portSecurityAddr, 'SM');
sh('mac address-table [{dynamic|static}=mtype] [{vlan @v:<1-4094> | interface @if:IFACE | address @maddr:H.H.H}]', SH.macTable, 'SM');
sh('mac address-table count', SH.macCount, 'SM');
sh('mac address-table aging-time', () => ['Global Aging Time:  300', 'Vlan    Aging Time', '----    ----------'], 'SM');
sh('arp', SH.arp);
sh('ip arp', SH.arp);
sh('cdp', SH.cdp);
sh('cdp neighbors [@if:IFACE] [detail@detail]', SH.cdpNeighbors);
sh('cdp interface [@if:IFACE]', SH.cdpInterface);
sh('cdp entry {*@all | @name:WORD}', SH.cdpEntry);
sh('lldp', SH.lldp);
sh('lldp neighbors [@if:IFACE] [detail@detail]', SH.lldpNeighbors);
sh('clock [detail@detail]', SH.clock);
sh('ntp status', SH.ntpStatus);
sh('ntp associations', SH.ntpAssoc);
sh('logging', SH.logging);
sh('users', SH.users);
sh('ssh', SH.ssh);
sh('ip ssh', SH.ipSsh);
sh('history', (c) => c.s.hist.map((h) => '  ' + h));
sh('flash:', SH.flash);
sh('flash', SH.flash);
def(P, 'RSM', 'dir [flash:]', (c) => c.out(...SH.flash(c)));
sh('crypto key mypubkey rsa', SH.cryptoKey, 'RSM');
sh('errdisable recovery', SH.errRecovery, 'SM');
sh('privilege', (c) => [`Current privilege level is ${c.s.mode === 'priv' ? 15 : 1}`]);
sh('hosts', SH.hosts);
sh('ipv6 interface brief', SH.v6Brief);
sh('ipv6 interface [@if:IFACE]', SH.v6Interface);
sh('ipv6 route [{static@static | connected@connected}]', SH.v6Route);
sh('ipv6 neighbors', SH.v6Neighbors);
sh('snmp community', SH.snmpCommunity, 'RSM', { priv: true });
sh('debugging', (c) => (c.dev.rt.debug && c.dev.rt.debug.length ? c.dev.rt.debug.map((d) => `  ${d} debugging is on`) : []));
sh('controllers [@if:IFACE]', SH.controllers);
sh('dtp [interface @if:IFACE]', SH.dtpShow, 'SM');
