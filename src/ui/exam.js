// Practice exams: weighted question sets, practice with feedback, a timed simulation with three labs, results and review.
import { h, md, shuffle, DOMAINS, WEIGHTS, PHONE } from './dom.js';
import { store, today } from './store.js';
import { LabView } from './labview.js';
import { EXAM_LABS } from '../labs/index.js';
import { gradeSaved } from '../labs/checks.js';
import B1 from '../exam/bank1.js';
import B2 from '../exam/bank2.js';
import B3 from '../exam/bank3.js';
import B4 from '../exam/bank4.js';
import { OBJ, OBJECTIVES } from '../study/blueprint.js';
export const BANK = [...B1, ...B2, ...B3, ...B4];
const QBY = Object.fromEntries(BANK.map((q) => [q.id, q]));
const LBY = Object.fromEntries(EXAM_LABS.map((l) => [l.id, l]));
const LIVE = 'exam-live';
const SIM_LABS = 3;
// the running exam's clock and lab, stopped when the learner leaves the page
let running = null;
// stops the running exam's clock and closes its lab
export function leaveExam() { if (running) running.stop(); running = null; }
// ---------------------------------------------------------------- building a set
function weighted(n, pool) {
  const by = {};
  for (const q of pool) (by[q.d] = by[q.d] || []).push(q);
  const want = {};
  let sum = 0;
  for (const d of Object.keys(by)) { want[d] = Math.min(by[d].length, Math.round((n * WEIGHTS[d]) / 100)); sum += want[d]; }
  const ds = Object.keys(by).sort((a, b) => WEIGHTS[b] - WEIGHTS[a]);
  for (let guard = 0; sum < n && guard < 500; guard++) { const d = ds[guard % ds.length]; if (want[d] < by[d].length) { want[d]++; sum++; } }
  const out = [];
  for (const d of ds) out.push(...shuffle(by[d]).slice(0, want[d]));
  return shuffle(out).slice(0, n);
}
// a question as this set shows it: its options or items in a random order
function prep(q) {
  const x = { id: q.id };
  if (q.type === 'single' || q.type === 'multi') x.perm = shuffle(q.options.map((_, i) => i));
  if (q.type === 'order') { let p; do { p = shuffle(q.items.map((_, i) => i)); } while (q.items.length > 1 && p.every((v, i) => v === i)); x.perm = p; }
  if (q.type === 'match') x.perm = shuffle(q.right.map((_, i) => i));
  return x;
}
// whether an answer is right
function isRight(q, a) {
  if (a == null) return false;
  if (q.type === 'single') return a === q.answer;
  if (q.type === 'multi') return Array.isArray(a) && a.length === q.answer.length && q.answer.every((v) => a.includes(v));
  if (q.type === 'order') return Array.isArray(a) && a.every((v, i) => v === i) && a.length === q.items.length;
  if (q.type === 'match') return Array.isArray(a) && q.left.every((_, i) => a[i] === i);
  return false;
}
// the simulation's items: its questions, with SIM_LABS labs from the bank placed at random, one in each part
function withLabs(qs) {
  const labs = shuffle(EXAM_LABS).slice(0, SIM_LABS);
  const part = qs.length / labs.length;
  const items = qs.slice();
  // insert from the last part back, so the positions of the earlier parts stay the same
  for (let k = labs.length - 1; k >= 0; k--) items.splice(Math.floor(part * k + Math.random() * part), 0, { lab: labs[k].id });
  return items;
}
const answered = (q, a) => a != null && (q.type === 'single' || (Array.isArray(a) && (q.type !== 'match' ? a.length > 0 : a.every((v) => v != null))));
// ---------------------------------------------------------------- starting a set
function startSet(root, mode, qs, mins, extra) {
  const items = qs.map((q) => (q.lab ? q : prep(q)));
  const st = { v: 1, mode, t0: Date.now(), mins: mins || 0, qs: items, ans: {}, flag: {}, fb: {}, labState: {}, i: 0, done: false, ...(extra || {}) };
  store.saveDoc(LIVE, st, 1500);
  runExam(root, st);
}
const topicQs = (obj) => BANK.filter((q) => q.obj === obj);
// the unfinished set this browser holds, if any (a phone cannot run a simulation, so it leaves one alone)
function liveSet() {
  const st = store.data[LIVE] || store.localDoc(LIVE);
  return st && st.v === 1 && !st.done && !(PHONE && st.mode === 'sim') ? st : null;
}
// #quiz-<objective>: a short quiz on one exam topic (resumes an unfinished set instead, if there is one)
export function startTopicQuiz(root, obj) {
  if (liveSet() || !Object.hasOwn(OBJ, obj) || !topicQs(obj).length) { renderExam(root); return; }
  startSet(root, 'topic', shuffle(topicQs(obj)).slice(0, 15), 0, { obj });
}
// ---------------------------------------------------------------- home
export function renderExam(root) {
  const live = liveSet();
  if (live) { runExam(root, live); return; }
  const E = store.data.exams;
  const missed = Object.entries(E.q || {}).filter(([id, s]) => QBY[id] && s.last === false).map(([id]) => id);
  const card = (title, text, btn, fn, extra) => h('div', { class: 'mode' }, h('h3', {}, title), h('p', {}, text), extra || null, h('button', { type: 'button', class: 'btn', onclick: fn }, btn));
  let dom = 3;
  const domSel = h('select', { 'aria-label': 'Domain', onchange: (e) => { dom = +e.target.value; } }, [1, 2, 3, 4, 5, 6].map((d) => h('option', { value: d, selected: d === dom ? true : null }, `${d}. ${DOMAINS[d]} (${BANK.filter((q) => q.d === d).length})`)));
  const start = (mode, qs, mins, extra) => startSet(root, mode, qs, mins, extra);
  const withQs = OBJECTIVES.filter((o) => topicQs(o.id).length);
  let topic = withQs[0].id;
  const topicSel = h('select', { 'aria-label': 'Exam topic', onchange: (e) => { topic = e.target.value; } }, withQs.map((o) => h('option', { value: o.id }, `${o.id} ${o.t.length > 60 ? o.t.slice(0, 58) + '…' : o.t} (${topicQs(o.id).length})`)));
  const hist = (E.list || []).slice().reverse();
  const pct = (e) => Math.round((100 * e.ok) / e.n);
  const histEl = hist.length ? h('section', {}, h('h2', {}, 'Your results'),
    h('table', { class: 'grid stack hist' },
      h('thead', {}, h('tr', {}, ['Date', 'Type', 'Score', 'Questions', 'Time'].map((t) => h('th', {}, t)))),
      h('tbody', {}, hist.slice(0, 15).map((e) => h('tr', {},
        h('td', {}, new Date(e.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })),
        h('td', {}, MODE[e.mode] || e.mode),
        h('td', { class: 'num' }, h('span', { class: 'meter small' + (pct(e) >= 85 ? ' good' : '') }, h('i', { style: { width: pct(e) + '%' } })), ` ${pct(e)}%`),
        h('td', { class: 'num' }, `${e.ok}/${e.n}`),
        h('td', { class: 'num' }, fmtDur(e.secs))))))) : null;
  const cards = [
    card('Quick practice', '20 questions across every domain. You see the answer and the reasoning after each one.', 'Start 20 questions', () => start('practice', weighted(20, BANK))),
    card('Domain quiz', 'Up to 15 questions from one domain, with feedback after each.', 'Start the quiz', () => start('domain', shuffle(BANK.filter((q) => q.d === dom)).slice(0, 15)), h('label', { class: 'fld' }, h('span', {}, 'Domain'), domSel)),
    card('Topic quiz', `Every question on one exam topic, with feedback after each. Good after ${PHONE ? 'a deck' : 'a lab or a deck'} on the same topic.`, 'Start the quiz', () => start('topic', shuffle(topicQs(topic)).slice(0, 15), 0, { obj: topic }), h('label', { class: 'fld' }, h('span', {}, 'Exam topic'), topicSel)),
    PHONE ? null : card('Exam simulation', `100 questions and ${SIM_LABS} hands-on labs in 120 minutes, scored at the end. Flag questions and come back to them before you submit.`, 'Start the simulation', () => start('sim', withLabs(weighted(100, BANK)), 120)),
    missed.length ? card('Retry missed questions', `${missed.length} question${missed.length === 1 ? '' : 's'} you got wrong the last time you saw ${missed.length === 1 ? 'it' : 'them'}.`, 'Retry them', () => start('retry', shuffle(missed.map((id) => QBY[id])).slice(0, 30))) : null,
  ];
  const bp = h('div', { class: 'blueprint', 'aria-label': 'Exam weighting by domain' }, [1, 2, 3, 4, 5, 6].map((d) => h('div', { class: 'bp' },
    h('span', {}, `${d}. ${DOMAINS[d]}`), h('span', {}, h('i', { style: { width: (WEIGHTS[d] / 25) * 100 + '%' } })), h('span', { class: 'num' }, WEIGHTS[d] + '%'))));
  const last = (E.list || []).slice(-1)[0];
  const hero = h('section', { class: 'field' }, h('div', { class: 'band hero' }, h('div', { class: 'hero-text' }, h('h1', {}, 'Practice exams'),
    h('p', { class: 'lede' }, `${BANK.length} original questions written against the CCNA 200-301 v1.1 blueprint: single and multiple answer, ordering and matching, many with show-command exhibits${PHONE ? '' : `, plus ${EXAM_LABS.length} exam-style labs for the simulation`}. Every set follows the exam's weighting by domain.`),
    last ? h('div', { class: 'figs' }, h('div', { class: 'fig-n' }, h('b', {}, `${Math.round((100 * last.ok) / last.n)}%`), h('span', {}, `on your last ${MODE[last.mode] ? MODE[last.mode].toLowerCase() : 'set'}`))) : null),
    h('div', { class: 'bp-box weights' }, h('h2', {}, 'How the exam is weighted'), bp)));
  root.replaceChildren(hero, h('div', { class: 'band' }, h('div', { class: 'modes' }, cards), histEl));
}
const MODE = { practice: 'Quick practice', domain: 'Domain quiz', topic: 'Topic quiz', sim: 'Simulation', retry: 'Missed questions' };
const fmtDur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);
// ---------------------------------------------------------------- running
function runExam(root, st) {
  const sim = st.mode === 'sim';
  st.labState = st.labState || {};
  const save = () => store.saveDoc(LIVE, st, 1500);
  const qOf = (i) => QBY[st.qs[i].id];
  // a question is done when it has an answer, a lab once the learner has worked in it
  const isDone = (i) => (st.qs[i].lab ? !!st.labState[i] : answered(qOf(i), st.ans[i]));
  const labNumber = (i) => st.qs.slice(0, i + 1).filter((x) => x.lab).length;
  const nLabs = st.qs.filter((x) => x.lab).length;
  let timer = null;
  let labView = null;
  const clock = h('span', { class: 'clock' });
  const tick = () => {
    if (st.done) { clearInterval(timer); return; }
    if (!sim) { clock.textContent = fmtDur(Math.floor((Date.now() - st.t0) / 1000)); return; }
    const left = Math.max(0, st.t0 + st.mins * 60000 - Date.now());
    clock.textContent = `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')} left`;
    clock.classList.toggle('low', left < 5 * 60000);
    if (left <= 0) finish();
  };
  const nav = h('div', { class: 'qnav', 'aria-label': 'Questions' });
  const stage = h('div', { class: 'qstage' });
  const quit = h('button', { type: 'button', class: 'btn ghost small', onclick: () => askQuit() }, 'Quit');
  const confirmEl = h('div', { class: 'confirm', hidden: true });
  const countEl = h('span', { class: 'count' });
  const section = h('section', { class: 'band exam-run' },
    h('div', { class: 'exam-bar' }, h('strong', {}, MODE[st.mode] + (st.obj ? ` ${st.obj}` : '')), countEl, clock, quit), confirmEl, stage, sim ? h('details', { class: 'navbox', open: true }, h('summary', {}, 'All questions'), nav) : null);
  root.replaceChildren(section);
  leaveExam();
  running = { stop: () => { clearInterval(timer); closeLab(); } };
  timer = setInterval(tick, 500);
  tick();
  // a lab fills the page while it is open
  function closeLab() {
    if (!labView) return;
    labView.destroy(); // keeps the lab's last changes in st.labState
    labView = null;
    root.classList.remove('wide');
    document.body.classList.remove('app');
    section.classList.remove('on-lab');
  }
  function drawCount() {
    const i = st.i;
    countEl.textContent = st.qs[i].lab ? `Lab ${labNumber(i)} of ${nLabs}, item ${i + 1} of ${st.qs.length}` : `Question ${i + 1} of ${st.qs.length}`;
    if (sim) countEl.append(h('span', { class: 'answered' }, `${st.qs.filter((x, k) => isDone(k)).length} answered`));
  }
  function drawNav() {
    if (!sim) return;
    nav.replaceChildren(...st.qs.map((x, i) => h('button', { type: 'button', class: 'qn' + (x.lab ? ' lab' : '') + (i === st.i ? ' cur' : '') + (isDone(i) ? ' ans' : '') + (st.flag[i] ? ' flag' : ''), 'aria-label': `${x.lab ? 'Lab' : 'Question'} ${i + 1}`, onclick: () => go(i) }, x.lab ? 'Lab' : String(i + 1))));
  }
  function go(i) { st.i = Math.max(0, Math.min(st.qs.length - 1, i)); save(); draw(); window.scrollTo(0, 0); }
  // Previous, Flag, Next and Review in a simulation
  function simButtons(i) {
    return [h('button', { type: 'button', class: 'btn ghost', disabled: i === 0 ? true : null, onclick: () => go(i - 1) }, 'Previous'),
      h('button', { type: 'button', class: 'btn ghost', 'aria-pressed': String(!!st.flag[i]), onclick: () => { st.flag[i] = !st.flag[i]; save(); draw(); } }, st.flag[i] ? 'Flagged' : 'Flag for review'),
      i < st.qs.length - 1 ? h('button', { type: 'button', class: 'btn', onclick: () => go(i + 1) }, 'Next') : null,
      h('button', { type: 'button', class: 'btn' + (i < st.qs.length - 1 ? ' ghost' : ''), onclick: () => review() }, 'Review and submit')].filter(Boolean);
  }
  function draw() {
    const i = st.i, q = qOf(i), x = st.qs[i];
    drawCount();
    drawNav();
    if (x.lab) { drawLab(i); return; }
    closeLab();
    const fb = !sim && st.fb[i];
    const setA = (a) => { st.ans[i] = a; save(); if (sim) { drawNav(); drawCount(); } };
    const body = h('div', { class: 'q' }, h('p', { class: 'q-d' }, `${q.d}. ${DOMAINS[q.d]}`));
    if (q.exhibit) body.append(h('pre', { class: 'exhibit', 'aria-label': 'Exhibit' }, q.exhibit));
    body.append(h('p', { class: 'q-text', html: md(q.q) }));
    body.append(answerUi(q, x, st.ans[i], setA, fb));
    if (fb) {
      const ok = isRight(q, st.ans[i]);
      body.append(h('div', { class: 'q-fb ' + (ok ? 'ok' : 'bad') }, h('strong', {}, ok ? 'Correct' : 'Not quite'), h('p', { html: md(q.why || '') }), topicLine(q)));
    }
    const btns = h('div', { class: 'row q-btns' });
    if (sim) { btns.append(...simButtons(i)); } else if (!fb) {
      btns.append(h('button', { type: 'button', class: 'btn', onclick: () => { if (!answered(q, st.ans[i])) { flash('Choose an answer first.'); return; } st.fb[i] = true; save(); draw(); stage.querySelector('.q-btns').scrollIntoView({ block: 'nearest' }); } }, 'Submit answer'));
    } else {
      btns.append(i < st.qs.length - 1 ? h('button', { type: 'button', class: 'btn', onclick: () => go(i + 1) }, 'Next question') : h('button', { type: 'button', class: 'btn', onclick: () => finish() }, 'See results'));
    }
    const note = h('p', { class: 'q-note', 'aria-live': 'polite' });
    const flash = (t) => { note.textContent = t; };
    body.append(btns, note);
    stage.replaceChildren(body);
    const first = stage.querySelector('input, select, button.ordb');
    if (first && document.activeElement && root.contains(document.activeElement)) first.focus({ preventScroll: true });
  }
  function drawLab(i) {
    closeLab();
    const lab = LBY[st.qs[i].lab];
    const box = h('div', { class: 'exam-lab' });
    stage.replaceChildren(h('div', { class: 'lab-bar' },
      h('div', {}, h('h2', {}, lab ? lab.title : 'Lab'), h('p', {}, `About ${lab ? lab.minutes : 10} minutes. Meet every requirement. Nothing is checked until you submit, and your work is saved as you go.`)),
      h('div', { class: 'row' }, simButtons(i))), box);
    if (!lab) return;
    root.classList.add('wide');
    document.body.classList.add('app');
    section.classList.add('on-lab');
    labView = new LabView(lab, { labs: [lab], exam: { state: st.labState[i] || null, save: (state) => { st.labState[i] = state; save(); drawNav(); drawCount(); } } });
    labView.mount(box);
  }
  function review() {
    closeLab();
    const open = st.qs.map((y, k) => (!isDone(k) ? k : -1)).filter((k) => k >= 0);
    const flagged = st.qs.map((y, k) => (st.flag[k] ? k : -1)).filter((k) => k >= 0);
    const list = (ks) => h('div', { class: 'qnav' }, ks.map((k) => h('button', { type: 'button', class: 'qn' + (st.qs[k].lab ? ' lab' : ''), onclick: () => go(k) }, st.qs[k].lab ? 'Lab' : String(k + 1))));
    stage.replaceChildren(h('div', { class: 'q' }, h('h3', {}, 'Ready to submit?'),
      h('p', {}, open.length ? `${open.length} item${open.length === 1 ? ' is' : 's are'} unanswered or not started and will be marked wrong.` : 'Every question has an answer and every lab has been worked on.'), open.length ? list(open) : null,
      flagged.length ? h('p', {}, `Flagged for review: ${flagged.length}`) : null, flagged.length ? list(flagged) : null,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => finish() }, 'Submit the exam'), h('button', { type: 'button', class: 'btn ghost', onclick: () => draw() }, 'Back to the questions'))));
  }
  function askQuit() {
    confirmEl.replaceChildren(h('p', {}, sim ? 'Quit this simulation? Your answers so far will not be scored.' : 'Quit this set? Questions you already submitted still count toward "Retry missed".'),
      h('button', { type: 'button', class: 'btn danger', onclick: () => { st.done = true; leaveExam(); recordSeen(st, false); store.clearDoc(LIVE); renderExam(root); } }, 'Quit'),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => { confirmEl.hidden = true; } }, 'Keep going'));
    confirmEl.hidden = false;
  }
  function finish() {
    if (st.done) return;
    leaveExam(); // stops the clock and saves the open lab
    st.done = true;
    const res = recordSeen(st, true);
    store.clearDoc(LIVE);
    results(root, st, res);
  }
  draw();
  window.scrollTo(0, 0);
}
// Scores a set: each question's history (for Retry missed), the lab grades, totals by domain and exam topic,
// and an entry in the results list.
function recordSeen(st, scored) {
  const E = store.data.exams;
  E.q = E.q || {};
  const now = Date.now();
  const dom = {}, tops = {};
  let ok = 0, n = 0;
  const wrong = [];
  // one point for a right answer or a finished lab task, counted by domain and by exam topic
  const count = (d, obj, right) => {
    n++;
    if (right) ok++;
    dom[d] = dom[d] || [0, 0];
    dom[d][1]++;
    if (right) dom[d][0]++;
    if (obj) { tops[obj] = tops[obj] || [0, 0]; tops[obj][1]++; if (right) tops[obj][0]++; }
  };
  st.labMarks = {};
  st.qs.forEach((x, i) => {
    if (x.lab) {
      // a lab is graded once, from the configuration saved while the learner worked on it
      const lab = LBY[x.lab];
      if (!scored || !lab) return;
      st.labMarks[i] = gradeSaved(lab, st.labState[i]);
      for (const right of st.labMarks[i]) if (right != null) count(lab.domain, lab.obj[0], right);
      return;
    }
    const q = QBY[x.id];
    const seen = st.mode === 'sim' ? scored : !!st.fb[i];
    if (!seen) return;
    const r = isRight(q, st.ans[i]);
    const s = E.q[q.id] || { n: 0, ok: 0 };
    s.n++; if (r) s.ok++; s.last = r; s.at = now;
    E.q[q.id] = s;
    count(q.d, q.obj, r);
    if (!r) wrong.push(q.id);
  });
  const res = { t: now, mode: st.mode, n, ok, secs: Math.round((now - st.t0) / 1000), dom, tops, wrong };
  if (scored && res.n) { E.list = [...(E.list || []), res].slice(-40); }
  store.set('exams', E);
  const P = store.data.progress, d = today();
  if (n && !P.days.includes(d)) { P.days = [...P.days, d].slice(-400); store.set('progress', P); }
  return res;
}
// ---------------------------------------------------------------- answering widgets
function answerUi(q, x, a, set, locked) {
  const name = 'q' + q.id;
  if (q.type === 'single' || q.type === 'multi') {
    const multi = q.type === 'multi';
    const cur = multi ? (Array.isArray(a) ? a : []) : a;
    return h('div', { class: 'choices', role: multi ? 'group' : 'radiogroup' },
      multi ? h('p', { class: 'muted' }, `Choose ${q.answer.length}.`) : null,
      x.perm.map((oi) => {
        const on = multi ? cur.includes(oi) : cur === oi;
        const cls = ['choice'];
        if (locked) { const right = multi ? q.answer.includes(oi) : q.answer === oi; if (right) cls.push('right'); else if (on) cls.push('wrong'); }
        const inp = h('input', { type: multi ? 'checkbox' : 'radio', name, checked: on ? true : null, disabled: locked ? true : null, onchange: (e) => {
          if (multi) { let v = (Array.isArray(a) ? a : []).filter((k) => k !== oi); if (e.target.checked) v = [...v, oi]; a = v; set(v); } else { a = oi; set(oi); }
        } });
        return h('label', { class: cls.join(' ') }, inp, h('span', { html: md(q.options[oi]) }));
      }));
  }
  if (q.type === 'order') {
    let cur = Array.isArray(a) && a.length === q.items.length ? a.slice() : x.perm.slice();
    const box = h('ol', { class: 'orderq' });
    const draw = () => box.replaceChildren(...cur.map((it, k) => h('li', { class: locked ? (it === k ? 'right' : 'wrong') : '' }, h('span', { class: 'otext' }, q.items[it]),
      locked ? null : h('span', { class: 'obtns' },
        h('button', { type: 'button', class: 'ordb', 'aria-label': 'Move up', disabled: k === 0 ? true : null, onclick: () => { [cur[k - 1], cur[k]] = [cur[k], cur[k - 1]]; set(cur.slice()); draw(); } }, '↑'),
        h('button', { type: 'button', class: 'ordb', 'aria-label': 'Move down', disabled: k === cur.length - 1 ? true : null, onclick: () => { [cur[k + 1], cur[k]] = [cur[k], cur[k + 1]]; set(cur.slice()); draw(); } }, '↓')))));
    draw();
    return h('div', {}, h('p', { class: 'muted' }, 'Use the arrows to put the items in order, first at the top.'), box,
      locked && !isRight(q, cur) ? h('p', { class: 'muted' }, 'Correct order: ' + q.items.join(' → ')) : null);
  }
  // match
  const cur = Array.isArray(a) ? a.slice() : q.left.map(() => null);
  return h('div', { class: 'matchq' }, q.left.map((l, i) => {
    const sel = h('select', { 'aria-label': l, disabled: locked ? true : null, onchange: (e) => { cur[i] = e.target.value === '' ? null : +e.target.value; set(cur.slice()); } },
      h('option', { value: '' }, 'Choose…'), x.perm.map((ri) => h('option', { value: ri, selected: cur[i] === ri ? true : null }, q.right[ri])));
    const cls = locked ? (cur[i] === i ? ' right' : ' wrong') : '';
    return h('div', { class: 'mrow' + cls }, h('span', { class: 'ml', html: md(l) }), sel, locked && cur[i] !== i ? h('span', { class: 'mfix' }, q.right[i]) : null);
  }));
}
// ---------------------------------------------------------------- results
// the exam topic a question belongs to, linking to its page in the topic map
function topicLine(q) {
  const o = q.obj && OBJ[q.obj];
  return o ? h('p', { class: 'q-topic' }, 'Exam topic ', h('a', { href: '#topics-' + o.id }, `${o.id} ${o.t}`)) : null;
}
// topics with misses in this set, weakest first
function weakTopics(res) {
  const rows = Object.entries(res.tops || {}).filter(([, [o, n]]) => o < n).sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]).slice(0, 6);
  if (!rows.length) return null;
  return h('section', { class: 'weak-topics' }, h('h2', {}, 'Topics to study next'),
    h('ul', {}, rows.map(([id, [o, n]]) => h('li', {}, h('a', { href: '#topics-' + id }, h('b', {}, id), ` ${OBJ[id] ? OBJ[id].t : ''}`), h('span', { class: 'num' }, `${o} of ${n} right`)))));
}
// a lab in the review: each task done or missed, and one way to solve the lab
function labReview(lab, marks, i) {
  const got = marks.filter((m) => m === true).length, all = marks.filter((m) => m != null).length;
  const steps = lab.solution.map((s) => (s.dev ? h('div', { class: 'step' }, h('strong', {}, s.dev), h('pre', { class: 'code' }, s.cli))
    : s.renew ? h('p', {}, `On ${s.renew}: `, h('code', {}, 'ipconfig /renew')) : null));
  const topics = lab.obj.filter((o) => OBJ[o]).map((o) => h('a', { href: '#topics-' + o }, `${o} ${OBJ[o].t}`));
  return h('details', { class: 'rq ' + (got === all ? 'ok' : 'bad') },
    h('summary', {}, h('span', { class: 'mk' }, `${got} of ${all}`), h('span', {}, `${i + 1}. Lab: ${lab.title}`)),
    h('ol', { class: 'lab-marks' }, lab.tasks.map((t, k) => h('li', { class: marks[k] ? 'right' : 'wrong' }, h('strong', {}, marks[k] ? 'Done' : 'Missed'), ' ', h('span', { html: md(t.text) })))),
    h('h3', {}, 'One way to solve it'), h('div', { class: 'steps' }, steps),
    topics.length ? h('p', { class: 'q-topic' }, 'Exam topics ', topics.flatMap((a, k) => (k ? [', ', a] : [a]))) : null);
}
// the results page: score, domains, weak topics, and a review of every question and lab
function results(root, st, res) {
  const pct = res.n ? Math.round((100 * res.ok) / res.n) : 0;
  const marks = (i) => (st.labMarks && st.labMarks[i]) || [];
  const right = (x, i) => (x.lab ? marks(i).every((m) => m !== false) : isRight(QBY[x.id], st.ans[i]));
  const labTasks = st.qs.flatMap((x, i) => (x.lab ? marks(i).filter((m) => m != null) : []));
  let filter = 'wrong';
  const list = h('div', { class: 'rev' });
  const draw = () => {
    const items = st.qs.map((x, i) => ({ x, i })).filter(({ x, i }) => filter === 'all' || (filter === 'wrong' ? !right(x, i) : st.flag[i]));
    list.replaceChildren(...(items.length ? items.map(({ x, i }) => {
      if (x.lab) return LBY[x.lab] ? labReview(LBY[x.lab], marks(i), i) : null;
      const q = QBY[x.id], ok = isRight(q, st.ans[i]);
      return h('details', { class: 'rq ' + (ok ? 'ok' : 'bad') }, h('summary', {}, h('span', { class: 'mk' }, ok ? 'Right' : 'Wrong'), h('span', { html: md(`${i + 1}. ${q.q}`) })),
        q.exhibit ? h('pre', { class: 'exhibit' }, q.exhibit) : null, answerUi(q, x, st.ans[i], () => {}, true), h('p', { class: 'why', html: md(q.why || '') }), topicLine(q));
    }).filter(Boolean) : [h('p', { class: 'muted' }, filter === 'wrong' ? 'No wrong answers. Excellent.' : 'Nothing here.')]));
  };
  const seg = h('div', { class: 'seg', role: 'tablist' }, [['wrong', 'Wrong answers'], ['flag', 'Flagged'], ['all', 'All items']].map(([k, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === filter), onclick: (e) => { filter = k; for (const b of seg.children) b.setAttribute('aria-selected', 'false'); e.currentTarget.setAttribute('aria-selected', 'true'); draw(); } }, t)));
  root.replaceChildren(h('section', { class: 'band' },
    h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#exam', onclick: (e) => { e.preventDefault(); renderExam(root); } }, h('span', { 'aria-hidden': 'true', html: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' }), 'Practice exams')),
    h('div', { class: 'result-head' }, h('div', { class: 'score-big' + (pct >= 85 ? ' good' : '') }, `${pct}%`),
      h('div', {}, h('h1', {}, `${res.ok} of ${res.n} correct`), h('p', { class: 'muted' }, `${MODE[st.mode]}, ${fmtDur(res.secs)}` + (labTasks.length ? `. Labs: ${labTasks.filter(Boolean).length} of ${labTasks.length} tasks done.` : '')),
        h('p', {}, pct >= 85 ? 'Strong result. Keep the score above 85% across a few full simulations before you book the exam.' : 'Review the misses below, then drill the weakest domain.'))),
    h('div', { class: 'dom-bars' }, Object.keys(res.dom).sort().map((d) => { const [o, n] = res.dom[d]; const p = Math.round((100 * o) / n); return h('div', { class: 'dbar' }, h('span', { class: 'dl' }, `${d}. ${DOMAINS[d]}`), h('span', { class: 'meter' + (p >= 85 ? ' good' : p < 60 ? ' weak' : '') }, h('i', { style: { width: p + '%' } })), h('span', { class: 'num' }, `${o}/${n}`)); })),
    weakTopics(res),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => renderExam(root) }, 'Practice exams home')),
    h('h2', {}, 'Review'), seg, list));
  draw();
}
