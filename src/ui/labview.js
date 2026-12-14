// One lab: brief and graded tasks beside a live topology and device consoles.
import { buildLab, newSession, flushEvents, tick, saveState, loadState } from '../sim.js';
import { runChecks, makeT } from '../labs/checks.js';
import { dhcpRequest } from '../net/fwd.js';
import { MODELS } from '../ios/ifnames.js';
import { Terminal } from './terminal.js';
import { Topology } from './topology.js';
import { PcPanel } from './pcpanel.js';
import { h, md, copyText, debounce, DOMAINS, PLAIN } from './dom.js';
import { ledIcon } from './icons.js';
import { store, today } from './store.js';
import { OBJ, LAB_OBJ } from '../study/blueprint.js';
const gradable = (t) => (!!t.check && !t.info) || t.type === 'mcq';
// A lab inside the exam simulation passes `exam`: { state, save(state) }. Its work is kept in the exam instead of the
// learner's lab progress, and it shows no hints, solution or task marks until the exam is scored.
export class LabView {
  constructor(lab, { labs, exam = null }) {
    this.lab = lab;
    this.labs = labs;
    this.exam = exam;
    this.consoles = {};
    this.active = null;
    this.timers = [];
    this.typed = false;
    this.pane = null;
  }
  // this lab's progress: finished tasks and typed answers (in an exam it is kept in memory only)
  get prog() {
    if (this.exam) return this.examProg || (this.examProg = { done: [], answers: {}, completed: false, t: 0 });
    const P = store.data.progress;
    const id = this.lab.id;
    if (!P.labs[id]) P.labs[id] = { done: [], answers: {}, completed: false, t: 0 };
    return P.labs[id];
  }
  // saves the progress and counts today as a study day
  saveProg() {
    if (this.exam) return;
    const P = store.data.progress;
    P.lastLab = this.lab.id;
    this.prog.t = Date.now();
    const d = today();
    if (!P.days.includes(d)) P.days = [...P.days, d].slice(-400);
    store.set('progress', P);
  }
  // ---------------------------------------------------------------- build
  mount(root) {
    const lab = this.lab;
    this.net = buildLab(lab);
    const local = this.exam ? this.exam.state : store.localLab(lab.id);
    if (local) loadState(this.net, local);
    this.loadedTs = local ? local.ts || 0 : 0;
    this.root = root;
    this.render();
    this.timers.push(setInterval(() => { if (tick(this.net)) this.changed(); }, 1000));
    this.saveNow = debounce(() => {
      const state = { ...saveState(this.net), ts: Date.now() };
      // an exam keeps a lab only once the learner has worked in it, so an untouched lab still counts as not started
      if (this.exam) { if (this.typed) this.exam.save(state); } else store.saveLab(lab.id, state);
    }, 1200);
    this.checkSoon = debounce(() => this.check(), 300);
    this.onHide = () => { if (document.visibilityState === 'hidden') this.saveNow.flush(); };
    document.addEventListener('visibilitychange', this.onHide);
    // start typing anywhere on the page and the keys go to the open console
    this.onKey = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const a = document.activeElement;
      if (a && a !== document.body && !(a.closest && a.closest('.topo'))) return;
      const c = this.consoles[this.active];
      if (!c || (c.panel && c.panel.tab !== 'cmd') || getComputedStyle(this.paneEl).display === 'none' || this.grid.dataset.pane === 'brief' && getComputedStyle(this.switchEl).display !== 'none') return;
      c.term.focus();
    };
    document.addEventListener('keydown', this.onKey);
    this.check(true);
  }
  // stops timers and listeners and saves the lab, when the learner leaves it
  destroy() {
    this.dead = true;
    for (const t of this.timers) clearInterval(t);
    document.removeEventListener('visibilitychange', this.onHide);
    document.removeEventListener('keydown', this.onKey);
    if (this.saveNow) this.saveNow.flush();
    if (this.topo) this.topo.destroy();
    if (this.hintAbort) this.hintAbort.abort();
  }
  // builds the page: the brief and tasks on the left, the diagram and the device consoles on the right
  render() {
    const lab = this.lab;
    for (const id of Object.keys(this.consoles)) delete this.consoles[id];
    if (this.topo) this.topo.destroy();
    this.countEl = h('span', { class: 'count' });
    this.bar = h('span', { class: 'meter' }, h('i'));
    const idx = this.labs.indexOf(lab);
    const next = this.labs[idx + 1];
    this.resetBtn = h('button', { type: 'button', class: 'btn ghost small', onclick: () => this.askReset() }, 'Reset lab');
    const back = h('a', { class: 'back', href: '#labs', 'aria-label': 'All labs' }, h('span', { 'aria-hidden': 'true', html: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' }), 'Labs');
    // in the exam the title sits in the exam's own bar
    const head = this.exam ? null : h('header', { class: 'lab-head' }, back,
      h('h1', {}, lab.title),
      h('div', { class: 'lab-meta' }, h('span', { class: 'chip', title: DOMAINS[lab.domain] }, lab.topic), h('span', { class: 'chip' }, lab.level), h('span', { class: 'chip' }, `${lab.minutes} min`),
        (LAB_OBJ[lab.id] || []).filter((o) => OBJ[o] && o !== 'F').slice(0, 3).map((o) => h('a', { class: 'chip', href: '#topics-' + o, title: `Exam topic ${o}: ${OBJ[o].t}` }, `Topic ${o}`))),
      h('div', { class: 'prog' }, this.bar, this.countEl), this.resetBtn);
    this.confirmEl = h('div', { class: 'confirm', hidden: true });
    // brief
    this.taskEls = [];
    const tasks = h('ol', { class: 'tasks' }, lab.tasks.map((t, i) => this.taskItem(t, i)));
    this.doneEl = h('section', { class: 'done-box', hidden: true },
      h('h3', {}, 'Lab complete'),
      h('ul', { class: 'takeaways' }, (lab.takeaways || []).map((x) => h('li', { html: md(x) }))),
      next ? h('a', { class: 'btn', href: '#lab-' + next.id }, `Next lab: ${next.title}`) : h('a', { class: 'btn', href: '#exam' }, 'Try a practice exam'));
    // the brief stays open until the lab is under way, then folds to leave room for the tasks
    const intro = h('details', { class: 'intro', open: !this.prog.t || lab.ticket ? true : null },
      h('summary', {}, lab.ticket ? 'Trouble ticket' : 'Lab brief'), lab.intro.map((p) => h('p', { html: md(p) })));
    const brief = h('div', { class: 'brief' + (lab.ticket ? ' is-ticket' : '') },
      intro, h('h2', {}, 'Tasks'), tasks, ...(this.exam ? [] : [this.doneEl, this.solutionBox()]));
    // bench: topology + consoles
    this.topo = new Topology({ net: this.net, lab, onPick: (id) => this.open(id, true) });
    const lg = (st, text) => h('span', { class: 'lg' }, h('span', { html: ledIcon(st) }), text);
    const legend = h('div', { class: 'legend', 'aria-label': 'Port lights' }, lg('fwd', 'Forwarding'), lg('blk', 'Blocking'), lg('down', 'Down'), lg('err', 'Err-disabled'));
    const acts = (lab.events || []).filter((e) => e.at !== 'start').map((e) => h('button', { type: 'button', class: 'btn small', onclick: () => this.runEvent(e) }, e.label));
    this.tabsEl = h('div', { class: 'dev-tabs', role: 'tablist', 'aria-label': 'Devices' }, lab.devices.map((d) => h('button', { type: 'button', role: 'tab', 'data-dev': d.id, onclick: () => this.open(d.id, true) }, h('span', { class: 'dot' }), d.id)));
    this.paneEl = h('div', { class: 'con-panes' });
    const split = h('div', { class: 'split', role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': 'Drag to resize the diagram and the console', tabindex: '0' });
    const size = lab.devices.length > 8 ? ' big' : lab.devices.length <= 3 ? ' small' : '';
    const bench = h('div', { class: 'bench' + size },
      h('div', { class: 'topo-box' }, h('div', { class: 'topo-bar' }, legend, acts.length ? h('div', { class: 'acts' }, acts) : null, h('span', { class: 'muted tip' }, lab.links.length > 8 ? 'Select a device to see its port names' : ''), this.topo.controls), this.topo.el, split),
      h('div', { class: 'con-box' }, this.tabsEl, this.paneEl));
    this.splitter(bench, split);
    // narrow screens: one pane at a time
    const first = !this.prog.t;
    this.pane = this.pane || (first ? 'brief' : 'bench');
    this.switchEl = h('div', { class: 'seg pane-switch', role: 'tablist' },
      h('button', { type: 'button', role: 'tab', 'data-p': 'brief', onclick: () => this.setPane('brief') }, 'Brief and tasks'),
      h('button', { type: 'button', role: 'tab', 'data-p': 'bench', onclick: () => this.setPane('bench') }, 'Topology and console'));
    this.grid = h('div', { class: 'lab-grid' }, brief, bench);
    this.root.replaceChildren(h('section', { class: 'lab' }, head, this.confirmEl, this.switchEl, this.grid));
    this.setPane(this.pane);
    if (!this.exam) this.updateTasks();
    // open the device the first task talks about, else the first router, else the first switch
    const t0 = (lab.tasks.find((t) => t.text) || {}).text || '';
    const named = lab.devices.find((d) => new RegExp('\\b' + d.id + '\\b').test(t0));
    const firstDev = named || lab.devices.find((d) => this.net.devs[d.id].kind === 'router') || lab.devices.find((d) => !this.net.devs[d.id].isHost) || lab.devices[0];
    this.open(this.active && this.net.devs[this.active] ? this.active : firstDev.id, false);
    requestAnimationFrame(() => this.topo.render());
  }
  // drag the bar under the diagram to trade space between the diagram and the console
  splitter(bench, bar) {
    const set = (px) => {
      const H = bench.clientHeight;
      const v = Math.max(150, Math.min(H - 170, px));
      bench.style.setProperty('--topo-h', v + 'px');
      this.topoH = v;
      this.topo.render();
    };
    if (this.topoH) bench.style.setProperty('--topo-h', this.topoH + 'px');
    bar.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      const top = bench.getBoundingClientRect().top;
      const move = (ev) => set(ev.clientY - top);
      const up = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); const c = this.consoles[this.active]; if (c) c.term.toBottom(); };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
    });
    bar.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      set(this.topo.el.parentElement.clientHeight + (e.key === 'ArrowUp' ? -30 : 30));
    });
  }
  // on a narrow screen, shows either the brief or the diagram and consoles
  setPane(p) {
    this.pane = p;
    this.grid.dataset.pane = p;
    for (const b of this.switchEl.children) b.setAttribute('aria-selected', String(b.dataset.p === p));
    if (p === 'bench') requestAnimationFrame(() => { this.topo.render(); const c = this.consoles[this.active]; if (c) c.term.toBottom(); });
  }
  // ---------------------------------------------------------------- tasks
  taskItem(t, i) {
    if (t.section) { const li = h('li', { class: 'sect' }, h('h3', {}, t.section)); this.taskEls[i] = li; return li; }
    const li = h('li', { class: 'task' + (gradable(t) ? '' : ' info'), 'data-i': i });
    const mark = h('span', { class: 'mark', 'aria-hidden': 'true' });
    const body = h('div', { class: 'tbody' }, h('p', { html: md(t.text || t.q) }));
    if (t.type === 'mcq') {
      const opts = h('div', { class: 'opts' }, t.options.map((o, k) => h('button', { type: 'button', class: 'opt', 'data-k': k, onclick: () => this.answerMcq(i, k) }, h('span', { html: md(o) }))));
      body.append(opts, h('p', { class: 'why', hidden: true, html: md(t.why || '') }));
    } else if (t.type === 'ask') {
      const inp = h('input', { type: 'text', class: 'ask-in', 'aria-label': 'Your answer', ...PLAIN });
      const fb = h('span', { class: 'fb' });
      const f = h('form', { class: 'ask' }, inp, h('button', { type: 'submit', class: 'btn small' }, 'Check'), fb);
      f.addEventListener('submit', (e) => { e.preventDefault(); this.answerAsk(i, inp.value, fb); });
      if (this.prog.answers[i] != null) inp.value = this.prog.answers[i];
      body.append(f);
      if (t.why) body.append(h('p', { class: 'why', hidden: true, html: md(t.why) }));
    }
    if (t.hint && !this.exam) {
      const hint = h('p', { class: 'hint', hidden: true, html: md(t.hint) });
      body.append(h('button', { type: 'button', class: 'link hint-btn', 'aria-expanded': 'false', onclick: (e) => { hint.hidden = !hint.hidden; e.currentTarget.textContent = hint.hidden ? 'Hint' : 'Hide hint'; e.currentTarget.setAttribute('aria-expanded', String(!hint.hidden)); } }, 'Hint'), hint);
    }
    li.append(mark, body);
    this.taskEls[i] = li;
    return li;
  }
  // a click on an option of a multiple-choice task
  answerMcq(i, k) {
    const t = this.lab.tasks[i];
    const li = this.taskEls[i];
    const ok = k === t.answer;
    for (const b of li.querySelectorAll('.opt')) {
      const n = +b.dataset.k;
      b.classList.toggle('right', ok && n === k);
      b.classList.toggle('wrong', !ok && n === k);
    }
    if (ok) { this.prog.done[i] = true; this.prog.answers[i] = k; const w = li.querySelector('.why'); if (w) w.hidden = !t.why; this.saveProg(); this.updateTasks(); }
  }
  // a typed answer to a question task, checked against the network as it is now
  answerAsk(i, v, fb) {
    this.prog.answers[i] = v.trim();
    const res = runChecks(this.net, { tasks: this.lab.tasks.map((x, j) => (j === i ? x : {})) }, { [i]: v.trim() })[i];
    if (res) { this.prog.done[i] = true; fb.textContent = 'Correct'; fb.className = 'fb ok'; const w = this.taskEls[i].querySelector('.why'); if (w) w.hidden = false; }
    else { fb.textContent = v.trim() ? 'Not quite. Check the output again.' : 'Type an answer first.'; fb.className = 'fb bad'; }
    this.saveProg();
    this.updateTasks();
  }
  // grades every task and keeps the ones that passed: a task stays done once done
  check(initial) {
    if (this.dead || this.exam) return;
    const res = runChecks(this.net, this.lab, this.prog.answers);
    let changed = false;
    res.forEach((ok, i) => { if (ok && !this.prog.done[i] && this.lab.tasks[i].type !== 'mcq') { this.prog.done[i] = true; changed = true; } });
    if (changed && !initial) this.saveProg();
    else if (changed) store.set('progress', store.data.progress);
    this.updateTasks(!initial);
  }
  // shows the task marks, the progress bar and the next task to do
  updateTasks(animate) {
    const lab = this.lab, p = this.prog;
    let n = 0, total = 0;
    lab.tasks.forEach((t, i) => {
      if (!gradable(t)) return;
      total++;
      const done = !!p.done[i];
      if (done) n++;
      const li = this.taskEls[i];
      if (!li) return;
      if (animate && done && !li.classList.contains('ok')) li.classList.add('flash');
      li.classList.toggle('ok', done);
      if (t.type === 'mcq' && done) {
        for (const b of li.querySelectorAll('.opt')) b.classList.toggle('right', +b.dataset.k === t.answer);
        const w = li.querySelector('.why'); if (w) w.hidden = !t.why;
      }
      if (t.type === 'ask' && done) { const fb = li.querySelector('.fb'); if (fb && !fb.textContent) { fb.textContent = 'Correct'; fb.className = 'fb ok'; } const w = li.querySelector('.why'); if (w) w.hidden = false; }
    });
    // mark the first unfinished task as the one to do next
    const nowI = lab.tasks.findIndex((t, i) => gradable(t) && !p.done[i]);
    lab.tasks.forEach((t, i) => {
      const li = this.taskEls[i];
      if (!li) return;
      li.classList.toggle('now', i === nowI);
      if (i === nowI) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    this.countEl.textContent = `${n} of ${total} tasks`;
    this.bar.firstChild.style.width = (total ? (100 * n) / total : 0) + '%';
    const all = total > 0 && n === total;
    this.doneEl.hidden = !all;
    if (all && !p.completed) { p.completed = true; p.finished = Date.now(); this.saveProg(); }
  }
  // ---------------------------------------------------------------- consoles
  open(id, focus) {
    const d = this.net.devs[id];
    if (!d) return;
    let c = this.consoles[id];
    if (!c) {
      const sess = newSession(this.net, id);
      const term = new Terminal({ session: sess, kind: d.isHost ? 'pc' : 'ios', onCommand: (line) => this.changed(line), paging: () => store.data.progress.settings.paging !== false });
      let pane;
      if (d.isHost) {
        const panel = new PcPanel({ net: this.net, dev: d, term, onChange: () => this.changed('pc') });
        pane = h('div', { class: 'con-pane' }, this.conHead(id), panel.el);
        c = { sess, term, panel, pane };
      } else { pane = h('div', { class: 'con-pane' }, this.conHead(id), term.el, term.keybar()); c = { sess, term, pane }; }
      this.consoles[id] = c;
      this.paneEl.append(pane);
      term.play(d.isHost ? sess.start() : sess.start('idle'));
    }
    this.active = id;
    for (const [k, x] of Object.entries(this.consoles)) x.pane.hidden = k !== id;
    for (const b of this.tabsEl.children) { const on = b.dataset.dev === id; b.setAttribute('aria-selected', String(on)); if (on) b.classList.remove('unread'); }
    this.topo.select(id);
    if (focus) {
      if (this.pane !== 'bench' && getComputedStyle(this.switchEl).display !== 'none') this.setPane('bench');
      if (c.panel) { if (c.panel.tab === 'cmd') c.term.focus(); } else c.term.focus();
    }
    c.term.toBottom();
  }
  // the bar above a console: device, model, the paging switch and Clear screen
  conHead(id) {
    const d = this.net.devs[id];
    const label = MODELS[d.model].label;
    const pg = h('label', { class: 'tog small' }, h('input', { type: 'checkbox', checked: store.data.progress.settings.paging !== false ? true : null, onchange: (e) => { store.data.progress.settings.paging = e.target.checked; store.set('progress', store.data.progress); } }), h('span', {}, '--More-- paging'));
    return h('div', { class: 'con-head' }, h('strong', {}, id), h('span', { class: 'muted' }, label), d.isHost ? null : pg,
      h('button', { type: 'button', class: 'link', onclick: () => { const c = this.consoles[id]; c.term.clear(); c.term.focus(); } }, 'Clear screen'));
  }
  // after every command or PC change: prints new log messages, redraws the diagram, grades and saves
  changed(line) {
    if (this.dead) return;
    if (line !== null && line !== undefined) { this.typed = true; if (!this.prog.t) this.saveProg(); }
    const evs = flushEvents(this.net);
    for (const e of evs) {
      if (!e.console) continue;
      const c = this.consoles[e.dev];
      if (!c || this.net.devs[e.dev].isHost) continue;
      const deliver = () => {
        if (this.dead) return;
        c.term.log([e.text], c.sess.logSync);
        if (this.active !== e.dev) { const b = this.tabsEl.querySelector(`[data-dev="${e.dev}"]`); if (b) b.classList.add('unread'); }
      };
      if (e.delay) setTimeout(deliver, Math.min(e.delay, 3000)); else deliver();
    }
    this.topo.render();
    for (const c of Object.values(this.consoles)) if (c.panel) c.panel.refresh();
    this.checkSoon();
    this.saveNow();
  }
  // a lab event button, such as one that unplugs a cable
  runEvent(e) { e.run(this.net); this.net.bump(); this.net.compute(); this.typed = true; this.changed('event'); }
  // ---------------------------------------------------------------- reset
  askReset() {
    const yes = h('button', { type: 'button', class: 'btn danger', onclick: () => this.reset() }, 'Reset');
    const no = h('button', { type: 'button', class: 'btn ghost', onclick: () => { this.confirmEl.hidden = true; } }, 'Keep working');
    this.confirmEl.replaceChildren(h('p', {}, 'Reset every device in this lab to its starting configuration and clear your task marks?'), yes, no);
    this.confirmEl.hidden = false;
    yes.focus();
  }
  // puts every device back to the lab's starting configuration
  reset() {
    store.clearLab(this.lab.id);
    const p = this.prog;
    p.done = [];
    p.answers = {};
    this.saveProg();
    this.net = buildLab(this.lab);
    this.loadedTs = Date.now();
    this.typed = true;
    this.active = null;
    this.render();
    this.check(true);
  }
  // ---------------------------------------------------------------- solution
  solutionBox() {
    const lab = this.lab;
    const steps = (lab.solution || []).map((s) => {
      if (s.dev) {
        const btn = h('button', { type: 'button', class: 'btn small ghost' }, 'Copy');
        btn.addEventListener('click', () => copyText(s.cli, btn));
        const run = h('button', { type: 'button', class: 'btn small', onclick: () => this.typeFor(s.dev, s.cli.split('\n')) }, `Type it on ${s.dev}`);
        return h('div', { class: 'step' }, h('div', { class: 'step-h' }, h('strong', {}, s.dev), h('span', { class: 'sp' }), btn, run), h('pre', { class: 'code' }, s.cli));
      }
      if (s.pc) {
        const txt = describeSet(s.set);
        return h('div', { class: 'step' }, h('div', { class: 'step-h' }, h('strong', {}, s.pc), h('span', { class: 'sp' }), h('button', { type: 'button', class: 'btn small', onclick: () => this.later(() => this.applyPc(s)) }, 'Apply')), h('p', {}, `IP Configuration: ${txt}.`));
      }
      if (s.web) return h('div', { class: 'step' }, h('div', { class: 'step-h' }, h('strong', {}, s.web), h('span', { class: 'sp' }), h('button', { type: 'button', class: 'btn small', onclick: () => this.later(() => this.openWeb(s)) }, 'Open it')), h('p', {}, 'Web Browser: ', h('code', {}, s.url)));
      if (s.renew) return h('div', { class: 'step' }, h('div', { class: 'step-h' }, h('strong', {}, s.renew), h('span', { class: 'sp' }), h('button', { type: 'button', class: 'btn small', onclick: () => this.typeFor(s.renew, ['ipconfig /renew']) }, 'Type it')), h('pre', { class: 'code' }, 'ipconfig /renew'));
      if (s.event) { const ev = lab.events.find((e) => e.id === s.event); return h('div', { class: 'step' }, h('p', {}, 'Press ', h('strong', {}, ev ? ev.label : s.event), '.')); }
      if (s.answer != null) return this.answerStep(s.answer, s.value);
      return null;
    });
    // multiple-choice answers the steps above do not cover
    const covered = new Set((lab.solution || []).filter((s) => s.answer != null).map((s) => s.answer));
    lab.tasks.forEach((t, i) => { if (t.type === 'mcq' && !covered.has(i)) steps.push(this.answerStep(i)); });
    return h('details', { class: 'solution' }, h('summary', {}, 'Show the solution'), h('div', { class: 'steps' }, steps));
  }
  // a solution step that answers a question task
  answerStep(i, value) {
    const t = this.lab.tasks[i];
    const plain = String(t.text || t.q || '').replace(/[`*]/g, '');
    const label = h('span', { class: 'muted' }, (plain.length > 70 ? plain.slice(0, 68).replace(/\s+\S*$/, '') + '…' : plain) + ' ');
    const step = (...kids) => h('div', { class: 'step', 'data-task': i }, h('p', {}, label, ...kids));
    if (t.type === 'mcq') return step(h('strong', { html: md(t.options[t.answer]) }));
    if (typeof value !== 'function') return step(h('code', {}, String(value)));
    // the answer depends on the live network, so work it out when asked
    const b = h('button', { type: 'button', class: 'btn small', onclick: () => {
      let v;
      try { v = value(makeT(this.net)); } catch (e) { v = null; }
      b.replaceWith(v == null ? h('span', { class: 'muted' }, 'finish the earlier steps first') : h('code', {}, String(v)));
    } }, 'Work it out');
    return step(b);
  }
  // solution steps run one after another, even when several buttons are pressed quickly
  typeFor(id, lines) { return this.later(() => this.typeNow(id, lines)); }
  // queues a solution step after the ones already running
  later(fn) { this.chain = (this.chain || Promise.resolve()).then(() => (this.dead ? null : fn())).catch((e) => console.error(e)); return this.chain; }
  // types a solution step on a device's console, line by line
  async typeNow(id, lines) {
    this.open(id, true);
    const c = this.consoles[id];
    if (c.panel) c.panel.show('cmd');
    if (!this.net.devs[id].isHost) await c.term.ready(this.lab.creds);
    await c.term.typeLines(lines, 40, /\[confirm\]\s*$|filename \[[^\]]*\]\?\s*$/, this.lab.creds);
  }
  // a solution step that opens a page in a PC's Web Browser tab
  openWeb(s) { this.open(s.web, true); const c = this.consoles[s.web]; if (!c || !c.panel) return; c.panel.show('web'); c.panel.go(s.url); }
  // a solution step that changes a PC's IP settings
  applyPc(s) {
    const d = this.net.devs[s.pc];
    this.net.bump();
    Object.assign(d.cfg, s.set);
    if (s.set.dhcp) d.cfg.ip = d.cfg.mask = d.cfg.gw = d.cfg.dns = null;
    this.net.compute();
    if (s.set.dhcp) dhcpRequest(this.net, s.pc);
    this.net.compute();
    this.typed = true;
    this.open(s.pc, false);
    this.changed('pc');
  }
}
// PC settings in words, for the solution panel
function describeSet(s) {
  const parts = [];
  if (s.dhcp) parts.push('IPv4 set to DHCP');
  if (s.ip) parts.push(`IPv4 ${s.ip} ${s.mask || ''} gateway ${s.gw || 'none'}`);
  if (s.v6mode === 'auto') parts.push('IPv6 set to Automatic (SLAAC)');
  if (s.v6mode === 'static' && s.v6) parts.push(`IPv6 ${s.v6}/${s.v6len || 64}, gateway ${s.v6gw || 'none'}`);
  return parts.join('; ');
}
