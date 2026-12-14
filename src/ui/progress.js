// Progress: readiness by exam domain, totals, study days and data controls.
import { h, DOMAINS, WEIGHTS, PHONE } from './dom.js';
import { store, today } from './store.js';
import { labStatus } from './labslist.js';
import { CARDS, domainMastery, dueCards, stOf, mastered } from './srs.js';
import { BANK } from './exam.js';
function domainReadiness(labs) {
  const E = store.data.exams.q || {};
  return [1, 2, 3, 4, 5, 6].map((d) => {
    const L = labs.filter((l) => l.domain === d);
    const ld = L.filter((l) => labStatus(l).st === 'done').length;
    const dm = domainMastery(d);
    const qs = BANK.filter((q) => q.d === d && E[q.id]);
    const right = qs.filter((q) => E[q.id].last).length;
    const parts = [];
    if (L.length) parts.push([0.4, ld / L.length]);
    if (dm.total) parts.push([0.3, dm.mastered / dm.total]);
    parts.push([0.3, qs.length ? (right / qs.length) * Math.min(1, qs.length / 10) : 0]);
    const w = parts.reduce((a, p) => a + p[0], 0);
    const score = Math.round((100 * parts.reduce((a, p) => a + p[0] * p[1], 0)) / w);
    return { d, labs: [ld, L.length], cards: [dm.mastered, dm.total], exam: [right, qs.length], score };
  });
}
export function renderProgress(root, labs) {
  const P = store.data.progress, E = store.data.exams;
  const R = domainReadiness(labs);
  const overall = Math.round(R.reduce((a, r) => a + r.score * WEIGHTS[r.d], 0) / 100);
  const labsDone = labs.filter((l) => labStatus(l).st === 'done').length;
  const cardsM = CARDS.filter((c) => mastered(stOf(c.id))).length;
  let sn = 0, sok = 0;
  for (const s of Object.values(P.subnet || {})) { sn += s.n || 0; sok += s.ok || 0; }
  const last = (E.list || []).slice(-1)[0];
  const best = (E.list || []).filter((e) => e.mode === 'sim').reduce((m, e) => Math.max(m, Math.round((100 * e.ok) / e.n)), 0);
  const days = new Set(P.days || []);
  let streak = 0;
  for (let d = new Date(); days.has(today(d)); d.setDate(d.getDate() - 1)) streak++;
  const where = 'Saved in this browser, on this computer, and sent nowhere. Export a backup file to keep it safe or to carry it to another browser.';
  const pctTxt = (a, b) => (b ? `${a} of ${b}` : '—');
  const pc = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '—');
  const fig = (big, label) => h('div', { class: 'fig-n' }, h('b', {}, big), h('span', {}, label));
  const figs = h('div', { class: 'figs six' },
    fig(`${labsDone}`, `of ${labs.length} labs complete`),
    fig(`${cardsM}`, `of ${CARDS.length} cards mastered`),
    fig(sn ? pc(sok, sn) : '—', sn ? `right in ${sn} subnetting problem${sn === 1 ? '' : 's'}` : 'subnetting: no problems yet'),
    fig(last ? `${Math.round((100 * last.ok) / last.n)}%` : '—', last ? (best ? `latest exam score; best simulation ${best}%` : 'latest exam score') : 'no practice exam yet'),
    fig(String(streak), streak === 1 ? 'day in a row' : 'days in a row'),
    fig(String(dueCards().length), 'cards due now'));
  const active = labsDone || cardsM || sn || (E.list || []).length || Object.keys(P.labs || {}).length;
  const sorted = R.slice().sort((x, y) => x.score - y.score || WEIGHTS[y.d] - WEIGHTS[x.d]);
  const weakest = sorted[0], strongest = sorted[sorted.length - 1];
  // the picture: readiness per domain, the weakest one in the accent
  const title = !active ? `Nothing measured yet: start ${PHONE ? 'a drill or a quiz' : 'a lab or a drill'}` : weakest.score === strongest.score ? `Even across the domains at ${weakest.score}%` : `Weakest: ${DOMAINS[weakest.d]} at ${weakest.score}%`;
  const chart = h('figure', { class: 'ready-chart' },
    h('figcaption', {}, h('h2', {}, title), h('p', {}, `${overall}% ready overall, weighted by the exam blueprint. Labs count 40%, drill cards 30% and practice questions 30% in each domain. ${PHONE ? 'The labs are done on a computer. ' : ''}`, h('a', { href: '#topics' }, 'The exam topic map'), ' breaks this down into all 53 topics.')),
    h('div', { class: 'rbars', role: 'list' }, R.map((r) => h('div', { class: 'rbar' + (active && r.d === weakest.d && weakest.score !== strongest.score ? ' hot' : ''), role: 'listitem', title: `${DOMAINS[r.d]}: labs ${pctTxt(...r.labs)}, cards ${pctTxt(...r.cards)}, questions ${pctTxt(...r.exam)}` },
      h('span', { class: 'rl' }, DOMAINS[r.d]), h('span', { class: 'rw' }, `${WEIGHTS[r.d]}%`),
      h('span', { class: 'rt' }, h('i', { style: { width: Math.max(r.score, 0.6) + '%' } })),
      h('span', { class: 'rv' }, `${r.score}%`)))),
    h('div', { class: 'rhead', 'aria-hidden': 'true' }, h('span', {}, 'Domain'), h('span', {}, 'Weight'), h('span', {}, ''), h('span', {}, 'Ready')),
    active && weakest.score !== strongest.score ? h('p', { class: 'next' }, 'Next: ', PHONE ? `${DOMAINS[weakest.d]}: ` : [h('a', { href: '#labs-d' + weakest.d }, `${DOMAINS[weakest.d]} labs`), ', '], h('a', { href: '#drills' }, 'its drills'), ' and ', h('a', { href: '#exam' }, 'a domain quiz'), '.') : null);
  const table = h('table', { class: 'grid stack ready' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Domain'), h('th', {}, 'Weight'), h('th', {}, 'Labs done'), h('th', {}, 'Cards mastered'), h('th', {}, 'Questions right'), h('th', {}, 'Ready'))),
    h('tbody', {}, R.map((r) => h('tr', {}, h('td', { class: 'rowh' }, `${r.d}. ${DOMAINS[r.d]}`), h('td', { class: 'num' }, WEIGHTS[r.d] + '%'),
      h('td', { class: 'num' }, pctTxt(...r.labs)), h('td', { class: 'num' }, pctTxt(...r.cards)), h('td', { class: 'num' }, pctTxt(...r.exam)), h('td', { class: 'num' }, `${r.score}%`)))));
  // last 16 weeks of study days
  const cells = [];
  // 16 week columns, Sunday at the top, this week last
  const start = new Date();
  start.setHours(12, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay() - 7 * 15);
  for (let i = 0; i < 7 * 16; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = today(d);
    cells.push(h('span', { class: 'day' + (days.has(k) ? ' on' : '') + (k > today() ? ' future' : ''), title: k + (days.has(k) ? ': studied' : '') }));
  }
  const confirmEl = h('div', { class: 'confirm', hidden: true });
  const erase = h('button', { type: 'button', class: 'btn danger ghost', onclick: () => {
    confirmEl.replaceChildren(h('p', {}, 'Erase every lab, drill, subnetting and exam record for this page? This cannot be undone.'),
      h('button', { type: 'button', class: 'btn danger', onclick: () => { store.resetAll(); renderProgress(root, labs); } }, 'Erase everything'),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => { confirmEl.hidden = true; } }, 'Cancel'));
    confirmEl.hidden = false;
  } }, 'Erase all progress');
  const tog = (k, label) => h('label', { class: 'tog' }, h('input', { type: 'checkbox', checked: P.settings[k] !== false && (k !== 'typed' || P.settings[k]) ? true : null, onchange: (e) => { P.settings[k] = e.target.checked; store.set('progress', P); } }), h('span', {}, label));
  root.replaceChildren(
    h('section', { class: 'field' }, h('div', { class: 'band hero prog-hero' },
      h('div', { class: 'hero-text' }, h('h1', {}, 'Progress'), h('div', { class: 'big-n' }, h('b', {}, `${overall}%`), h('span', {}, 'ready for the exam'))),
      chart, figs)),
    h('section', { class: 'band' },
      h('h2', {}, 'The numbers by domain'), h('p', { class: 'muted' }, 'Practice questions earn full credit after at least ten in a domain.'), h('div', { class: 'scroll' }, table),
      h('h2', {}, days.size ? `${days.size} study ${days.size === 1 ? 'day' : 'days'}, ${streak} in a row` : 'Study days'), h('div', { class: 'days', 'aria-label': 'Study days over the last 16 weeks' }, cells),
      h('h2', {}, 'Settings'), h('div', { class: 'col' }, PHONE ? null : tog('paging', 'Page long command output with --More--'), tog('typed', 'Type answers in flashcards')),
      h('h2', {}, 'Your data'), h('p', {}, where), backup(root, labs), erase, confirmEl));
}
// export and import: a backup file of everything this browser holds
function backup(root, labs) {
  const msg = h('span', { class: 'muted', 'aria-live': 'polite' });
  const exp = h('button', { type: 'button', class: 'btn ghost', onclick: () => {
    const blob = new Blob([JSON.stringify(store.exportAll(), null, 1)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `pontis-labs-progress-${today()}.json` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    msg.textContent = 'Backup saved to your downloads.';
  } }, 'Export progress');
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      if (f.size > 20e6) throw new Error('That file is too large to be a progress backup.');
      store.importAll(JSON.parse(await f.text()));
      renderProgress(root, labs);
    } catch (err) { msg.textContent = err.message || 'That file could not be read.'; }
  } });
  const imp = h('button', { type: 'button', class: 'btn ghost', onclick: () => file.click() }, 'Import progress');
  // a browser or a viewer that refuses downloads still lets the learner copy the backup out and paste it back
  const box = h('textarea', { class: 'backup-box', rows: 4, spellcheck: 'false', 'aria-label': 'Backup text', hidden: true });
  const paste = h('button', { type: 'button', class: 'btn ghost', hidden: true, onclick: () => {
    try { store.importAll(JSON.parse(box.value)); renderProgress(root, labs); } catch (err) { msg.textContent = err.message || 'That text could not be read.'; }
  } }, 'Use the pasted text');
  const text = h('button', { type: 'button', class: 'btn ghost', onclick: () => {
    box.value = JSON.stringify(store.exportAll());
    box.hidden = paste.hidden = false;
    box.focus();
    box.select();
    msg.textContent = 'Copy this text somewhere safe, or paste a backup over it and use the button below.';
  } }, 'Show it as text');
  return h('div', {}, h('div', { class: 'row' }, exp, imp, text, file, msg), box, h('div', { class: 'row' }, paste),
    h('p', { class: 'muted' }, 'Importing a file, or using pasted text, replaces the progress this browser holds.'));
}
