// Live topology drawing: devices, cables, port lights (forwarding, blocking, down).
import { esc, h } from './dom.js';
import { shortIf } from '../ios/ifnames.js';
import { hostAddr, hostV6Addr } from '../net/fwd.js';
import { ledShape } from './icons.js';
import SEGPLAN from '../labs/segplan.js';
import { v6str } from '../core/util.js';
const NS = 'http://www.w3.org/2000/svg';
// diagram zoom: below 1 draws it closer together, above 1 spreads it out (drag or scroll to move around)
const ZSTEPS = [0.5, 0.6, 0.75, 0.9, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
// the light of a port: forwarding, blocking, down or err-disabled
function portState(net, dev, ifn) {
  const S = net.st;
  const ph = S && S.phys[dev] && S.phys[dev][ifn];
  if (!ph) return { cls: 'down', text: 'no link' };
  if (!ph.up) {
    const why = { admin: 'administratively down', err: 'err-disabled', down: 'down (far end)', nolink: 'not connected' }[ph.why] || 'down';
    return { cls: ph.why === 'err' ? 'err' : 'down', text: why };
  }
  const d = net.devs[dev];
  if (!d.isL2) return { cls: 'fwd', text: 'up' };
  const lp = S.memberLp[dev] && S.memberLp[dev][ifn];
  const po = lp && lp !== ifn ? lp : null;
  const lpo = S.lp[dev] && S.lp[dev][lp];
  if (lpo && !lpo.up) return { cls: 'down', text: 'not bundled / suspended', po };
  if (lpo && lpo.cfg.sw === false) return { cls: 'fwd', text: 'routed port, up', po };
  const inst = S.stp && S.stp[dev];
  const fwd = [], blk = [];
  if (inst) for (const v of Object.keys(inst)) { const p = inst[v].ports[lp]; if (!p) continue; (p.state === 'FWD' ? fwd : blk).push(v); }
  if (!fwd.length && blk.length) return { cls: 'blk', text: `STP blocking (VLAN ${blk.join(', ')})`, po };
  return { cls: 'fwd', text: blk.length ? `forwarding; blocking VLAN ${blk.join(', ')}` : 'forwarding', po };
}
// the SVG symbol of a device kind
function glyph(kind, r) {
  const a = (x1, y1, x2, y2) => {
    const ang = Math.atan2(y2 - y1, x2 - x1), k = r * 0.24;
    const p1 = [x2 - k * Math.cos(ang - 0.5), y2 - k * Math.sin(ang - 0.5)], p2 = [x2 - k * Math.cos(ang + 0.5), y2 - k * Math.sin(ang + 0.5)];
    return `M${x1} ${y1}L${x2} ${y2}M${p1[0].toFixed(1)} ${p1[1].toFixed(1)}L${x2} ${y2}L${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  };
  if (kind === 'router') {
    const q = r * 0.62, i = r * 0.16;
    return `<circle class="body" r="${r}"/><ellipse class="rim" rx="${r}" ry="${r * 0.32}" cy="${-r * 0.02}"/>` +
      `<path class="sym" d="${a(-i, -i, -q, -q)}${a(i, i, q, q)}${a(q, -q, i, -i)}${a(-q, q, -i, i)}"/>`;
  }
  if (kind === 'switch' || kind === 'mls') {
    const w = r * 1.25, hh = r * 0.78, x = r * 0.72;
    let s = `<rect class="body" x="${-w}" y="${-hh}" width="${2 * w}" height="${2 * hh}" rx="${r * 0.18}"/>` +
      `<path class="sym" d="${a(-x, -r * 0.3, x, -r * 0.3)}${a(x, r * 0.3, -x, r * 0.3)}"/>`;
    if (kind === 'mls') s += `<circle class="mark" cx="${w - r * 0.05}" cy="${-hh + r * 0.05}" r="${r * 0.36}"/><path class="sym sym-s" d="M${w - r * 0.2} ${-hh + r * 0.05}h${r * 0.3}M${w - r * 0.05} ${-hh - r * 0.1}v${r * 0.3}"/>`;
    return s;
  }
  if (kind === 'server') {
    const w = r * 0.62, hh = r * 1.05;
    return `<rect class="body" x="${-w}" y="${-hh}" width="${2 * w}" height="${2 * hh}" rx="${r * 0.12}"/>` +
      `<path class="sym" d="M${-w * 0.6} ${-hh * 0.55}h${w * 1.2}M${-w * 0.6} ${-hh * 0.2}h${w * 1.2}M${-w * 0.6} ${hh * 0.15}h${w * 1.2}"/><circle class="led" cx="0" cy="${hh * 0.6}" r="${r * 0.1}"/>`;
  }
  const w = r * 1.05, hh = r * 0.7;
  return `<rect class="body" x="${-w}" y="${-hh - r * 0.12}" width="${2 * w}" height="${2 * hh}" rx="${r * 0.12}"/>` +
    `<rect class="screen" x="${-w + r * 0.16}" y="${-hh + r * 0.04}" width="${2 * w - r * 0.32}" height="${2 * hh - r * 0.32}" rx="${r * 0.05}"/>` +
    `<path class="stand" d="M0 ${hh - r * 0.12}v${r * 0.3}M${-r * 0.42} ${hh + r * 0.2}h${r * 0.84}"/>`;
}
// The network diagram: devices, cables, port lights, subnet labels and interface addresses, with zoom and panning.
// Clicking a device opens its console.
export class Topology {
  constructor({ net, lab, onPick }) {
    this.net = net;
    this.lab = lab;
    this.onPick = onPick;
    this.sel = null;
    this.el = document.createElement('div');
    this.el.className = 'topo';
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('role', 'group');
    this.svg.setAttribute('aria-label', 'Lab topology. Choose a device to open its console.');
    this.el.appendChild(this.svg);
    this.svg.addEventListener('click', (e) => {
      if (this.dragged) { this.dragged = false; return; }
      const g = e.target.closest('[data-dev]');
      if (g) this.onPick(g.dataset.dev);
    });
    // zoom: the layout is drawn to fit the box, and the view box zooms into it; drag to pan while zoomed,
    // Ctrl/Cmd + wheel (or a trackpad pinch) zooms around the pointer
    this.view = { z: 1, cx: null, cy: null };
    const zbtn = (label, text, fn) => h('button', { type: 'button', class: 'zb', 'aria-label': label, title: label, onclick: fn }, text);
    this.zOut = zbtn('Zoom out', '\u2212', () => this.step(-1));
    this.zIn = zbtn('Zoom in', '+', () => this.step(1));
    this.zFit = zbtn('Fit the diagram to the box', 'Fit', () => { this.view.cx = null; this.view.cy = null; this.zoomTo(1); });
    this.zPct = h('span', { class: 'zpct', 'aria-live': 'polite' }, '100%');
    this.controls = h('div', { class: 'zoom', role: 'group', 'aria-label': 'Diagram zoom' }, this.zOut, this.zPct, this.zIn, this.zFit);
    this.svg.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const at = this.toLayout(e);
        this.wz = (this.wz || this.view.z) * Math.exp(-e.deltaY * 0.004);
        if (!this.wraf) this.wraf = requestAnimationFrame(() => { this.wraf = 0; const z = this.wz; this.wz = 0; this.zoomTo(z, at); });
        return;
      }
      if (!this.el.classList.contains('zoomed')) return;
      e.preventDefault();
      this.view.cx += e.deltaX;
      this.view.cy += e.deltaY;
      this.applyView();
    }, { passive: false });
    this.svg.addEventListener('pointerdown', (e) => {
      if (!this.el.classList.contains('zoomed') || e.button !== 0) return;
      this.drag = { x: e.clientX, y: e.clientY, cx: this.view.cx, cy: this.view.cy, id: e.pointerId, moved: false };
    });
    this.svg.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      const r = this.svg.getBoundingClientRect();
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 5) return;
      if (!d.moved) { d.moved = true; try { this.svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } this.el.classList.add('panning'); }
      const k = this.BW / (r.width || 1);
      this.view.cx = d.cx - dx * k;
      this.view.cy = d.cy - dy * k;
      this.applyView();
    });
    const end = (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      if (d.moved) this.dragged = true;
      this.drag = null;
      this.el.classList.remove('panning');
    };
    this.svg.addEventListener('pointerup', end);
    this.svg.addEventListener('pointercancel', end);
    this.svg.addEventListener('keydown', (e) => {
      const g = e.target.closest('[data-dev]');
      if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); this.onPick(g.dataset.dev); }
    });
    // the subnets each cable carries once the lab is solved (tools/segplan.mjs), printed over the cables
    this.plan = SEGPLAN[lab.id] || {};
    // when each configured address was first drawn: a new one pops in (and keeps animating across redraws)
    this.popAt = {};
    this.primed = false;
    this.ro = new ResizeObserver(() => this.render());
    this.ro.observe(this.el);
  }
  // the addresses configured on a router port (or routed switch port), its subinterfaces and its port-channel
  addrLines(dev, ifn) {
    const S = this.net.st, d = this.net.devs[dev];
    if (!S || !d || d.isHost) return [];
    let base = ifn;
    const lpn = S.memberLp && S.memberLp[dev] && S.memberLp[dev][ifn];
    if (lpn && lpn !== ifn) { const i = d.cfg.ifaces[lpn]; if (!i || i.sw !== false) return []; base = lpn; }
    else if (d.kind !== 'router' && !(d.cfg.ifaces[ifn] && d.cfg.ifaces[ifn].sw === false)) return [];
    const out = [];
    const tag = (n) => (n === base ? '' : n.slice(base.length) + ' ');
    const mine = (n) => n === base || (d.kind === 'router' && n.startsWith(base + '.'));
    const upOf = (n) => { const st = S.ifst[dev] && S.ifst[dev][n]; return !!st && st.link === 'up' && st.proto === 'up'; };
    for (const e of S.l3[dev] || []) if (mine(e.ifn)) { const a = e.ip + '/' + e.len; out.push({ ifn: e.ifn, a, t: tag(e.ifn) + a, up: e.up }); }
    for (const e of S.v6[dev] || []) if (!e.ll && mine(e.ifn)) { const a = v6str(e.g, false) + '/' + e.len; out.push({ ifn: e.ifn, a, t: tag(e.ifn) + a, up: upOf(e.ifn) }); }
    return out.sort((a, b) => (a.ifn === base ? -1 : b.ifn === base ? 1 : a.ifn.localeCompare(b.ifn, 'en', { numeric: true })));
  }
  // SVIs and loopbacks: addresses that sit on no cable, listed under the selected device
  ownLines(dev) {
    const S = this.net.st, d = this.net.devs[dev];
    if (!S || !d || d.isHost) return [];
    const out = [];
    const nm = (n) => shortIf(n).replace('Loopback', 'Lo');
    for (const e of S.l3[dev] || []) if (/^(Vlan|Loopback)/.test(e.ifn)) { const a = e.ip + '/' + e.len; out.push({ ifn: e.ifn, a, t: nm(e.ifn) + ' ' + a, up: e.up }); }
    for (const e of S.v6[dev] || []) if (!e.ll && /^(Vlan|Loopback)/.test(e.ifn)) { const a = v6str(e.g, false) + '/' + e.len; out.push({ ifn: e.ifn, a, t: nm(e.ifn) + ' ' + a }); }
    return out;
  }
  // highlights a device, and brings it into view when zoomed in
  select(id) {
    this.sel = id;
    // zoomed in: bring the chosen device into view
    if (this.view.z > 1 && this.pos && this.pos[id]) { this.view.cx = this.pos[id].x; this.view.cy = this.pos[id].y; }
    this.render();
  }
  // a point of the drawing under the mouse
  toLayout(e) {
    const r = this.svg.getBoundingClientRect(), vb = this.svg.viewBox.baseVal;
    if (!r.width || !vb || !vb.width) return null;
    return { x: vb.x + ((e.clientX - r.left) / r.width) * vb.width, y: vb.y + ((e.clientY - r.top) / r.height) * vb.height };
  }
  // zooms one step in (dir 1) or out (dir -1)
  step(dir) {
    const z = this.view.z;
    const next = dir > 0 ? ZSTEPS.find((x) => x > z + 0.01) : [...ZSTEPS].reverse().find((x) => x < z - 0.01);
    if (next) this.zoomTo(next);
  }
  // zoom to z, keeping `at` (a point of the drawing) where it is on screen, or else the middle of the view
  zoomTo(z, at) {
    const v = this.view, z0 = v.z;
    z = Math.max(ZSTEPS[0], Math.min(ZSTEPS[ZSTEPS.length - 1], z));
    if (Math.abs(z - 1) < 0.02) z = 1;
    if (Math.abs(z - z0) < 0.001) return;
    const k = z / z0;
    if (v.cx != null && this.BW) {
      // the drawing scales by k; keep the anchor at the same place in the box
      const ax = at ? at.x : v.cx, ay = at ? at.y : v.cy;
      const sx = ax - (v.cx - this.BW / 2), sy = ay - (v.cy - this.BH / 2);
      v.cx = ax * k - sx + this.BW / 2;
      v.cy = ay * k - sy + this.BH / 2;
    }
    v.z = z;
    this.render();
  }
  // the box shows a window of the drawing at its real size: centered when the drawing is smaller, movable when larger
  applyView() {
    const W = this.W, H = this.H, BW = this.BW, BH = this.BH;
    if (!W || !BW) return;
    const v = this.view;
    const fx = W <= BW, fy = H <= BH;
    const cx = fx ? W / 2 : Math.max(BW / 2, Math.min(W - BW / 2, v.cx == null ? W / 2 : v.cx));
    const cy = fy ? H / 2 : Math.max(BH / 2, Math.min(H - BH / 2, v.cy == null ? H / 2 : v.cy));
    v.cx = cx;
    v.cy = cy;
    this.svg.setAttribute('viewBox', `${(cx - BW / 2).toFixed(1)} ${(cy - BH / 2).toFixed(1)} ${BW} ${BH}`);
    this.el.classList.toggle('zoomed', !fx || !fy);
    this.zPct.textContent = Math.round(v.z * 100) + '%';
    this.zOut.disabled = v.z <= ZSTEPS[0] + 0.001;
    this.zIn.disabled = v.z >= ZSTEPS[ZSTEPS.length - 1] - 0.001;
    this.zFit.disabled = v.z === 1;
  }
  // stops watching the diagram's size
  destroy() { this.ro.disconnect(); }
  // draws the whole diagram as SVG
  render() {
    const BW = this.el.clientWidth, BH = this.el.clientHeight;
    if (!BW || !BH) return;
    // zoom spreads the drawing out or draws it closer together, the way a taller or shorter box does: the layout is
    // made for a canvas of the box's size times the zoom, and shown at its real size, so text never grows or shrinks
    const W = Math.round(BW * this.view.z), H = Math.round(BH * this.view.z);
    const net = this.net, lab = this.lab;
    const narrow = BW < 560;
    // busy labs: smaller symbols, and port names only around the selected device
    const busy = net.links.length > 8;
    const r = narrow ? 15 : BW < 760 || busy ? 18 : 21;
    const subOf = (d) => {
      const dev = net.devs[d.id];
      if (d.label) return d.label;
      if (!dev || !dev.isHost) return '';
      const a = hostAddr(dev);
      if (a && a.ip) return a.ip + (dev.cfg.dhcp ? ' (DHCP)' : '');
      // an IPv6-only host: its global address
      const g6 = net.st ? hostV6Addr(net, net.st, dev) : null;
      if (g6 && g6.g) return v6str(g6.g, false) + (dev.cfg.v6mode === 'auto' ? ' (SLAAC)' : '');
      return dev.cfg.dhcp ? 'DHCP: no lease' : 'no address';
    };
    const widest = narrow ? 0 : Math.max(0, ...lab.devices.map((d) => subOf(d).length * 7.9));
    const px = Math.max(r * 2.4, widest / 2 + 8), top = r * 1.6, bot = r * 1.45 + 38;
    // fit the lab's layout to the box: keep its proportions, grow it a little, centre it
    const xs = lab.devices.map((d) => d.x), ys = lab.devices.map((d) => d.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const bw = Math.max(40, W - 2 * px), bh = Math.max(30, H - top - bot);
    const nw = ((x1 - x0) / 100) * bw, nh = ((y1 - y0) / 100) * bh;
    const iw = nw ? nw * Math.min(bw / nw, 1.35) : 0, ih = nh ? nh * Math.min(bh / nh, 1.6) : 0;
    const ox = px + (bw - iw) / 2, oy = top + (bh - ih) / 2;
    const pos = {};
    for (const d of lab.devices) pos[d.id] = { x: ox + (x1 > x0 ? (d.x - x0) / (x1 - x0) : 0.5) * iw, y: oy + (y1 > y0 ? (d.y - y0) / (y1 - y0) : 0.5) * ih };
    // space already taken: device symbols and their name labels; port labels avoid these and each other
    const taken = [];
    const ownAt = {};
    for (const d of lab.devices) {
      const p = pos[d.id];
      const nw2 = (d.id.length * 9) / 2 + 2, sw2 = (subOf(d).length * 7.9) / 2 + 2;
      const rr = d.id === this.sel ? r * 1.45 : r * 1.3;
      taken.push({ x1: p.x - rr, y1: p.y - rr, x2: p.x + rr, y2: p.y + rr });
      taken.push({ x1: p.x - nw2, y1: p.y + r * 1.45, x2: p.x + nw2, y2: p.y + r * 1.45 + 18 });
      if (subOf(d) && !narrow) taken.push({ x1: p.x - sw2, y1: p.y + r * 1.45 + 18, x2: p.x + sw2, y2: p.y + r * 1.45 + 34 });
    }
    const inside = (b) => b.x1 >= 2 && b.y1 >= 2 && b.x2 <= W - 2 && b.y2 <= H - 2;
    // how badly a box collides: overlapped area, and a large penalty for leaving the drawing
    const cost = (b) => {
      let c = inside(b) ? 0 : 1e6;
      for (const o of taken) {
        const ox = Math.min(b.x2, o.x2) - Math.max(b.x1, o.x1), oy = Math.min(b.y2, o.y2) - Math.max(b.y1, o.y1);
        if (ox > 0 && oy > 0) c += ox * oy;
      }
      return c;
    };
    // the selected device's SVIs and loopbacks: below its name, above it, or to one side, whichever collides least
    {
      const d = lab.devices.find((x) => x.id === this.sel);
      const own = d && pos[d.id] ? this.ownLines(d.id) : [];
      if (own.length) {
        const p = pos[d.id];
        const ow = Math.max(...own.map((x) => x.t.length)) * 7.9 + 4, oh = 15 * own.length + 2;
        const below = r * 1.45 + (subOf(d) && !narrow ? 34 : 18), rr = this.rad(d.id, r) + 8;
        const cands = [
          { x: 0, y: below, anchor: 'middle' },
          { x: 0, y: -r * 1.5 - oh, anchor: 'middle' },
          { x: rr, y: -oh / 2, anchor: 'start' },
          { x: -rr, y: -oh / 2, anchor: 'end' },
        ].map((c) => {
          const x1 = p.x + c.x - (c.anchor === 'middle' ? ow / 2 : c.anchor === 'end' ? ow : 0);
          // keep inside the drawing
          const dx = Math.max(2 - x1, Math.min(0, W - 2 - (x1 + ow)));
          const b = { x1: x1 + dx, y1: p.y + c.y, x2: x1 + dx + ow, y2: p.y + c.y + oh };
          return { ...c, dx, b, hit: cost(b) };
        });
        const best = cands.reduce((a, b) => (b.hit < a.hit ? b : a));
        ownAt[d.id] = { x: best.x + best.dx, y: best.y, anchor: best.anchor, lines: own };
        taken.push(best.b);
      }
    }
    // addresses configured now; ones that are new since the last redraw pop in
    const now = performance.now();
    const cur = new Set();
    for (const id of net.order) {
      if (net.devs[id].isHost) continue;
      for (const e of net.st.l3[id] || []) cur.add(id + '|' + e.ifn + '|' + e.ip + '/' + e.len);
      for (const e of net.st.v6[id] || []) if (!e.ll) cur.add(id + '|' + e.ifn + '|' + v6str(e.g, false) + '/' + e.len);
    }
    for (const k of cur) if (!(k in this.popAt)) this.popAt[k] = this.primed ? now : -1e9;
    for (const k of Object.keys(this.popAt)) if (!cur.has(k)) delete this.popAt[k];
    this.primed = true;
    const POP_MS = 600;
    const pop = (key) => {
      const age = key ? now - (this.popAt[key] ?? -1e9) : 1e9;
      return age < POP_MS ? { cls: ' pop', st: ` style="animation-delay:-${Math.round(age)}ms"` } : { cls: '', st: '' };
    };
    // group parallel cables between the same two devices
    const groups = {};
    for (const L of net.links) { const k = [L.a.dev, L.b.dev].sort().join('|'); (groups[k] = groups[k] || []).push(L); }
    let links = '', ports = '', labels = '', segs = '';
    const todo = [];
    const poSeen = new Set();
    const segTodo = [];
    for (const k of Object.keys(groups)) {
      const g = groups[k];
      {
        // the subnets on these cables: one pill for the group when every cable carries the same ones
        // (an EtherChannel), else one pill per cable, outside the bundle on that cable's side
        const planOf = (L) => this.plan[[L.a.dev + '|' + L.a.ifn, L.b.dev + '|' + L.b.ifn].sort().join('~')] || [];
        const linesOf = (sl) => (sl.length === 1 ? [sl[0][0]] : sl.map((x) => (x[1] ? 'VLAN ' + x[1] + '  ' : '') + x[0]));
        const A0 = pos[g[0].a.dev], B0 = pos[g[0].b.dev];
        const touchSel = g[0].a.dev === this.sel || g[0].b.dev === this.sel;
        const plans = g.map(planOf);
        const same = plans.every((pl) => JSON.stringify(pl) === JSON.stringify(plans[0]));
        // phones: only the selected device's cables; busy labs: trunks (several subnets) only on the selected device's cables
        const show = (sl) => sl.length && A0 && B0 && (narrow || (busy && sl.length > 1) ? touchSel : true);
        if (same) {
          const sl = plans[0];
          if (show(sl)) segTodo.push({ A: A0, B: B0, lines: linesOf(sl), vlans: sl.map((x) => x[1] ?? null), sel: touchSel, pref: [0, 1, -1, 2, -2] });
        } else {
          g.forEach((L, i) => {
            const sl = plans[i];
            if (!show(sl)) return;
            const A = pos[L.a.dev], B = pos[L.b.dev];
            const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
            // the drawing offsets cable i along the normal of a→b; the pill's sides are measured from g[0]'s direction
            const flip = L.a.dev === g[0].a.dev ? 1 : -1;
            const off = (i - (g.length - 1) / 2) * (r * 0.62);
            const nx = (-dy / len) * off, ny = (dx / len) * off;
            const out = Math.sign(off) * flip || 1;
            segTodo.push({ A: { x: A.x + nx, y: A.y + ny }, B: { x: B.x + nx, y: B.y + ny }, lines: linesOf(sl), vlans: sl.map((x) => x[1] ?? null), sel: touchSel, pref: [out, 2 * out, 0, -out] });
          });
        }
      }
      g.forEach((L, i) => {
        const A = pos[L.a.dev], B = pos[L.b.dev];
        if (!A || !B) return;
        const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
        const off = (i - (g.length - 1) / 2) * (r * 0.62);
        const sa = portState(net, L.a.dev, L.a.ifn), sb = portState(net, L.b.dev, L.b.ifn);
        const up = sa.cls !== 'down' && sa.cls !== 'err' && sb.cls !== 'down' && sb.cls !== 'err';
        const ra = this.rad(L.a.dev, r), rb = this.rad(L.b.dev, r);
        const x1 = A.x + ux * ra + nx * off, y1 = A.y + uy * ra + ny * off, x2 = B.x - ux * rb + nx * off, y2 = B.y - uy * rb + ny * off;
        links += `<line class="cable${up ? '' : ' cable-down'}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
        for (const [end, st, sx, sy, sgn] of [[L.a, sa, x1, y1, 1], [L.b, sb, x2, y2, -1]]) {
          const dist = Math.min(r * 0.55, len / 6);
          const cx = sx + ux * sgn * dist, cy = sy + uy * sgn * dist;
          const nm = this.portName(end);
          ports += `<g class="pled" transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})"><title>${esc(end.dev + ' ' + nm + ': ' + st.text + (st.po ? ' (' + shortIf(st.po) + ')' : ''))}</title>${ledShape(st.cls, narrow ? 4.5 : 5.5)}</g>`;
          // small labs name every port; busy ones (and phones) only the selected device's ports. A port with an
          // address always shows it (on phones only for the selected device), under the port name
          if (this.net.devs[end.dev].isHost) continue;
          const isSel = end.dev === this.sel;
          let addrs = !narrow || isSel ? this.addrLines(end.dev, end.ifn) : [];
          const lpn = st.po && this.net.st.memberLp[end.dev] && this.net.st.memberLp[end.dev][end.ifn];
          if (addrs.length && lpn && lpn !== end.ifn) { const k = end.dev + '|' + lpn; if (poSeen.has(k)) addrs = []; else poSeen.add(k); }
          if (((!narrow && !busy) || isSel) || addrs.length) {
            const text = nm + (st.po ? ' ' + shortIf(st.po).replace('Port-channel', 'Po') : '');
            const side = (off === 0 ? (ny < 0 || (Math.abs(ny) < 0.01 && nx < 0) ? 1 : -1) : Math.sign(off));
            // in a busy lab, ports of devices other than the selected one keep to their main address (IPv4 first), with the
            // port name and the rest in a tooltip
            const brief = busy && !isSel;
            const shown = brief ? addrs.slice().sort((a, b) => (a.a.includes(':') ? 1 : 0) - (b.a.includes(':') ? 1 : 0)).slice(0, 1) : addrs;
            const lineOf = (a) => ({ t: a.t, cls: 'port pip' + (a.up ? '' : ' pip-down'), key: end.dev + '|' + a.ifn + '|' + a.a, tip: brief ? `${end.dev} ${text}: ${addrs.map((x) => x.t).join(', ')}` : a.up ? null : 'interface down' });
            const lines = brief ? shown.map(lineOf) : [{ t: text, cls: 'port' }, ...shown.map(lineOf)];
            todo.push({ lines, sx, sy, ux: ux * sgn, uy: uy * sgn, nx, ny, side, len, sel: isSel });
          }
        }
      });
    }
    // the subnets on each cable, on the cable itself: slide along it, then step off it, until nothing overlaps.
    // A trunk with several subnets that does not fit shrinks to one line ("VLANs 10, 20, 99") with the subnets in a tooltip.
    segTodo.sort((a, b) => b.sel - a.sel);
    const placeSeg = (G, lines) => {
      const n = lines.length, w = Math.max(...lines.map((t) => t.length)) * 7.25 + 12, hh = 14 * n + 4;
      const dx = G.B.x - G.A.x, dy = G.B.y - G.A.y, len = Math.hypot(dx, dy) || 1;
      // the A→B direction is arbitrary: measure sides against a fixed normal so "1" is the same side for every pill
      const nx = -dy / len, ny = dx / len;
      // a step off the cable: far enough that the box clears the line, whichever way the cable runs
      const step = Math.abs(nx) * (w / 2 + 6) + Math.abs(ny) * (hh / 2 + 6);
      let best = null;
      for (const o of G.pref) {
        for (const f of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74]) {
          const cx = G.A.x + dx * f + nx * o * step, cy = G.A.y + dy * f + ny * o * step;
          const b = { x1: cx - w / 2, y1: cy - hh / 2, x2: cx + w / 2, y2: cy + hh / 2 };
          const hitc = cost(b);
          const c = hitc * 3 + Math.abs(o - G.pref[0]) * 40 + Math.abs(f - 0.5) * 20;
          if (!best || c < best.c) best = { b, c, w, hh, lines, hit: hitc, clear: hitc === 0, o, at: { x: G.A.x + dx * f, y: G.A.y + dy * f } };
        }
        if (best && best.clear) break;
      }
      return best;
    };
    for (const G of segTodo) {
      const multi = G.lines.length > 1;
      let P = multi && busy ? null : placeSeg(G, G.lines);
      if (multi && (!P || !P.clear || P.o !== G.pref[0])) {
        const vl = G.vlans.filter((v) => v != null);
        const short = vl.length === G.lines.length ? [`VLAN${vl.length > 1 ? 's' : ''} ${vl.join(', ')}`] : [G.lines[0] + `  +${G.lines.length - 1}`];
        const Q = placeSeg(G, short);
        if (!P || Q.c <= P.c) P = { ...Q, tip: G.lines.join('\n') };
      }
      // no room near the cable (short cables on a phone): leave the pill out rather than cover names
      if (P.hit > 0.04 * P.w * P.hh) continue;
      const b = P.b;
      taken.push(b);
      // beside the cable rather than on it: a short leader line to where it belongs
      let lead = '';
      if (P.o !== 0) {
        const cx = Math.max(b.x1, Math.min(b.x2, P.at.x)), cy = Math.max(b.y1, Math.min(b.y2, P.at.y));
        lead = `<line class="tseg-lead" x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${P.at.x.toFixed(1)}" y2="${P.at.y.toFixed(1)}"/>`;
      }
      segs += `<g class="tseg${P.tip ? ' tseg-short' : ''}">${P.tip ? `<title>${esc(P.tip)}</title>` : ''}${lead}<rect x="${b.x1.toFixed(1)}" y="${b.y1.toFixed(1)}" width="${P.w.toFixed(1)}" height="${P.hh}" rx="5"/>` +
        P.lines.map((t, i) => `<text x="${((b.x1 + b.x2) / 2).toFixed(1)}" y="${(b.y1 + 13 + 14 * i).toFixed(1)}" text-anchor="middle">${esc(t)}</text>`).join('') + '</g>';
    }
    // place labels beside their cable: slide outwards, switch sides, step away from the cable or let the block
    // grow up or down, until nothing overlaps (or the least does)
    todo.sort((a, b) => b.sel - a.sel);
    for (const L of todo) {
      const n = L.lines.length;
      const w = Math.max(...L.lines.map((x) => x.t.length)) * 7.9 + 2;
      let best = null;
      search:
      for (let m = 0; m < 4; m++) {
        for (let k = 0; k < 7; k++) {
          const ld = Math.min(r * 1.9 + k * 13, L.len * 0.45);
          for (const sd of [L.side, -L.side]) {
            const qx = L.nx * sd, qy = L.ny * sd;
            const lx = L.sx + L.ux * ld + qx * (9 + m * 16), ly = L.sy + L.uy * ld + qy * (9 + m * 16);
            const anchor = qx > 0.35 ? 'start' : qx < -0.35 ? 'end' : 'middle';
            const v = qy > 0.35 ? 'below' : qy < -0.35 ? 'above' : 'mid';
            const x1 = anchor === 'start' ? lx : anchor === 'end' ? lx - w : lx - w / 2;
            const ys = v === 'below' ? [ly + 1] : v === 'above' ? [ly - 1 - 14 * n] : [ly - 7 * n, ly - 7, ly - 14 * n + 7];
            for (const y1 of ys) {
              const b = { x1, x2: x1 + w, y1, y2: y1 + 14 * n };
              const hitc = cost(b);
              const c = hitc * 3 + k * 4 + m * 30;
              if (!best || c < best.c) best = { lx, anchor, b, c };
              if (hitc === 0 && best.c === c) break search;
            }
          }
        }
      }
      taken.push(best.b);
      L.lines.forEach((x, i) => {
        const pp = pop(x.key);
        labels += `<text class="${x.cls}${pp.cls}"${pp.st} x="${best.lx.toFixed(1)}" y="${(best.b.y1 + 11 + 14 * i).toFixed(1)}" text-anchor="${best.anchor}">${x.tip ? `<title>${esc(x.tip)}</title>` : ''}${esc(x.t)}</text>`;
      });
    }
    let devs = '';
    for (const d of lab.devices) {
      const dev = net.devs[d.id], p = pos[d.id];
      if (!dev || !p) continue;
      const sub = subOf(d);
      const kind = dev.kind;
      const name = dev.isHost ? d.id : d.id;
      devs += `<g class="dv dv-${kind}${this.sel === d.id ? ' sel' : ''}" data-dev="${esc(d.id)}" transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})" tabindex="0" role="button" aria-label="${esc('Open ' + d.id + (dev.isHost ? ' desktop' : ' console'))}">` +
        `<circle class="hit" r="${r * 1.6}"/>${this.sel === d.id ? `<circle class="ring" r="${r * 1.42}"/>` : ''}${glyph(kind, r)}` +
        `<text class="dname" y="${r * 1.45 + 14}" text-anchor="middle">${esc(name)}</text>` +
        (sub && !narrow ? `<text class="dsub" y="${r * 1.45 + 30}" text-anchor="middle">${esc(sub)}</text>` : '') +
        (ownAt[d.id] ? ownAt[d.id].lines.map((x, i) => { const pp = pop(d.id + '|' + x.ifn + '|' + x.a); const o = ownAt[d.id]; return `<text class="dsub pip${x.up ? '' : ' pip-down'}${pp.cls}"${pp.st} x="${o.x.toFixed(1)}" y="${(o.y + 12 + 15 * i).toFixed(1)}" text-anchor="${o.anchor}">${esc(x.t)}</text>`; }).join('') : '') + '</g>';
    }
    // a resized box keeps the same part of the drawing in view
    if (this.BW && this.view.cx != null && (this.BW !== BW || this.BH !== BH)) { this.view.cx *= BW / this.BW; this.view.cy *= BH / this.BH; }
    this.W = W;
    this.H = H;
    this.BW = BW;
    this.BH = BH;
    this.pos = pos;
    this.applyView();
    this.svg.setAttribute('width', BW);
    this.svg.setAttribute('height', BH);
    this.svg.innerHTML = `<g class="cables">${links}</g><g class="segs">${segs}</g><g class="leds">${ports}</g><g class="plabels">${labels}</g>${devs}`;
  }
  // the drawn radius of a device
  rad(id, r) { const k = this.net.devs[id].kind; return k === 'switch' || k === 'mls' ? r * 1.15 : k === 'server' ? r * 1.0 : r * 1.0; }
  // the short port name printed at a cable end
  portName(end) { const d = this.net.devs[end.dev]; if (d.isHost) return 'Fa0'; return shortIf(end.ifn); }
}
