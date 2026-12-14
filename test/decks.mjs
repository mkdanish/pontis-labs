// Integrity checks for the study content: decks, cards, objectives, exam questions and the legacy id map.
import { DECKS, allCards, asksOf, answerOk, tableQ } from '../src/study/decks.js';
import { OBJECTIVES, OBJ, LAB_OBJ } from '../src/study/blueprint.js';
import LEGACY from '../src/study/legacy.js';
import LEGACY2 from '../src/study/legacy2.js';
import LEGACY3 from '../src/study/legacy3.js';
import B1 from '../src/exam/bank1.js';
import B2 from '../src/exam/bank2.js';
import B3 from '../src/exam/bank3.js';
import B4 from '../src/exam/bank4.js';
import { LABS } from '../src/labs/index.js';
const errs = [];
const fail = (m) => errs.push(m);
const cards = allCards();
const ids = new Set();
for (const c of cards) { if (ids.has(c.id)) fail('duplicate card id ' + c.id); ids.add(c.id); if (!c.q || !c.a) fail('empty card ' + c.id); }
// every card asks a full question (no bare terms such as "HSRP" or "1000BASE-T — Speed?")
for (const c of cards) if (!/\?$/.test(String(c.q).trim()) || /\{\w+\}/.test(c.q) || / — [^?]*\?$/.test(c.q)) fail(`card ${c.id} is not a full question: ${c.q}`);
const deckIds = new Set();
for (const d of DECKS) {
  if (deckIds.has(d.id)) fail('duplicate deck ' + d.id);
  deckIds.add(d.id);
  if (!d.title || !d.domain || !d.blurb) fail('deck missing title/domain/blurb ' + d.id);
  if (!Array.isArray(d.obj)) fail('deck without obj array ' + d.id);
  for (const o of d.obj || []) if (!OBJ[o]) fail(`${d.id}: unknown objective ${o}`);
  // the first objective sets where the deck is listed, so it must belong to the deck's domain
  if ((d.obj || []).length && d.obj[0] !== 'F' && OBJ[d.obj[0]] && OBJ[d.obj[0]].d !== d.domain) fail(`${d.id}: first objective ${d.obj[0]} is not in domain ${d.domain}`);
  if (!(d.obj || []).length && !d.id.startsWith('acr-')) fail('deck with no objective ' + d.id);
  for (const T of d.tables || []) {
    if (!T.name) fail(d.id + ': table without name');
    for (const c of asksOf(T)) if (c < 1 || c >= T.cols.length) fail(`${d.id}/${T.name}: bad ask ${c}`);
    T.rows.forEach((r, i) => { for (const c of asksOf(T)) if (r[c] && r[c] !== '—' && !tableQ(T, i, c)) fail(`${d.id}/${T.name}: no question for row ${i} column ${c}`); });
    if (T.qr && T.qr.length !== T.rows.length) fail(`${d.id}/${T.name}: qr has ${T.qr.length} names for ${T.rows.length} rows`);
    if (T.rq && T.rq.length !== T.rows.length) fail(`${d.id}/${T.name}: rq has ${T.rq.length} questions for ${T.rows.length} rows`);
    T.rows.forEach((r, i) => { if (r.length !== T.cols.length) fail(`${d.id}/${T.name}: row ${i} has ${r.length} cells for ${T.cols.length} columns`); if (r.some((v) => v === '' || v == null)) fail(`${d.id}/${T.name}: empty cell in row ${i}`); });
    const heads = T.rows.map((r) => r[0]);
    if (new Set(heads).size !== heads.length) fail(`${d.id}/${T.name}: duplicate row names`);
  }
  if (d.matrix) {
    const M = d.matrix;
    if (M.rows.length !== M.cols.length || M.cells.length !== M.rows.length) fail(d.id + ': matrix not square');
    M.cells.forEach((r, i) => r.forEach((v, j) => { if (!M.options.includes(v)) fail(`${d.id}: matrix value ${v}`); if (M.cells[j][i] !== v) fail(`${d.id}: matrix not symmetric at ${i},${j}`); }));
  }
  for (const o of d.orders || []) if (!o.name || !o.q || o.items.length < 2) fail(d.id + ': bad order (needs name, q and items)');
  if (d.matrix && !d.matrix.q) fail(d.id + ': matrix without a question');
  // every typed alternative must actually be accepted
  for (const c of d.cards || []) for (const a of c.alt || []) if (!answerOk({ a: c.a, alt: c.alt }, a)) fail(`${d.id}: alt not accepted: ${a}`);
}
// each objective has study material
for (const o of OBJECTIVES) if (!DECKS.some((d) => (d.obj || []).includes(o.id))) fail('objective without a deck ' + o.id);
// exam questions
const BANK = [...B1, ...B2, ...B3, ...B4];
const qids = new Set();
const per = {};
for (const q of BANK) {
  if (qids.has(q.id)) fail('duplicate question ' + q.id);
  qids.add(q.id);
  if (!OBJ[q.obj]) fail(`question ${q.id}: unknown objective ${q.obj}`);
  else if (OBJ[q.obj].d !== q.d) fail(`question ${q.id}: objective ${q.obj} is not in domain ${q.d}`);
  per[q.obj] = (per[q.obj] || 0) + 1;
  if (q.type === 'single' && !(q.answer >= 0 && q.answer < q.options.length)) fail('bad answer index ' + q.id);
  if (q.type === 'multi' && !(Array.isArray(q.answer) && q.answer.every((i) => i >= 0 && i < q.options.length))) fail('bad multi answer ' + q.id);
  if (q.type === 'match' && q.left.length !== q.right.length) fail('bad match ' + q.id);
  if (!q.why) fail('question without explanation ' + q.id);
}
for (const o of OBJECTIVES) if (o.id !== 'F' && (per[o.id] || 0) < 3) fail(`objective ${o.id} has only ${per[o.id] || 0} questions`);
// labs map to real objectives, and every lab is mapped
for (const [lab, objs] of Object.entries(LAB_OBJ)) { if (!LABS.some((l) => l.id === lab)) fail('LAB_OBJ names unknown lab ' + lab); for (const o of objs) if (!OBJ[o]) fail(`lab ${lab}: unknown objective ${o}`); }
for (const l of LABS) if (!LAB_OBJ[l.id]) fail('lab without objectives ' + l.id);
// legacy ids point at real cards (directly, or through the ids of the question rewrite)
// a card whose question was rewritten more than once is followed forward through each map, as srs.js does backwards
const FORWARD = { ...LEGACY2, ...LEGACY3 };
const resolves = (n) => { for (let k = n, i = 0; k && i < 4; k = FORWARD[k], i++) if (ids.has(k)) return true; return false; };
for (const [o, n] of Object.entries(LEGACY3)) if (!ids.has(n)) fail(`legacy3 ${o} -> missing ${n}`);
for (const [o, n] of Object.entries(LEGACY2)) if (!resolves(n)) fail(`legacy2 ${o} -> ${n}, which leads nowhere`);
for (const [o, n] of Object.entries(LEGACY)) if (!resolves(n)) fail(`legacy ${o} -> ${n}, which leads nowhere`);
console.log(`${DECKS.length} decks, ${cards.length} cards, ${BANK.length} questions, ${Object.keys(LEGACY).length} + ${Object.keys(LEGACY2).length} + ${Object.keys(LEGACY3).length} legacy ids`);
if (errs.length) { console.log(errs.join('\n')); process.exit(1); }
console.log('content OK');
