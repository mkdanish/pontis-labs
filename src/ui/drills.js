// Memory drills: deck list, fill-the-table, grid, ordering, flashcards, due review and speed round.
import { h, md, shuffle, DOMAINS, PLAIN, showTop } from './dom.js';
import { store } from './store.js';
import { DECKS, answerOk, asksOf, cellId, pairId, orderId } from '../study/decks.js';
import { OBJ, objCmp } from '../study/blueprint.js';
import { CARDS, BYID, DECKMAP, grade, nextLabel, deckStats, dueCards, newCards, stOf } from './srs.js';
import { statusLight } from './labslist.js';
import { icon, DOMAIN_ICON } from './icons.js';
// the four answers to a flashcard, from forgotten to effortless (keys 1 to 4)
const GRADE_LABEL = { again: 'Missed', hard: 'Shaky', good: 'Got it', easy: 'Easy' };
const typedOn = () => !!store.data.progress.settings.typed;
const firstObj = (d) => (d.obj && d.obj.length ? d.obj.slice().sort(objCmp)[0] : 'Z');
const kindsOf = (d) => [d.tables?.length ? (d.tables.length > 1 ? 'Tables' : 'Table') : null, d.matrix ? 'Grid' : null, d.orders?.length ? 'Order' : null, d.cards?.length ? 'Cards' : null].filter(Boolean);
// ---------------------------------------------------------------- shared bits
const backLink = (href, label) => h('a', { class: 'back', href }, h('span', { 'aria-hidden': 'true', html: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' }), label);
// objective numbers as small links into the topic map
// objective numbers as small chips (plain spans inside rows that are already links); at most `max`, then +n
const objChips = (ids, max = 3) => {
  const list = (ids || []).filter((o) => OBJ[o]);
  const shown = list.slice(0, list.length > max ? max - 1 : max);
  return h('span', { class: 'objs' }, shown.map((o) => h('span', { class: 'obj', title: OBJ[o].t }, o === 'F' ? 'Basics' : o)),
    list.length > shown.length ? h('span', { class: 'obj', title: list.slice(shown.length).join(', ') }, `+${list.length - shown.length}`) : null);
};
// ---------------------------------------------------------------- deck list
export function renderDrills(root) {
  const due = dueCards();
  const fresh = newCards();
  const typed = h('label', { class: 'tog' }, h('input', { type: 'checkbox', checked: typedOn() ? true : null, onchange: (e) => { store.data.progress.settings.typed = e.target.checked; store.set('progress', store.data.progress); } }), h('span', {}, 'Type the answers in flashcards'));
  const best = store.data.progress.drills.speedBest || 0;
  const mastered = CARDS.filter((c) => { const st = stOf(c.id); return st && st.s >= 3; }).length;
  const hero = h('section', { class: 'field' }, h('div', { class: 'band hero' },
    h('div', { class: 'hero-text' }, h('h1', {}, 'Drills'),
      h('p', { class: 'lede' }, `${CARDS.length} flashcards in ${DECKS.length} decks, organised by the CCNA 200-301 v1.1 exam topics: tables to fill in, outcome grids, sequences to order and question cards. `, h('a', { href: '#topics' }, 'See every exam topic'), '.'),
      h('div', { class: 'figs' },
        h('div', { class: 'fig-n' }, h('b', {}, String(mastered)), h('span', {}, `of ${CARDS.length} cards mastered`)),
        h('div', { class: 'fig-n' }, h('b', {}, String(due.length)), h('span', {}, due.length === 1 ? 'card due now' : 'cards due now'))),
      typed),
    h('div', { class: 'actions' },
      h('a', { class: 'action', href: '#review' }, h('strong', {}, due.length ? `Review ${due.length} due ${due.length === 1 ? 'card' : 'cards'}` : fresh.length ? 'Learn new cards' : 'All caught up'), h('span', {}, 'Spaced repetition: cards you miss come back sooner.'), h('span', { class: 'btn on-field' }, due.length ? 'Review now' : 'Start')),
      h('a', { class: 'action', href: '#speed' }, h('strong', {}, 'Speed round'), h('span', {}, best ? `60 seconds, four choices a question. Your best is ${best}.` : '60 seconds, four choices a question.'), h('span', { class: 'btn on-field' }, 'Start the clock')))));
  const find = h('input', { type: 'search', class: 'deck-find', placeholder: 'Filter decks: OSPF, 2.5, ports…', 'aria-label': 'Filter decks' });
  const row = (x) => {
    const s = deckStats(x.id);
    const pct = s.total ? Math.round((100 * s.mastered) / s.total) : 0;
    const st = pct >= 80 ? 'done' : s.seen ? 'wip' : 'new';
    const li = h('li', {}, h('a', { class: 'unit st-' + st, href: '#deck-' + x.id },
      statusLight(st),
      h('span', { class: 'u-main' }, h('strong', {}, x.title), h('span', { class: 'u-sum' }, x.blurb || '')),
      h('span', { class: 'u-topic' }, objChips(x.obj)),
      h('span', { class: 'u-level' }, `${s.total} cards`),
      h('span', { class: 'u-time' }, s.due ? `${s.due} due` : s.seen ? 'None due' : 'New'),
      h('span', { class: 'u-prog' }, h('span', { class: 'meter small' }, h('i', { style: { width: pct + '%' } })), h('span', { class: 'pct' }, `${pct}%`))));
    li.dataset.find = `${x.title} ${x.blurb || ''} ${(x.obj || []).join(' ')} ${kindsOf(x).join(' ')}`.toLowerCase();
    return li;
  };
  const groups = [1, 2, 3, 4, 5, 6].map((d) => {
    // decks in exam-topic order; acronym and other domain-wide decks last
    const key = (x) => (x.id.startsWith('acr-') || firstObj(x) === 'Z' ? '9.9' : firstObj(x));
    const list = DECKS.filter((x) => x.domain === d).map((x, i) => ({ x, i })).sort((a, b) => objCmp(key(a.x), key(b.x)) || a.i - b.i).map((y) => y.x);
    if (!list.length) return null;
    return h('section', { class: 'rack-group' }, h('h2', {}, DOMAINS[d]), h('ol', { class: 'rack decks' }, list.map(row)));
  });
  const none = h('p', { class: 'muted', hidden: true }, 'No deck matches that filter.');
  find.addEventListener('input', () => {
    const t = find.value.trim().toLowerCase();
    let shown = 0;
    for (const g of groups) {
      if (!g) continue;
      let n = 0;
      for (const li of g.querySelectorAll('li')) { const ok = !t || li.dataset.find.includes(t); li.hidden = !ok; if (ok) n++; }
      g.hidden = !n; shown += n;
    }
    none.hidden = shown > 0;
  });
  root.replaceChildren(hero, h('div', { class: 'band' }, h('div', { class: 'deck-tools' }, find), none, groups));
}
// ---------------------------------------------------------------- one deck
export function renderDeck(root, deckId, modeIn) {
  const d = Object.hasOwn(DECKMAP, deckId) ? DECKMAP[deckId] : null;
  if (!d) { root.replaceChildren(h('div', { class: 'band' }, h('p', {}, 'That deck does not exist. '), h('a', { href: '#drills' }, 'Back to drills'))); return; }
  const modes = [];
  if (d.cards?.length) modes.push(['cards', 'Flashcards']);
  if (d.tables?.length) modes.push(['table', d.tables.length > 1 ? 'Fill the tables' : 'Fill the table']);
  if (d.matrix) modes.push(['grid', 'Fill the grid']);
  if (d.orders?.length) modes.push(['order', 'Put in order']);
  if (!d.cards?.length) modes.push(['cards', 'Flashcards']);
  modes.push(['ref', 'Cheat sheet']);
  const mode = modes.find((m) => m[0] === modeIn) ? modeIn : modes[0][0];
  const body = h('div', { class: 'deck-body' });
  const seg = h('div', { class: 'seg', role: 'tablist' }, modes.map(([k, t]) => h('button', { type: 'button', role: 'tab', 'data-k': k, onclick: () => show(k) }, t)));
  const s = deckStats(d.id);
  const show = (k) => {
    for (const b of seg.children) b.setAttribute('aria-selected', String(b.dataset.k === k));
    if (k === 'ref') body.replaceChildren(reference(d));
    else if (k === 'cards') flashSession(body, sessionCards([d.id]), { again: () => show('cards'), deckIds: [d.id] });
    else if (k === 'table') fillTables(body, d);
    else if (k === 'grid') fillMatrix(body, d);
    else fillOrders(body, d);
  };
  const objs = (d.obj || []).filter((o) => OBJ[o]);
  root.replaceChildren(h('section', { class: 'band deck' },
    h('div', { class: 'page-head' }, backLink('#drills', 'Drills'), h('span', { class: 'head-icon', html: icon(DOMAIN_ICON[d.domain], 40) }), h('h1', {}, d.title)),
    d.blurb ? h('p', { class: 'lede', html: md(d.blurb) }) : null,
    objs.length ? h('ul', { class: 'obj-list', 'aria-label': 'Exam topics' }, objs.map((o) => h('li', {}, h('a', { href: '#topics-' + o }, h('b', {}, o === 'F' ? 'Basics' : o), ' ', OBJ[o].t)))) : null,
    d.note ? h('p', { class: 'deck-note', html: md(d.note) }) : null,
    h('div', { class: 'figs dark' }, h('div', { class: 'fig-n' }, h('b', {}, String(s.mastered)), h('span', {}, `of ${s.total} cards mastered`)), h('div', { class: 'fig-n' }, h('b', {}, String(s.due)), h('span', {}, 'due now'))),
    seg, body));
  show(mode);
}
function sessionCards(decks) {
  const due = dueCards(Date.now(), decks);
  const fresh = shuffle(newCards(decks)).slice(0, Math.max(0, 20 - due.length));
  return [...due, ...fresh];
}
// ---------------------------------------------------------------- flashcards
function flashSession(root, cards, opt = {}) {
  let queue = cards.slice();
  let done = 0, right = 0;
  const total = queue.length;
  if (!queue.length) {
    const all = CARDS.filter((c) => !opt.deckIds || opt.deckIds.includes(c.deck));
    root.replaceChildren(h('div', { class: 'card-box empty' }, h('h3', {}, 'Nothing due right now'),
      h('p', {}, 'Every card here is scheduled for later. You can still practise them all; grading moves their next review date.'),
      h('button', { type: 'button', class: 'btn', onclick: () => flashSession(root, shuffle(all), opt) }, `Practise all ${all.length} cards`)));
    return;
  }
  const next = () => {
    if (!queue.length) {
      root.replaceChildren(h('div', { class: 'card-box empty' }, h('h3', {}, 'Session complete'),
        h('p', {}, `${done} cards reviewed, ${right} right first time.`),
        h('div', { class: 'row' }, opt.again ? h('button', { type: 'button', class: 'btn', onclick: opt.again }, 'Another session') : null, h('a', { class: 'btn ghost', href: '#drills' }, 'All decks'))));
      return;
    }
    const c = queue.shift();
    const st = stOf(c.id);
    // the card: its topic's device drawn in the corner, the question large in the middle
    const top = h('div', { class: 'card-top' },
      h('span', { class: 'card-icon', html: icon(DOMAIN_ICON[c.domain], 40) }),
      h('span', { class: 'card-deck' }, DECKMAP[c.deck].title, st ? null : h('span', { class: 'tag' }, 'New')),
      h('span', { class: 'card-left' }, `${queue.length + 1} to go`));
    const track = h('div', { class: 'card-track', 'aria-hidden': 'true' }, h('i', { style: { width: (100 * done) / Math.max(1, done + queue.length + 1) + '%' } }));
    const q = h('p', { class: 'card-q', html: md(c.q) });
    const ans = h('div', { class: 'card-a', hidden: true });
    const gradeRow = h('div', { class: 'grades', hidden: true });
    const box = h('div', { class: 'card-box flash' }, track, top, q);
    let firstTry = true;
    const finish = (g) => {
      grade(c.id, g);
      done++;
      if (g !== 'again' && firstTry) right++;
      if (g === 'again') queue.splice(Math.min(3, queue.length), 0, c);
      document.removeEventListener('keydown', keys);
      next();
    };
    const showGrades = (sug) => {
      gradeRow.replaceChildren(...['again', 'hard', 'good', 'easy'].map((g, i) => h('button', { type: 'button', class: 'grade g-' + g + (g === sug ? ' sug' : ''), onclick: () => finish(g) },
        h('strong', {}, GRADE_LABEL[g]), h('span', {}, nextLabel(c.id, g)), h('kbd', { title: `Key ${i + 1}` }, String(i + 1)))));
      gradeRow.hidden = false;
      const b = gradeRow.querySelector('.sug') || gradeRow.children[2];
      b.focus({ preventScroll: true });
      gradeRow.scrollIntoView({ block: 'nearest' });
    };
    const reveal = (ok) => {
      ans.replaceChildren(h('span', { class: 'k' }, ok === true ? 'Correct' : 'Answer'), h('strong', { html: md(c.a) }));
      ans.className = 'card-a' + (ok === true ? ' ok' : ok === false ? ' bad' : '');
      ans.hidden = false;
      showGrades(ok === false ? 'again' : 'good');
    };
    // typing only makes sense for short answers; long ones are self-graded
    if (typedOn() && c.a.length <= 40 && c.kind !== 'o') {
      const inp = h('input', { type: 'text', class: 'card-in', 'aria-label': 'Your answer', enterkeyhint: 'done', ...PLAIN });
      const f = h('form', { class: 'row' }, inp, h('button', { type: 'submit', class: 'btn' }, 'Check'), h('button', { type: 'button', class: 'btn ghost', onclick: () => { firstTry = false; f.hidden = true; reveal(null); } }, 'Show'));
      f.addEventListener('submit', (e) => { e.preventDefault(); const ok = answerOk(c, inp.value); if (!ok) firstTry = false; f.hidden = true; reveal(ok); });
      box.append(f, ans, gradeRow);
      root.replaceChildren(box);
      showTop(box);
      inp.focus({ preventScroll: true });
    } else {
      const b = h('button', { type: 'button', class: 'btn', onclick: () => { b.hidden = true; reveal(null); } }, 'Show answer');
      box.append(b, ans, gradeRow);
      root.replaceChildren(box);
      showTop(box);
      b.focus({ preventScroll: true });
    }
    function keys(e) {
      if (!root.isConnected) { document.removeEventListener('keydown', keys); return; }
      if (gradeRow.hidden || e.target.tagName === 'INPUT') return;
      const g = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' }[e.key];
      if (g) { e.preventDefault(); finish(g); }
    }
    document.addEventListener('keydown', keys);
    root._cleanup = () => document.removeEventListener('keydown', keys);
  };
  if (root._cleanup) root._cleanup();
  next();
  return total;
}
export function renderReview(root) {
  const cards = sessionCards(null);
  root.replaceChildren(h('section', { class: 'band deck' },
    h('div', { class: 'page-head' }, backLink('#drills', 'Drills'), h('h1', {}, 'Review')),
    h('p', { class: 'lede' }, 'Cards that are due, then up to 20 new ones. Grade honestly: Missed brings a card back in a minute, Easy pushes it furthest out.'),
    h('div', { class: 'deck-body', id: 'review-body' })));
  flashSession(root.querySelector('#review-body'), cards, { again: () => renderReview(root) });
}
// ---------------------------------------------------------------- fill the tables
// Short numeric answers are typed; descriptive columns are picked from a list of that column's values.
const typedCol = (T, c) => T.rows.every((r) => !r[c] || r[c] === '—' || (r[c].length <= 14 && /\d/.test(r[c])));
function fillTables(root, d) { const parts = d.tables.map((T) => tableDrill(d, T, d.tables.length > 1)); root.replaceChildren(...parts); }
function tableDrill(d, T, captioned) {
  const wrap = h('div', { class: 'tdrill' });
  const asks = asksOf(T);
  let order = T.rows.map((_, i) => i);
  const build = () => {
    const inputs = [];
    const tbl = h('table', { class: 'grid stack' },
      captioned ? h('caption', {}, T.name) : null,
      h('thead', {}, h('tr', {}, T.cols.map((c) => h('th', {}, c)))),
      h('tbody', {}, order.map((ri) => h('tr', {}, T.rows[ri].map((v, ci) => {
        if (!asks.includes(ci) || v === '—') return h('td', { class: ci === 0 ? 'rowh' : '' }, v);
        const label = `${T.rows[ri][0]}: ${T.cols[ci]}`;
        let inp;
        if (typedCol(T, ci)) inp = h('input', { type: 'text', class: 'cell-in', 'aria-label': label, ...PLAIN });
        else {
          const vals = [...new Set(T.rows.map((r) => r[ci]).filter((x) => x && x !== '—'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
          inp = h('select', { class: 'cell-sel', 'aria-label': label }, h('option', { value: '' }, 'Choose…'), vals.map((x) => h('option', { value: x }, x)));
        }
        inp._card = BYID[cellId(d, T, ri, ci)];
        inp._want = v;
        inputs.push(inp);
        return h('td', {}, inp, h('span', { class: 'cell-fb' }));
      })))));
    inputs.forEach((inp, k) => inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); (inputs[k + 1] || checkBtn).focus(); } }));
    const score = h('span', { class: 'score' });
    let graded = false;
    const checkBtn = h('button', { type: 'button', class: 'btn', onclick: () => {
      let ok = 0;
      for (const inp of inputs) {
        const c = inp._card;
        const good = inp.tagName === 'SELECT' ? inp.value === inp._want : !!(c && answerOk(c, inp.value));
        if (good) ok++;
        const td = inp.parentElement;
        td.classList.toggle('ok', good);
        td.classList.toggle('bad', !good);
        td.querySelector('.cell-fb').textContent = good ? '' : inp._want;
        if (!graded && c && inp.value.trim()) grade(c.id, good ? 'good' : 'again');
      }
      graded = true;
      score.textContent = `${ok} of ${inputs.length} correct`;
    } }, 'Check answers');
    const again = h('button', { type: 'button', class: 'btn ghost', onclick: () => { order = shuffle(order); build(); } }, 'Shuffle and retry');
    wrap.replaceChildren(h('div', { class: 'scroll' }, tbl), h('div', { class: 'row' }, checkBtn, again, score));
  };
  build();
  return wrap;
}
// ---------------------------------------------------------------- grid
function fillMatrix(root, d) {
  const M = d.matrix;
  const sels = [];
  const tbl = h('table', { class: 'grid matrix' },
    h('thead', {}, h('tr', {}, h('th', {}, ''), M.cols.map((c) => h('th', {}, c)))),
    h('tbody', {}, M.rows.map((r, i) => h('tr', {}, h('th', { class: 'rowh' }, r), M.cols.map((c, j) => {
      const sel = h('select', { 'aria-label': `${r} with ${c}` }, h('option', { value: '' }, '?'), M.options.map((o) => h('option', { value: o }, o)));
      sel._i = i; sel._j = j;
      sels.push(sel);
      return h('td', {}, sel, h('span', { class: 'cell-fb' }));
    })))));
  const score = h('span', { class: 'score' });
  let graded = false;
  const check = h('button', { type: 'button', class: 'btn', onclick: () => {
    let ok = 0;
    for (const s of sels) {
      const want = M.cells[s._i][s._j];
      const good = s.value === want;
      if (good) ok++;
      s.parentElement.classList.toggle('ok', good);
      s.parentElement.classList.toggle('bad', !good);
      s.parentElement.querySelector('.cell-fb').textContent = good ? '' : want;
      const id = pairId(d, s._i, s._j);
      if (!graded && s.value && BYID[id]) grade(id, good ? 'good' : 'again');
    }
    graded = true;
    score.textContent = `${ok} of ${sels.length} correct`;
  } }, 'Check answers');
  root.replaceChildren(h('h3', { class: 'drill-name' }, M.name), h('p', { class: 'muted' }, 'Each cell is the result of the row’s setting on one side and the column’s setting on the other.'), h('div', { class: 'scroll' }, tbl),
    h('div', { class: 'row' }, check, h('button', { type: 'button', class: 'btn ghost', onclick: () => fillMatrix(root, d) }, 'Clear'), score));
}
// ---------------------------------------------------------------- ordering
function fillOrders(root, d) { root.replaceChildren(...d.orders.map((o) => orderDrill(d, o))); }
function orderDrill(d, o) {
  const wrap = h('div', { class: 'odrill' });
  const build = () => {
    const items = o.items;
    const pool = shuffle(items.map((t, i) => ({ t, i })));
    let pos = 0, miss = 0;
    const placed = h('ol', { class: 'placed' });
    const msg = h('p', { class: 'muted' }, 'Tap the items in order, first to last.');
    const chips = h('div', { class: 'pool' }, pool.map((x) => {
      const b = h('button', { type: 'button', class: 'chip-btn big', onclick: () => {
        if (x.i === pos) {
          b.disabled = true; b.classList.add('used');
          placed.append(h('li', {}, x.t));
          pos++;
          if (pos === items.length) {
            msg.textContent = miss ? `Done, with ${miss} wrong ${miss === 1 ? 'tap' : 'taps'}.` : 'Perfect order.';
            grade(orderId(d, o), miss ? 'again' : 'good');
          }
        } else { miss++; b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake'); }
      } }, x.t);
      return b;
    }));
    wrap.replaceChildren(h('h3', { class: 'drill-name' }, o.name), msg, chips, placed, h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: build }, 'Start over')));
  };
  build();
  return wrap;
}
// ---------------------------------------------------------------- cheat sheet
function refTable(T) {
  const head = h('thead', {}, h('tr', {}, T.cols.map((c) => h('th', {}, c))));
  const body = h('tbody', {}, T.rows.map((r) => h('tr', {}, r.map((v, i) => h('td', { class: i === 0 ? 'rowh' : '' }, v)))));
  return h('div', { class: 'scroll' }, h('table', { class: 'grid stack ref' }, head, body));
}
function refMatrix(M) {
  const head = h('thead', {}, h('tr', {}, h('th', {}, ''), M.cols.map((c) => h('th', {}, c))));
  const cell = (v) => h('td', { class: 'v-' + v.toLowerCase().replace(/\W+/g, '-') }, v);
  const body = h('tbody', {}, M.rows.map((r, i) => h('tr', {}, h('th', { class: 'rowh' }, r), M.cols.map((_, j) => cell(M.cells[i][j])))));
  return h('div', { class: 'scroll' }, h('table', { class: 'grid matrix ref' }, head, body));
}
function reference(d) {
  const parts = [];
  const part = (title, ...kids) => parts.push(h('div', { class: 'ref-part' }, title ? h('h3', {}, title) : null, ...kids));
  for (const o of d.orders || []) part(o.name, h('ol', { class: 'placed ref' }, o.items.map((t) => h('li', {}, t))));
  for (const T of d.tables || []) part(T.name, refTable(T));
  if (d.matrix) part(d.matrix.name, refMatrix(d.matrix));
  if (d.cards?.length) {
    const qa = h('table', { class: 'grid stack ref qa' }, h('thead', {}, h('tr', {}, h('th', {}, 'Question'), h('th', {}, 'Answer'))),
      h('tbody', {}, d.cards.map((c) => h('tr', {}, h('td', { html: md(c.q) }), h('td', { html: md(c.a) })))));
    part(parts.length ? 'Questions' : null, qa);
  }
  return h('div', { class: 'refs' }, parts);
}
// ---------------------------------------------------------------- speed round
export function renderSpeed(root) {
  let doms = [1, 2, 3, 4, 5, 6];
  const pick = h('div', { class: 'chips' });
  const drawPick = () => pick.replaceChildren(...[1, 2, 3, 4, 5, 6].map((d) => h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(doms.includes(d)), onclick: () => { doms = doms.includes(d) ? doms.filter((x) => x !== d) : [...doms, d]; if (!doms.length) doms = [d]; drawPick(); } }, DOMAINS[d])));
  drawPick();
  const stage = h('div', { class: 'speed' });
  const best = store.data.progress.drills.speedBest || 0;
  stage.replaceChildren(h('p', {}, 'Sixty seconds, four choices per question. A right answer scores a point; a wrong one costs nothing but time.'), pick,
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => run() }, 'Start the round'), best ? h('span', { class: 'muted' }, `Best so far: ${best}`) : null));
  root.replaceChildren(h('section', { class: 'band deck' }, h('div', { class: 'page-head' }, backLink('#drills', 'Drills'), h('h1', {}, 'Speed round')), stage));
  function run() {
    // order and grid cards have too few distinct answers for four choices
    const pool = CARDS.filter((c) => doms.includes(c.domain) && c.a.length <= 70 && (c.kind === 't' || c.kind === 'c'));
    let score = 0, asked = 0;
    const misses = [];
    const end = Date.now() + 60000;
    const clock = h('span', { class: 'clock' });
    const scoreEl = h('span', { class: 'score' });
    const qa = h('div', { class: 'card-box flash' });
    stage.replaceChildren(h('div', { class: 'speed-bar' }, clock, scoreEl), qa);
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      clock.textContent = `${left} s`;
      if (!stage.isConnected) clearInterval(timer);
      if (left <= 0) { clearInterval(timer); finish(); }
    }, 200);
    const ask = () => {
      if (Date.now() >= end) return;
      const c = pool[Math.floor(Math.random() * pool.length)];
      // distractors: the same column of the same table first, then the same deck, then the same domain
      const alike = (x) => (c.kind === 't' ? x.kind === 't' && x.tab === c.tab && x.col === c.col : x.kind === 'c');
      const others = [];
      const add = (list) => { for (const x of shuffle(list)) { if (others.length >= 3) break; if (x.a !== c.a && !others.includes(x.a)) others.push(x.a); } };
      add(pool.filter((x) => x.deck === c.deck && alike(x)));
      if (others.length < 3) add(pool.filter((x) => x.deck === c.deck));
      if (others.length < 3) add(pool.filter((x) => x.domain === c.domain && x.kind === c.kind));
      const opts = shuffle([c.a, ...others]);
      scoreEl.textContent = `${score} right`;
      qa.replaceChildren(h('p', { class: 'card-q', html: md(c.q) }), h('div', { class: 'opts' }, opts.map((o) => h('button', { type: 'button', class: 'opt', 'data-right': o === c.a ? '1' : null, html: md(o), onclick: (e) => {
        asked++;
        const ok = o === c.a;
        if (ok) score++; else misses.push(c);
        e.currentTarget.classList.add(ok ? 'right' : 'wrong');
        setTimeout(ask, ok ? 250 : 900);
        if (!ok) qa.querySelector('.opt[data-right]').classList.add('right');
        for (const b of qa.querySelectorAll('.opt')) b.disabled = true;
      } }))));
    };
    const finish = () => {
      const P = store.data.progress;
      const prev = P.drills.speedBest || 0;
      if (score > prev) { P.drills.speedBest = score; store.set('progress', P); }
      stage.replaceChildren(h('div', { class: 'card-box empty' }, h('h3', {}, `${score} right out of ${asked}`),
        h('p', {}, score > prev ? 'A new best.' : `Best: ${Math.max(prev, score)}.`),
        misses.length ? h('div', {}, h('h4', {}, 'Missed'), h('ul', { class: 'misses' }, misses.map((c) => h('li', {}, h('span', { html: md(c.q) }), ' ', h('strong', { html: md(c.a) }))))) : null,
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => run() }, 'Go again'), h('a', { class: 'btn ghost', href: '#drills' }, 'All decks'))));
    };
    ask();
  }
}
