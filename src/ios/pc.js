// PC / server command prompt (Windows-style) built on the IOS session for telnet/ssh nesting.
import { Session } from './session.js';
import { isIp, isMask, isV6, v6str, v6parse, macColon } from '../core/util.js';
import { ping, traceroute, dhcpRequest, resolveName, hostAddr, ping6, hostV6Addr, recordPing } from '../net/fwd.js';
const HELP = [
  ['?', 'Display the list of available commands'],
  ['arp', 'Display the arp table (arp -a, arp -d)'],
  ['cls', 'Clear the screen'],
  ['help', 'Display the list of available commands'],
  ['ipconfig', 'Display or set IP configuration (ipconfig /all, /release, /renew, ipconfig IP MASK [GATEWAY])'],
  ['ipv6config', 'Display IPv6 configuration'],
  ['nslookup', 'Query a DNS server'],
  ['ping', 'Send echo messages (ping [-n count] [-t] target)'],
  ['ssh', 'Secure shell client (ssh -l username target)'],
  ['telnet', 'Telnet client (telnet target)'],
  ['tracert', 'Trace route to a destination'],
];
// A PC's command prompt (Windows style): ipconfig, ping, tracert, nslookup, arp, telnet and ssh. It extends the
// IOS session so that a Telnet or SSH connection from the PC runs an IOS session inside it.
export class PcSession extends Session {
  constructor(net, dev) { super(net, dev, { via: 'console' }); this.mode = 'pc'; }
  get prompt() { if (this.child) return this.child.prompt; if (this.pending) return this.pending.prompt; return 'C:\\>'; }
  // the first lines the prompt shows
  start() { return ['Simulated PC command line. Type help for commands.', '']; }
  // ? help: only inside a Telnet or SSH session
  helpText(line) { return this.child ? this.child.helpText(line) : null; }
  // Tab completion: only inside a Telnet or SSH session
  complete(line) { return this.child ? this.child.complete(line) : null; }
  ctrlZ() { return this.child ? this.child.ctrlZ() : []; }
  ctrlC() { if (this.child) return this.child.ctrlC(); this.pending = null; return []; }
  // one typed line: to the remote session if one is open, else a PC command
  input(raw) {
    if (this.child) return super.input(raw);
    if (this.pending) return super.input(raw);
    const line = raw.trim();
    if (!line) return [];
    this.hist.push(line);
    this.dev.rt.cmds.push({ mode: 'pc', line, cmd: line.split(/\s+/)[0].toLowerCase(), t: Date.now() });
    const out = this.run(line);
    this.net.compute();
    return out;
  }
  // runs one PC command and returns its output lines
  run(line) {
    const net = this.net, d = this.dev;
    const parts = line.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    // switches such as /ALL or -A work in any case, as in Windows
    const args = parts.slice(1).map((a) => (/^[-/]/.test(a) ? a.toLowerCase() : a));
    switch (cmd) {
      case '?': case 'help': return ['', 'Available commands', ...HELP.map(([k, v]) => `${k.padEnd(12)}${v}`), ''];
      case 'cls': return [{ cls: true }];
      case 'exit': return [];
      case 'ipconfig': return this.ipconfig(args);
      case 'ipv6config': return this.ipv6config();
      case 'arp': {
        if (args[0] === '-d') { d.rt.arp = {}; return ['']; }
        if (args[0] !== '-a') return ['', 'Usage: arp -a | arp -d', ''];
        const ents = Object.keys(d.rt.arp);
        if (!ents.length) return ['No ARP Entries Found'];
        const out = ['  Internet Address      Physical Address      Type'];
        for (const ip of ents) out.push(`  ${ip.padEnd(22)}${d.rt.arp[ip].mac.padEnd(22)}dynamic`);
        return ['', ...out, ''];
      }
      case 'ping': return this.ping(args);
      case 'tracert': return this.tracert(args);
      case 'nslookup': {
        const name = args[0];
        const h = hostAddr(d);
        if (!h || !h.dns) return ['', 'Server: [::]', 'Address: ::', '', `*** UnKnown can't find ${name || ''}: No response from server`, ''];
        if (!name) return ['', `Default Server: ${h.dns}`, `Address: ${h.dns}`, ''];
        const r = resolveName(net, d, name);
        const L = d.rt.dnsq || (d.rt.dnsq = []);
        L.push({ name: String(name).toLowerCase(), ip: r.ip || null, ok: !!r.ip, gen: net.gen || 0 });
        if (L.length > 40) L.shift();
        if (r.ip) return ['', `Server: [${h.dns}]`, `Address:  ${h.dns}`, '', 'Non-authoritative answer:', `Name:   ${name}`, `Address:  ${r.ip}`, ''];
        return ['', `Server: [${h.dns}]`, `Address:  ${h.dns}`, '', `*** ${h.dns} can't find ${name}: ${r.err === 'nx' ? 'Non-existent domain' : 'No response from server'}`, ''];
      }
      case 'telnet': { if (!args[0]) return ['Usage: telnet target [port]']; return this.openRemote('telnet', args[0], null, args[1] ? +args[1] : undefined); }
      case 'ssh': {
        const i = args.indexOf('-l');
        if (i < 0 || !args[i + 1] || !args[i + 2]) return ['', 'Usage: SSH -l username target', ''];
        const out = this.openRemote('ssh', args[i + 2], args[i + 1]);
        return out;
      }
    }
    return [`Invalid Command.`];
  }
  // ipconfig, ipconfig /all, /release and /renew
  ipconfig(args) {
    const d = this.dev, net = this.net;
    const a0 = (args[0] || '').toLowerCase();
    if (a0 === '/release') {
      if (!d.cfg.dhcp) return ['', 'The operation failed as no adapter is in the state permissible for this operation.', ''];
      d.rt.lease = null;
      net.bump();
      net.compute();
      return ['', '   IP Address......................: 0.0.0.0', '   Subnet Mask.....................: 0.0.0.0', '   Default Gateway.................: 0.0.0.0', '   DNS Server......................: 0.0.0.0', ''];
    }
    if (a0 === '/renew') {
      if (!d.cfg.dhcp) { d.cfg.dhcp = true; d.cfg.ip = null; }
      net.bump();
      net.compute();
      const r = dhcpRequest(net, d.id);
      net.compute();
      const L = d.rt.lease;
      if (!r.ok) return ['', 'DHCP request failed. APIPA is being used.', '', `   IP Address......................: ${L.ip}`, `   Subnet Mask.....................: ${L.mask}`, '   Default Gateway.................: 0.0.0.0', '   DNS Server......................: 0.0.0.0', ''];
      return ['', `   IP Address......................: ${L.ip}`, `   Subnet Mask.....................: ${L.mask}`, `   Default Gateway.................: ${L.gw || '0.0.0.0'}`, `   DNS Server......................: ${L.dns || '0.0.0.0'}`, ''];
    }
    if (isIp(args[0] || '')) {
      if (!isMask(args[1] || '')) return ['Invalid subnet mask.'];
      if (args[2] && !isIp(args[2])) return ['Invalid default gateway.'];
      d.cfg.dhcp = false;
      d.cfg.ip = args[0];
      d.cfg.mask = args[1];
      d.cfg.gw = args[2] || null;
      d.rt.lease = null;
      net.bump();
      net.compute();
      return [''];
    }
    const h = hostAddr(d);
    const s = net.st;
    const ll = (s.v6[d.id] || []).find((e) => e.ll);
    const g6 = hostV6Addr(net, s, d);
    const L = ['', 'FastEthernet0 Connection:(default port)', '', `   Connection-specific DNS Suffix..: ${(h && h.domain) || ''}`];
    if (a0 === '/all') { L.push(`   Physical Address................: ${d.macOf('FastEthernet0').toUpperCase()}`); }
    L.push(`   Link-local IPv6 Address.........: ${ll ? v6str(ll.g) : '::'}`, `   IPv6 Address....................: ${g6 ? v6str(g6.g) : '::'}`);
    L.push(`   ${d.cfg.dhcp && h && h.apipa ? 'Autoconfiguration ' : ''}IPv4 Address....................: ${h ? h.ip : '0.0.0.0'}`.replace('Autoconfiguration IPv4 Address....................', 'Autoconfiguration IPv4 Address..'));
    L.push(`   Subnet Mask.....................: ${h ? h.mask : '0.0.0.0'}`);
    const gw6 = d.cfg.v6mode === 'auto' && g6 && g6.gw ? v6str(g6.gw) : d.cfg.v6gw ? d.cfg.v6gw.toUpperCase() : '::';
    L.push(`   Default Gateway.................: ${gw6}`, `                                     ${h && h.gw ? h.gw : '0.0.0.0'}`);
    if (a0 === '/all') {
      L.push(`   DHCP Servers....................: ${d.cfg.dhcp && h && h.server ? h.server : '0.0.0.0'}`, `   DHCPv6 IAID.....................: `, `   DHCPv6 Client DUID..............: 00-01-00-01-${macColon(d.macOf('FastEthernet0'))}`, `   DNS Servers.....................: ::`, `                                     ${h && h.dns ? h.dns : '0.0.0.0'}`);
    }
    L.push('');
    return L;
  }
  // ipv6config: the PC's IPv6 addresses and gateway
  ipv6config() {
    const s = this.net.st, d = this.dev;
    const ll = (s.v6[d.id] || []).find((e) => e.ll);
    const g6 = hostV6Addr(this.net, s, d);
    return ['', 'FastEthernet0 Connection:(default port)', '', `   IPv6 Address....................: ${g6 ? v6str(g6.g) + '/' + (g6.len || 64) : '::'}`, `   Link-local IPv6 Address.........: ${ll ? v6str(ll.g) : '::'}`, `   Default Gateway.................: ${d.cfg.v6mode === 'auto' && g6 && g6.gw ? v6str(g6.gw) : d.cfg.v6gw || '::'}`, `   Autoconfiguration...............: ${d.cfg.v6mode === 'auto' ? 'Enabled' : 'Disabled'}`, ''];
  }
  // ping [-n count] [-t] target
  ping(args) {
    const net = this.net, d = this.dev;
    let count = 4, target = null;
    for (let k = 0; k < args.length; k++) {
      if (args[k] === '-n') count = Math.max(1, Math.min(100, +args[++k] || 4));
      else if (args[k] === '-t') count = 8; // continuous ping: a few more replies
      else target = args[k];
    }
    if (!target) return ['', 'Usage: ping [-n count] [-t] target_name', ''];
    if (isV6(target)) {
      const res = ping6(net, d.id, target, { count });
      recordPing(net, d, target, res);
      const out = ['', `Pinging ${target} with 32 bytes of data:`, ''];
      for (const r of res) out.push({ delay: r.sym === '!' ? 350 : 1300 }, r.sym === '!' ? `Reply from ${v6str(v6parse(target))}: bytes=32 time${r.rtt ? '=' + r.rtt + 'ms' : '<1ms'} TTL=${r.ttl}` : 'Request timed out.');
      return out.concat(stats(target, res));
    }
    let ip = target;
    if (!isIp(target)) {
      const r = resolveName(net, d, target);
      if (!r.ip) return ['', `Ping request could not find host ${target}. Please check the name and try again.`, ''];
      ip = r.ip;
    }
    const out = ['', `Pinging ${ip} with 32 bytes of data:`, ''];
    const r = ping(net, d.id, ip, { count });
    recordPing(net, d, ip, r.results);
    for (const x of r.results) {
      if (x.sym === '!') out.push({ delay: 350 }, `Reply from ${ip}: bytes=32 time${x.rtt ? '=' + x.rtt + 'ms' : '<1ms'} TTL=${x.ttl}`);
      else if (x.sym === 'U') out.push({ delay: 500 }, `Reply from ${x.from}: Destination host unreachable.`);
      else out.push({ delay: 1300 }, 'Request timed out.');
    }
    return out.concat(stats(ip, r.results));
  }
  // tracert target
  tracert(args) {
    const target = args[args.length - 1];
    if (!target) return ['', 'Usage: tracert target_name', ''];
    let ip = target;
    if (!isIp(target)) {
      const r = resolveName(this.net, this.dev, target);
      if (!r.ip) return ['', `Unable to resolve target system name ${target}.`, ''];
      ip = r.ip;
    }
    const r = traceroute(this.net, this.dev.id, ip, {});
    const out = ['', `Tracing route to ${ip} over a maximum of 30 hops: `, ''];
    r.hops.forEach((probes, k) => {
      const ipS = (probes.find((p) => p.ip) || {}).ip;
      const cell = (p) => (p.t === '*' ? '*'.padEnd(10) : p.flag ? '!' + p.flag.padEnd(9) : (p.ms ? p.ms + ' ms' : '0 ms').padEnd(10));
      out.push({ delay: probes.every((p) => p.t === '*') ? 1500 : 300 }, `${String(k + 1).padStart(3)}   ${probes.map(cell).join('')}${ipS || 'Request timed out.'}`);
    });
    out.push('', 'Trace complete.', '');
    return out;
  }
}
// the ping statistics Windows prints after the replies
function stats(ip, res) {
  const ok = res.filter((x) => x.sym === '!');
  const lost = res.length - ok.length;
  const out = ['', `Ping statistics for ${ip}:`, `    Packets: Sent = ${res.length}, Received = ${ok.length}, Lost = ${lost} (${Math.round((lost * 100) / res.length)}% loss),`];
  if (ok.length) {
    const t = ok.map((x) => x.rtt || 0);
    out.push('Approximate round trip times in milli-seconds:', `    Minimum = ${Math.min(...t)}ms, Maximum = ${Math.max(...t)}ms, Average = ${Math.round(t.reduce((a, b) => a + b, 0) / t.length)}ms`);
  }
  out.push('');
  return out;
}
