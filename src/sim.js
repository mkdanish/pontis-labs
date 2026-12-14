// Public entry for the simulator: build a lab network, run config scripts, sessions, events, timers.
import { Network, cdpRepeat } from './net/net.js';
import { Session } from './ios/session.js';
import { PcSession } from './ios/pc.js';
import './ios/cmds_exec.js';
import './ios/cmds_global.js';
import './ios/cmds_if.js';
import './ios/cmds_modes.js';
import { dhcpRequest, syslogOut } from './net/fwd.js';
import { fmtClock } from './ios/show.js';
import { clone } from './core/util.js';
import { renderRun } from './ios/runconfig.js';
export { Network, Session, PcSession, renderRun };
// types a block of configuration on a device (a lab's starting configuration) and returns any errors
function applyScript(net, devId, text, opts = {}) {
  const d = net.devs[devId];
  if (d.isHost) return [];
  const s = new Session(net, d, { via: 'console' });
  s.state = 'ready';
  s.mode = 'priv';
  const errors = [];
  s.exec('configure terminal');
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim() || line.trim().startsWith('!')) continue;
    if (s.pending) { s.input(line); continue; }
    if (s.mode === 'priv' && !/^\s*(end|exit)\s*$/i.test(line)) s.exec('configure terminal');
    const out = s.input(line.trim());
    for (const o of out) if (typeof o === 'string' && /^%|Command rejected|Invalid|^Bad mask|overlaps/.test(o.trim())) errors.push(`${devId}: ${line.trim()} -> ${o.trim()}`);
    if (s.pending && !/^\s*banner/i.test(line)) {
      // auto-confirm prompts (e.g. crypto key modulus) with the default answer
      if (/modulus/i.test(s.pending.prompt)) s.input('2048');
      else if (/\[yes\/no\]/i.test(s.pending.prompt)) s.input('yes');
      else if (/confirm|\?\s*$/i.test(s.pending.prompt)) s.input('');
    }
  }
  while (s.pending) s.input('');
  if (opts.verbose && errors.length) console.log(errors.join('\n'));
  return errors;
}
// applies a lab's PC settings: IPv4 or DHCP, IPv6, and a server's services
function setPc(net, id, p) {
  const d = net.devs[id];
  Object.assign(d.cfg, { ip: p.ip || null, mask: p.mask || null, gw: p.gw || null, dns: p.dns || null, dhcp: !!p.dhcp });
  if (p.v6 !== undefined) d.cfg.v6 = p.v6;
  if (p.v6len) d.cfg.v6len = p.v6len;
  if (p.v6gw !== undefined) d.cfg.v6gw = p.v6gw;
  if (p.v6mode) d.cfg.v6mode = p.v6mode;
  if (p.svc && d.cfg.svc) Object.assign(d.cfg.svc, p.svc);
}
// Build a lab network from a lab spec { id, devices:[{id, model, x, y, init?, pc?}], links:[[a,b]], ... }
export function buildLab(spec) {
  const net = new Network({ id: spec.id, devices: spec.devices, links: spec.links }, { seed: spec.id });
  const errors = [];
  for (const d of spec.devices) { if (d.pc) setPc(net, d.id, d.pc); if (d.vdb) net.devs[d.id].vdb = Object.assign(net.devs[d.id].vdb, clone(d.vdb)); }
  net.compute();
  for (const d of spec.devices) if (d.init) errors.push(...applyScript(net, d.id, d.init));
  // everything in a fresh lab boots at the same moment: elections see all candidates together
  net.mem.dr = {};
  net.mem.hsrp = {};
  for (const id of net.order) net.devs[id].rt.ospf = {};
  net.compute();
  for (const d of spec.devices) {
    const dev = net.devs[d.id];
    if (d.saved && !dev.isHost) dev.startup = clone(dev.cfg);
    dev.rt.cmds = [];
    dev.rt.modified = false;
  }
  net.compute();
  for (const d of spec.devices) if (d.pc && d.pc.dhcp) dhcpRequest(net, d.id);
  for (const ev of spec.events || []) if (ev.at === 'start') ev.run(net);
  net.compute();
  net.takeEvents();
  net.initErrors = errors;
  return net;
}
// Turn pending simulator events into console lines; keep per-device log buffers; send syslog.
export function flushEvents(net) {
  const evs = net.takeEvents();
  const out = [];
  for (const e of evs) {
    const d = net.devs[e.dev];
    if (!d || d.isHost) continue;
    let text = e.text;
    if (d.cfg.timestamps) {
      const fake = { net, dev: d };
      const t = fmtClock(fake, d, true);
      const parts = t.split(' ');
      const star = t.startsWith('*') ? '*' : '';
      // "*Mar  1 00:12:34.567: %MSG"
      const time = parts[0].replace('*', '');
      text = `${star}${parts[3]} ${String(parts[4]).padStart(2, ' ')} ${time}: ${text}`;
    }
    d.rt.log.push({ t: Date.now(), sev: e.sev, text });
    if (d.rt.log.length > 200) d.rt.log.shift();
    try { syslogOut(net, d.id, text, e.sev); } catch (err) { /* ignore */ }
    const con = d.cfg.logging;
    const showCon = con.on !== false && con.console !== false && (typeof con.console !== 'number' || e.sev <= con.console);
    out.push({ dev: d.id, text, delay: e.delay || 0, console: showCon, sev: e.sev });
  }
  return out;
}
// Periodic housekeeping: err-disable recovery, DHCP retries for clients without a lease.
export function tick(net, now = Date.now()) {
  let changed = false;
  for (const id of net.order) {
    const d = net.devs[id];
    if (d.isHost) {
      if (d.cfg.dhcp && (!d.rt.lease || d.rt.lease.apipa) && (!d.rt.lastDhcp || now - d.rt.lastDhcp > 4000)) {
        d.rt.lastDhcp = now;
        const r = dhcpRequest(net, id);
        if (r.ok) changed = true;
      }
      continue;
    }
    // router interfaces with `ip address dhcp` ask for a lease until they get one
    for (const [n, i] of Object.entries(d.cfg.ifaces)) {
      if (!i.ipDhcp) { if (d.rt.dhcpIf && d.rt.dhcpIf[n]) { delete d.rt.dhcpIf[n]; changed = true; } continue; }
      const ls = d.rt.dhcpIf && d.rt.dhcpIf[n];
      if (ls && ls.ip) continue;
      d.rt.dhcpAt = d.rt.dhcpAt || {};
      if (d.rt.dhcpAt[n] && now - d.rt.dhcpAt[n] < 4000) continue;
      d.rt.dhcpAt[n] = now;
      const r = dhcpRequest(net, id, n);
      if (r.ok) {
        changed = true;
        net.emit(id, `%DHCP-6-ADDRESS_ASSIGN: Interface ${n} assigned DHCP address ${r.lease.ip}, mask ${r.lease.mask}, hostname ${d.cfg.hostname}`, { sev: 6 });
      }
    }
    d.rt.errdisAt = d.rt.errdisAt || {};
    for (const n of Object.keys(d.rt.errdis)) {
      if (!d.rt.errdisAt[n]) d.rt.errdisAt[n] = now;
      const cause = d.rt.errdis[n];
      if (d.cfg.errRec && d.cfg.errRec.causes.includes(cause) && now - d.rt.errdisAt[n] >= d.cfg.errRec.interval * 1000) {
        delete d.rt.errdis[n];
        delete d.rt.errdisAt[n];
        net.emit(id, `%PM-4-ERR_RECOVER: Attempting to recover from ${cause} err-disable state on ${n.replace('FastEthernet', 'Fa').replace('GigabitEthernet', 'Gi')}`, { sev: 4 });
        changed = true;
      }
    }
    for (const n of Object.keys(d.rt.errdisAt)) if (!d.rt.errdis[n]) delete d.rt.errdisAt[n];
  }
  if (changed) net.compute();
  if (cdpRepeat(net, now)) changed = true;
  return changed;
}
// a console session on a device: the IOS command line, or a PC's command prompt
export function newSession(net, devId) { const d = net.devs[devId]; return d.isHost ? new PcSession(net, d) : new Session(net, d, { via: 'console' }); }
// Serialize / restore the parts of a lab a learner changes.
export function saveState(net) {
  const devs = {};
  for (const id of net.order) {
    const d = net.devs[id];
    devs[id] = { cfg: d.cfg, vdb: d.vdb || null, startup: d.startup, lease: d.rt.lease || null, errdis: d.rt.errdis, psec: d.rt.psec, cmds: d.rt.cmds.slice(-120), dhcpBind: d.rt.dhcpBind, snoopBind: d.rt.snoopBind, vdd: !!d.vlanDatDeleted };
  }
  return clone({ v: 1, devs, mem: { dr: net.mem.dr, hsrp: net.mem.hsrp } });
}
// restores a lab state saved by saveState, then recomputes the network
export function loadState(net, st) {
  if (!st || st.v !== 1) return false;
  for (const id of Object.keys(st.devs)) {
    const d = net.devs[id];
    if (!d) continue;
    const s = st.devs[id];
    d.cfg = clone(s.cfg);
    if (s.vdb && d.vdb) d.vdb = clone(s.vdb);
    d.startup = s.startup ? clone(s.startup) : null;
    d.rt.lease = s.lease;
    d.rt.errdis = s.errdis || {};
    d.rt.psec = s.psec || {};
    d.rt.cmds = s.cmds || [];
    d.rt.dhcpBind = s.dhcpBind || {};
    d.rt.snoopBind = s.snoopBind || {};
    d.vlanDatDeleted = !!s.vdd;
  }
  if (st.mem) { net.mem.dr = st.mem.dr || {}; net.mem.hsrp = st.mem.hsrp || {}; }
  net.prev = null;
  net.compute();
  net.takeEvents();
  return true;
}
