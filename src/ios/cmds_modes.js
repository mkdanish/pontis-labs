// Line, router ospf, vlan, dhcp pool and named ACL sub-modes.
import { def } from './grammar.js';
import { ip2n, n2ip, maskLen, netN, lenToMask, isIp } from '../core/util.js';
import { pwObj, vlanTouch, aclEntry, addAclEntry, sameEntry } from './cmds_util.js';
import { STD, EXT, addStd } from './cmds_global.js';
const mod = (c) => { c.dev.rt.modified = true; };
// the console or VTY lines being configured
const lines = (c) => {
  const L = c.cfg.lines;
  if (c.ctx.type === 'con') return [L.con];
  if (c.ctx.type === 'aux') return [];
  return c.ctx.idx.map((k) => L.vty[k]);
};
// runs a command handler on every line being configured
const eachLine = (c, fn) => { mod(c); for (const l of lines(c)) fn(l); };
// ----- line
def('line', 'RSM', 'exit', (c) => c.s.enter('config'), { no: false });
def('line', 'RSM', 'password {@lpw:WORD | 0 @lpw0:WORD | 7 @lenc:WORD}', (c, a) => eachLine(c, (l) => {
  if (c.neg) { l.pw = null; return; }
  l.pw = a.lenc ? { enc7: a.lenc, pw: null } : pwObj(c.cfg, a.lpw ?? a.lpw0);
}), { no: 'password [@x:LINE]' });
def('line', 'RSM', 'login [local@local]', (c, a) => {
  eachLine(c, (l) => { l.login = c.neg ? 'none' : a.local ? 'local' : 'line'; });
  if (!c.neg && !a.local && c.ctx.type === 'con' && !c.cfg.lines.con.pw) c.out('% Login disabled on line 0, until \'password\' is set');
});
def('line', 'RSM', 'exec-timeout @min:<0-35791> [@sec:<0-2147483>]', (c, a) => eachLine(c, (l) => { l.timeout = c.neg ? null : [a.min, a.sec || 0]; }), { no: 'exec-timeout [@x:LINE]' });
def('line', 'RSM', 'logging synchronous', (c) => eachLine(c, (l) => { l.sync = !c.neg; }));
def('line', 'RSM', 'transport input {all|none|ssh|telnet}*', (c, a) => {
  const sel = ['all', 'none', 'ssh', 'telnet'].filter((k) => a[k]);
  if (!c.neg && !sel.length) { c.out('% Incomplete command.'); return; }
  if (c.ctx.type === 'con') { c.out('% Invalid input detected at \'^\' marker.'); return; }
  eachLine(c, (l) => { l.transport = c.neg ? null : sel.includes('all') ? ['all'] : sel.includes('none') ? ['none'] : sel; });
});
def('line', 'RSM', 'transport output {all|none|ssh|telnet}*', (c, a) => eachLine(c, (l) => { l.tout = c.neg ? null : ['all', 'none', 'ssh', 'telnet'].filter((k) => a[k]); }));
def('line', 'RSM', 'access-class @acl:WORD {in|out}=dir', (c, a) => eachLine(c, (l) => {
  const k = a.dir === 'in' ? 'acIn' : 'acOut';
  l[k] = c.neg ? null : a.acl;
}));
def('line', 'RSM', 'privilege level @lvl:<0-15>', (c, a) => eachLine(c, (l) => { l.priv = c.neg ? null : a.lvl; }), { no: 'privilege level [@lvl:<0-15>]' });
def('line', 'RSM', 'history size @hs:<0-256>', (c, a) => eachLine(c, (l) => { l.hist = c.neg ? null : a.hs; }), { no: 'history size [@hs:<0-256>]' });
// ----- router ospf
const proc = (c) => c.cfg.ospf[c.ctx.pid];
def('router', 'RM', 'exit', (c) => c.s.enter('config'), { no: false });
def('router', 'RM', 'network @addr:A.B.C.D @wc:A.B.C.D area @narea:WORD', (c, a) => {
  a = { ...a, area: a.narea };
  mod(c);
  const p = proc(c);
  const ar = /^\d+$/.test(a.area) ? +a.area : isIp(a.area) ? a.area : null;
  if (ar === null) { c.out('% Invalid input detected at \'^\' marker.'); return; }
  // IOS stores the network with wildcard bits cleared
  const addr = n2ip((ip2n(a.addr) & ~ip2n(a.wc)) >>> 0);
  if (c.neg) { p.networks = p.networks.filter((x) => !(x.addr === addr && x.wc === a.wc)); return; }
  const ex = p.networks.find((x) => x.addr === addr && x.wc === a.wc);
  if (ex) { if (String(ex.area) !== String(ar)) c.out(`% OSPF: "network ${addr} ${a.wc} area ${ex.area}" is already configured`); return; }
  p.networks.push({ addr, wc: a.wc, area: ar });
}, { no: 'network @addr:A.B.C.D @wc:A.B.C.D [area @narea:WORD]' });
def('router', 'RM', 'router-id @rid:A.B.C.D', (c, a) => {
  mod(c);
  const p = proc(c);
  p.rid = c.neg ? null : a.rid;
  const run = c.dev.rt.ospf[c.ctx.pid];
  const P = c.net.st && c.net.st.ospf && c.net.st.ospf[c.dev.id] && c.net.st.ospf[c.dev.id][c.ctx.pid];
  const hasNbr = P && P.nbrs && P.nbrs.length > 0;
  if (run && run.rid && run.rid !== (c.neg ? null : a.rid)) {
    if (hasNbr) c.out('% OSPF: Reload or use "clear ip ospf process" command, for this to take effect');
    else delete c.dev.rt.ospf[c.ctx.pid];
  }
  if (!c.neg) {
    for (const [id, d] of Object.entries(c.net.devs)) {
      if (id === c.dev.id || d.isHost) continue;
      for (const pid of Object.keys(d.rt.ospf || {})) if (d.rt.ospf[pid].rid === a.rid) c.out(`% OSPF: Router-ID ${a.rid} is in use by ospf process ${pid}`);
    }
  }
}, { no: 'router-id [@rid:A.B.C.D]' });
def('router', 'RM', 'passive-interface {default@pdef | @pif:IFACE}', (c, a) => {
  mod(c);
  const p = proc(c);
  if (a.pdef) { p.passiveDefault = !c.neg; p.nonPassive = []; p.passive = []; return; }
  if (p.passiveDefault) {
    if (c.neg) { if (!p.nonPassive.includes(a.pif)) p.nonPassive.push(a.pif); }
    else p.nonPassive = p.nonPassive.filter((x) => x !== a.pif);
    return;
  }
  if (c.neg) p.passive = p.passive.filter((x) => x !== a.pif);
  else if (!p.passive.includes(a.pif)) p.passive.push(a.pif);
});
def('router', 'RM', 'auto-cost reference-bandwidth @refbw:<1-4294967>', (c, a) => {
  mod(c);
  proc(c).refbw = c.neg ? 100 : a.refbw;
  c.out('% OSPF: Reference bandwidth is changed.', '        Please ensure reference bandwidth is consistent across all routers.');
}, { no: 'auto-cost reference-bandwidth [@refbw:<1-4294967>]' });
def('router', 'RM', 'auto-cost', (c) => { mod(c); proc(c).noAutoCost = c.neg; });
def('router', 'RM', 'default-information originate [always@always] {metric @dm:<0-16777214> | metric-type @dmt:<1-2>}*', (c, a) => {
  mod(c);
  proc(c).defaultInfo = c.neg ? null : { always: !!a.always, metric: a.dm ?? null, type: a.dmt || 2 };
}, { no: 'default-information originate [@x:LINE]' });
def('router', 'RM', 'maximum-paths @maxp:<1-32>', (c, a) => { mod(c); proc(c).maxPaths = c.neg ? 4 : a.maxp; }, { no: 'maximum-paths [@maxp:<1-32>]' });
def('router', 'RM', 'distance @dist:<1-255>', (c, a) => { mod(c); proc(c).distance = c.neg ? null : a.dist; }, { no: 'distance [@dist:<1-255>]' });
def('router', 'RM', 'log-adjacency-changes [detail]', (c) => { mod(c); proc(c).logAdj = !c.neg; });
def('router', 'RM', 'shutdown', (c) => { mod(c); proc(c).shut = !c.neg; });
// ----- vlan
def('vlan', 'SM', 'exit', (c) => c.s.enter('config'), { no: false });
def('vlan', 'SM', 'name @vname:WORD', (c, a) => {
  mod(c);
  const vdb = c.dev.vdb;
  if (vdb.vtp.mode === 'client') { c.out('VTP VLAN configuration not allowed when device is in CLIENT mode.'); return; }
  if (a.vname.length > 32) { c.out('% Invalid name: too long'); return; }
  for (const v of c.ctx.vlans) {
    if (!vdb.vlans[v]) continue;
    if (v === 1 || (v >= 1002 && v <= 1005)) { c.out(`Default VLAN ${v} may not have its name changed.`); continue; }
    vdb.vlans[v].name = c.neg ? 'VLAN' + String(v).padStart(4, '0') : a.vname;
  }
  vlanTouch(c.dev);
}, { no: 'name [@vname:WORD]' });
def('vlan', 'SM', 'state {active|suspend}=vst', (c, a) => {
  mod(c);
  for (const v of c.ctx.vlans) if (c.dev.vdb.vlans[v] && v !== 1) c.dev.vdb.vlans[v].susp = !c.neg && a.vst === 'suspend';
  vlanTouch(c.dev);
}, { no: 'state [@x:LINE]' });
// ----- dhcp pool
const pool = (c) => c.cfg.dhcp.pools[c.ctx.pool];
def('dhcp', 'RM', 'exit', (c) => c.s.enter('config'), { no: false });
def('dhcp', 'RM', 'network @net:A.B.C.D {@nmask:A.B.C.D | @plen:WORD}', (c, a) => {
  mod(c);
  const p = pool(c);
  if (c.neg) { p.net = null; p.mask = null; return; }
  let mask = a.nmask;
  if (!mask) {
    const m = /^\/(\d{1,2})$/.exec(a.plen);
    if (!m || +m[1] > 32) { c.out('% Invalid input detected at \'^\' marker.'); return; }
    mask = lenToMask(+m[1]);
  }
  const len = maskLen(mask);
  if (len == null) { c.out(`% Bad mask ${mask}`); return; }
  if (netN(ip2n(a.net), len) !== ip2n(a.net)) { c.out(`% ${a.net} ${mask} is an invalid network.`); return; }
  for (const [nm, q] of Object.entries(c.cfg.dhcp.pools)) if (nm !== c.ctx.pool && q.net === a.net && q.mask === mask) { c.out(`% ${a.net}/${len} is already configured in pool ${nm}`); return; }
  p.net = a.net;
  p.mask = mask;
}, { no: 'network [@x:LINE]' });
def('dhcp', 'RM', 'default-router @r1:A.B.C.D [@r2:A.B.C.D [@r3:A.B.C.D]]', (c, a) => { mod(c); pool(c).router = c.neg ? [] : [a.r1, a.r2, a.r3].filter(Boolean); }, { no: 'default-router [@x:LINE]' });
def('dhcp', 'RM', 'dns-server @d1:A.B.C.D [@d2:A.B.C.D [@d3:A.B.C.D]]', (c, a) => { mod(c); pool(c).dns = c.neg ? [] : [a.d1, a.d2, a.d3].filter(Boolean); }, { no: 'dns-server [@x:LINE]' });
def('dhcp', 'RM', 'domain-name @dom:WORD', (c, a) => { mod(c); pool(c).domain = c.neg ? null : a.dom; }, { no: 'domain-name [@dom:WORD]' });
def('dhcp', 'RM', 'lease {@days:<0-365> [@hours:<0-23> [@mins:<0-59>]] | infinite@inf}', (c, a) => {
  mod(c);
  pool(c).lease = c.neg ? null : a.inf ? 'infinite' : [a.days, a.hours || 0, a.mins || 0];
}, { no: 'lease [@x:LINE]' });
def('dhcp', 'RM', 'option @opt:<0-254> {ip @oip:A.B.C.D | ascii @oasc:LINE}', (c, a) => { mod(c); const p = pool(c); p.opts = p.opts || {}; if (c.neg) delete p.opts[a.opt]; else p.opts[a.opt] = a.oip || a.oasc; }, { no: 'option @opt:<0-254> [@x:LINE]' });
// ----- named ACLs
const acl = (c) => c.cfg.acls[c.ctx.acl];
// no <sequence number> in a named ACL: removes that entry
function delSeq(c, seq) {
  const A = acl(c);
  const before = A.entries.length;
  A.entries = A.entries.filter((e) => e.seq !== seq);
  if (A.entries.length === before) c.out(`% Access list entry ${seq} does not exist`);
}
// no permit|deny ... in a named ACL: removes the matching entry
function delMatch(c, e) {
  const A = acl(c);
  const i = A.entries.findIndex((x) => sameEntry({ ...x, log: !!x.log }, { ...e, log: !!e.log }));
  if (i >= 0) A.entries.splice(i, 1);
}
for (const [mode, SYN, type] of [['sacl', STD, 'standard'], ['eacl', EXT, 'extended']]) {
  def(mode, 'RSM', 'exit', (c) => c.s.enter('config'), { no: false });
  // the entry's sequence number is captured as `seqnum`: `seq` is the "source port eq" flag of an extended entry
  def(mode, 'RSM', `[@seqnum:<1-2147483647>] ${SYN}`, (c, a) => {
    mod(c);
    const A = acl(c);
    if (c.neg) { delSeq(c, a.seqnum); return; }
    if (a.seqnum != null && A.entries.some((e) => e.seq === a.seqnum)) { c.out(`% Duplicate sequence number`); return; }
    const e = aclEntry(a, type);
    if (type === 'standard') addStd(c, A, e, a.seqnum);
    else addAclEntry(A, e, a.seqnum);
  }, { no: '@seqnum:<1-2147483647> [@rest:LINE]' });
  def(mode, 'RSM', SYN, (c, a) => { mod(c); if (c.neg) delMatch(c, aclEntry(a, type)); });
  def(mode, 'RSM', '[@rseq:<1-2147483647>] remark @rem:LINE', (c, a) => {
    mod(c);
    const A = acl(c);
    if (c.neg) { A.entries = A.entries.filter((e) => !(e.remark && e.remark === a.rem)); return; }
    addAclEntry(A, { remark: a.rem }, a.rseq);
  });
}
// ----- ARP ACL entries (arp access-list NAME)
def('arpacl', 'SM', 'exit', (c) => c.s.enter('config'), { no: false });
def('arpacl', 'SM', '{permit|deny}=act ip host @aip:A.B.C.D mac host @amac:H.H.H', (c, a) => {
  mod(c);
  const L = (c.cfg.arpAcls[c.ctx.acl] = c.cfg.arpAcls[c.ctx.acl] || []);
  const same = (e) => e.ip === a.aip && e.mac.toLowerCase() === a.amac.toLowerCase();
  if (c.neg) { c.cfg.arpAcls[c.ctx.acl] = L.filter((e) => !same(e)); return; }
  if (!L.some(same)) L.push({ act: a.act, ip: a.aip, mac: a.amac.toLowerCase() });
});
