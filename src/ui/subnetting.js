// Subnetting trainer: endless generated problems with worked answers and per-skill stats.
import { h, md, PLAIN, showTop } from './dom.js';
import { store, today } from './store.js';
import { KINDS, makeProblem, checkField } from '../study/subnet.js';
import { maskLen } from '../core/util.js';
const ORDER = ['network', 'mask', 'hosts', 'subnets', 'nth', 'same', 'summary', 'wildcard', 'vlsm', 'ipv6'];
let kindSel = 'mixed';
export function renderSubnetting(root) {
  const chipRow = h('nav', { class: 'chips', 'aria-label': 'Problem type' });
  const stage = h('div', { class: 'sn-stage' });
  const statsEl = h('div', { class: 'sn-stats' });
  const drawChips = () => chipRow.replaceChildren(
    h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(kindSel === 'mixed'), onclick: () => { kindSel = 'mixed'; drawChips(); next(); } }, 'Mixed'),
    ...ORDER.map((k) => h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(kindSel === k), onclick: () => { kindSel = k; drawChips(); next(); } }, KINDS[k].title)));
  drawChips();
  const P = () => store.data.progress;
  const drawStats = () => {
    const S = P().subnet;
    let n = 0, ok = 0;
    for (const k of ORDER) { n += (S[k] || {}).n || 0; ok += (S[k] || {}).ok || 0; }
    statsEl.replaceChildren(h('h2', {}, 'Your accuracy'), h('p', { class: 'muted' }, n ? `${ok} of ${n} problems right (${Math.round((100 * ok) / n)}%)` : 'No problems answered yet.'),
      h('table', { class: 'grid stack' }, h('thead', {}, h('tr', {}, h('th', {}, 'Skill'), h('th', {}, 'Answered'), h('th', {}, 'Right'), h('th', {}, 'Best streak'))),
        h('tbody', {}, ORDER.map((k) => { const s = S[k] || {}; return h('tr', {}, h('td', {}, KINDS[k].title), h('td', { class: 'num' }, String(s.n || 0)), h('td', { class: 'num' }, s.n ? `${Math.round((100 * (s.ok || 0)) / s.n)}%` : '—'), h('td', { class: 'num' }, String(s.best || 0))); }))));
  };
  const record = (kind, good) => {
    const p = P();
    const s = p.subnet[kind] || { n: 0, ok: 0, best: 0, streak: 0 };
    s.n++;
    if (good) { s.ok++; s.streak = (s.streak || 0) + 1; s.best = Math.max(s.best || 0, s.streak); } else s.streak = 0;
    p.subnet[kind] = s;
    const d = today();
    if (!p.days.includes(d)) p.days = [...p.days, d].slice(-400);
    store.set('progress', p);
    drawStats();
  };
  let timer = null;
  function next() {
    clearInterval(timer);
    const kind = kindSel === 'mixed' ? ORDER[Math.floor(Math.random() * ORDER.length)] : kindSel;
    const pr = makeProblem(kind, Math.floor(Math.random() * 1e9));
    const t0 = Date.now();
    const clock = h('span', { class: 'clock' }, '0 s');
    timer = setInterval(() => { if (!clock.isConnected) { clearInterval(timer); return; } clock.textContent = `${Math.floor((Date.now() - t0) / 1000)} s`; }, 500);
    // a phone shows its number pad for answers made of digits and dots; a prefix such as /26 can be typed as 26
    const numeric = (f) => [f.answer, ...(f.alt || [])].some((a) => /^[\d.]+$/.test(a));
    const inputs = pr.fields.map((f) => h('input', { type: 'text', 'data-k': f.key, inputmode: numeric(f) ? 'decimal' : 'text', ...PLAIN }));
    const fbs = pr.fields.map(() => h('span', { class: 'fb' }));
    const rows = pr.fields.map((f, i) => h('label', { class: 'fld' }, h('span', {}, f.label), inputs[i], fbs[i]));
    const explain = h('ol', { class: 'explain', hidden: true }, pr.explain.map((x) => h('li', { html: md(x) })));
    let checked = false;
    const verdict = h('p', { class: 'verdict' });
    const checkBtn = h('button', { type: 'submit', class: 'btn' }, 'Check');
    const showBtn = h('button', { type: 'button', class: 'btn ghost', onclick: () => grade(true) }, 'Show answer');
    const nextBtn = h('button', { type: 'button', class: 'btn', hidden: true, onclick: () => next() }, 'Next problem');
    const form = h('form', { class: 'sn-form', novalidate: true }, rows, h('div', { class: 'row' }, checkBtn, showBtn, nextBtn, verdict));
    form.addEventListener('submit', (e) => { e.preventDefault(); if (checked) next(); else grade(false); });
    inputs.forEach((inp, i) => inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !checked && i < inputs.length - 1 && !inputs[i + 1].value) { e.preventDefault(); inputs[i + 1].focus(); } }));
    function grade(gaveUp) {
      if (checked) return;
      checked = true;
      clearInterval(timer);
      let all = true;
      pr.fields.forEach((f, i) => {
        // some number pads have a comma where the dot is
        const ok = !gaveUp && checkField(f, numeric(f) ? inputs[i].value.replace(/,/g, '.') : inputs[i].value);
        if (!ok) all = false;
        inputs[i].readOnly = true;
        inputs[i].parentElement.classList.toggle('ok', ok);
        inputs[i].parentElement.classList.toggle('bad', !ok);
        fbs[i].textContent = ok ? 'Right' : f.answer;
      });
      const secs = Math.round((Date.now() - t0) / 1000);
      verdict.textContent = gaveUp ? 'Worked answer below.' : all ? `All right in ${secs} s.` : 'Some answers are off. Compare with the working below.';
      verdict.className = 'verdict ' + (all && !gaveUp ? 'ok' : 'bad');
      explain.hidden = false;
      const ruler = bitRuler(pr);
      if (ruler) explain.before(ruler);
      checkBtn.hidden = true;
      showBtn.hidden = true;
      nextBtn.hidden = false;
      nextBtn.focus({ preventScroll: true });
      record(pr.kind || kind, all && !gaveUp);
    }
    stage.replaceChildren(h('div', { class: 'sn-card' },
      h('div', { class: 'sn-top' }, h('span', { class: 'sn-kind' }, KINDS[kind].title), clock),
      // a long IPv6 address may wrap after any of its colons
      h('p', { class: 'sn-prompt' }, pr.prompt.split(':').flatMap((part, i) => (i ? [':', h('wbr'), part] : [part]))), form, explain));
    showTop(stage);
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.sn-stage, .chips')) inputs[0].focus({ preventScroll: true });
  }
  root.replaceChildren(h('section', { class: 'band' },
    h('h1', {}, 'Subnetting'),
    h('p', { class: 'lede' }, 'Generated problems, worked answers and a running score for each skill. Aim for under 30 seconds on the network, mask and host questions before exam day.'),
    chipRow, h('div', { class: 'sn-grid' }, stage, h('aside', { class: 'sn-side' }, statsEl, cheatSheet()))));
  drawStats();
  next();
}
// The worked answer drawn as 32 bits: network bits, borrowed subnet bits and host bits.
const IPRE = /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/g;
function rulerRows(pr) {
  const f = Object.fromEntries(pr.fields.map((x) => [x.key, x.answer]));
  const ips = pr.prompt.match(IPRE) || [];
  const lens = [...pr.prompt.matchAll(/\/(\d{1,2})\b/g)].map((m) => +m[1]);
  const plen = (v) => (v ? +String(v).replace('/', '') : null);
  const withLen = (v) => { const [ip, l] = String(v).split('/'); return { ip, l: +l }; };
  const maskIp = (n) => [0, 1, 2, 3].map((o) => { const b = Math.max(0, Math.min(8, n - o * 8)); return 256 - 2 ** (8 - b); }).join('.');
  switch (pr.kind) {
    case 'network': return { cuts: [lens[0]], rows: [['Host', ips[0]], ['Network', f.net], ['Broadcast', f.bc]] };
    case 'mask': { const n = f.mask ? maskLen(f.mask) : plen(f.prefix); return n == null ? null : { cuts: [n], rows: [['Mask', maskIp(n)]] }; }
    case 'hosts': { const n = plen(f.prefix); return { cuts: [n], rows: [['Mask', maskIp(n)]] }; }
    case 'subnets': { const n = plen(f.prefix); return { cuts: [lens[0], n], rows: [['New mask', maskIp(n)]] }; }
    case 'nth': return { cuts: [lens[0], lens[1]], rows: [['Subnet', f.net], ['Broadcast', f.bc]] };
    case 'same': return { cuts: [lens[0]], rows: [['First', ips[0]], ['Second', ips[1]]] };
    case 'summary': { const s = withLen(f.sum); return { cuts: [s.l], rows: ips.slice(0, 4).map((ip, i) => [i === 3 && ips.length > 4 ? `+${ips.length - 3} more` : `Net ${i + 1}`, ip]) }; }
    case 'wildcard': { const n = 32 - maskLen(f.wc.split('.').map((o) => 255 - +o).join('.')); return { cuts: [32 - n], rows: [['From', ips[0]], ['To', ips[1]]] }; }
    case 'vlsm': return { cuts: null, rows: pr.fields.map((x) => { const s = withLen(x.answer); return [x.label.replace(/\s*\(.*$/, ''), s.ip, s.l]; }) };
    default: return null;
  }
}
function bitRuler(pr) {
  let spec;
  try { spec = rulerRows(pr); } catch (e) { spec = null; }
  if (!spec || !spec.rows.length) return null;
  const bits = (ip) => ip.split('.').map((o) => (+o).toString(2).padStart(8, '0')).join('');
  const rows = spec.rows.map(([label, ip, own]) => {
    const [a, b] = own != null ? [own] : spec.cuts;
    const bs = [...bits(ip)];
    // four octets, each with its decimal value underneath
    const octs = [0, 1, 2, 3].map((o) => h('span', { class: 'oct' },
      h('span', { class: 'oct-b' }, bs.slice(o * 8, o * 8 + 8).map((v, k) => { const i = o * 8 + k; return h('span', { class: 'b ' + (i < a ? 'bn' : b != null && i < b ? 'bs' : 'bh') + (i === a || (b != null && i === b) ? ' cut' : '') }, v); })),
      h('span', { class: 'oct-d' }, ip.split('.')[o])));
    return h('div', { class: 'bits-row' }, h('span', { class: 'bits-l' }, label, own != null ? h('span', { class: 'bits-len' }, `/${own}`) : null), h('span', { class: 'bits-c' }, octs));
  });
  const [a, b] = spec.cuts || [];
  const key = (cls, text) => h('span', { class: 'bk' }, h('span', { class: 'b ' + cls }, '1'), text);
  return h('figure', { class: 'bits' },
    h('figcaption', {}, key('bn', a != null ? `Network bits (/${a})` : 'Network bits'), b != null ? key('bs', `Borrowed subnet bits (to /${b})`) : null, key('bh', 'Host bits')),
    h('div', { class: 'scroll' }, h('div', { class: 'bits-grid' }, rows)));
}
function cheatSheet() {
  const rows = [];
  for (let p = 16; p <= 32; p++) {
    const bits = 32 - p;
    const mask = [0, 1, 2, 3].map((o) => { const b = Math.max(0, Math.min(8, p - o * 8)); return 256 - 2 ** (8 - b); }).join('.');
    const oct = Math.min(3, Math.floor((p - 1) / 8));
    const block = 2 ** ((oct + 1) * 8 - p);
    rows.push([`/${p}`, mask, `${block} (octet ${oct + 1})`, p >= 31 ? (p === 31 ? '2 (point-to-point)' : '1 (host route)') : (2 ** bits - 2).toLocaleString('en-US')]);
  }
  return h('details', { class: 'cheat' }, h('summary', {}, 'Prefix cheat sheet /16 to /32'),
    h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', {}, 'Prefix'), h('th', {}, 'Mask'), h('th', {}, 'Block size'), h('th', {}, 'Usable hosts'))),
      h('tbody', {}, rows.map((r) => h('tr', {}, r.map((v, i) => h('td', { class: i ? 'mono' : 'rowh' }, v)))))));
}
