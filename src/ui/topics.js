// Exam topics: Cisco's v1.1 topic list, with the decks, labs and questions that practise each topic and how far you are.
import { h, DOMAINS, WEIGHTS, PHONE } from './dom.js';
import { store } from './store.js';
import { OBJECTIVES, LAB_OBJ, EXAM } from '../study/blueprint.js';
import { DECKS } from '../study/decks.js';
import { CARDS, stOf, mastered } from './srs.js';
import { BANK } from './exam.js';
import { labStatus, statusLight } from './labslist.js';
const EXTRA = { '1.6': [['#subnetting', 'Subnetting trainer']], '1.7': [['#subnetting', 'Subnetting trainer']] };
const pctOf = (a, b) => (b ? Math.round((100 * a) / b) : 0);
// everything that practises one objective, plus progress on it
function topicInfo(id, labs) {
  const decks = DECKS.filter((d) => (d.obj || []).includes(id));
  const ids = new Set(decks.map((d) => d.id));
  const cards = CARDS.filter((c) => ids.has(c.deck));
  const cm = cards.filter((c) => mastered(stOf(c.id))).length;
  const seen = cards.filter((c) => stOf(c.id)).length;
  const L = labs.filter((l) => (LAB_OBJ[l.id] || []).includes(id));
  const ls = L.map((l) => ({ lab: l, ...labStatus(l) }));
  const qs = BANK.filter((q) => q.obj === id);
  const E = store.data.exams.q || {};
  let qn = 0, qok = 0, qseen = 0;
  for (const q of qs) { const s = E[q.id]; if (s && s.n) { qseen++; qn += s.n; qok += s.ok; } }
  return { decks, cards: cards.length, cm, seen, labs: ls, labsDone: ls.filter((x) => x.st === 'done').length, qs, qseen, qacc: qn ? pctOf(qok, qn) : null };
}
export function renderTopics(root, labs, focus) {
  const infos = Object.fromEntries(OBJECTIVES.map((o) => [o.id, topicInfo(o.id, labs)]));
  const real = OBJECTIVES.filter((o) => o.id !== 'F');
  const started = real.filter((o) => { const t = infos[o.id]; return t.seen || t.qseen || t.labs.some((x) => x.st !== 'new'); }).length;
  const allCards = CARDS.length, allM = CARDS.filter((c) => mastered(stOf(c.id))).length;
  const hero = h('section', { class: 'field' }, h('div', { class: 'band hero' }, h('div', { class: 'hero-text' }, h('h1', {}, 'Exam topics'),
    h('p', { class: 'lede' }, `Cisco’s CCNA ${EXAM.code} ${EXAM.version} topic list, and everything in this trainer that practises each topic. ${EXAM.version} is the exam until 2 February 2027; ${EXAM.next}.`),
    h('div', { class: 'figs' },
      h('div', { class: 'fig-n' }, h('b', {}, String(started)), h('span', {}, `of ${real.length} topics started`)),
      h('div', { class: 'fig-n' }, h('b', {}, `${pctOf(allM, allCards)}%`), h('span', {}, 'of flashcards mastered')),
      h('div', { class: 'fig-n' }, h('b', {}, String(BANK.length)), h('span', {}, 'practice questions')))),
    h('div', { class: 'bp-box' }, h('h2', {}, 'Jump to a domain'), h('ol', { class: 'dom-jump' }, [1, 2, 3, 4, 5, 6].map((d) => h('li', {}, h('a', { href: '#topics-d' + d }, `${d}. ${DOMAINS[d]}`), h('span', { class: 'num' }, `${WEIGHTS[d]}%`)))))));
  const sections = [1, 2, 3, 4, 5, 6].map((d) => {
    const objs = OBJECTIVES.filter((o) => o.d === d);
    const wide = DECKS.filter((x) => x.domain === d && !(x.obj || []).length);
    return h('section', { class: 'topic-dom', id: 'topics-d' + d },
      h('div', { class: 'td-head' }, h('h2', {}, `${d}. ${DOMAINS[d]}`), h('span', { class: 'td-w' }, `${WEIGHTS[d]}% of the exam`)),
      h('ol', { class: 'topics' }, objs.map((o) => topicRow(o, infos[o.id]))),
      wide.length ? h('p', { class: 'td-wide' }, 'Across the whole domain: ', wide.flatMap((x, i) => [i ? ', ' : '', h('a', { href: '#deck-' + x.id }, x.title)])) : null);
  });
  root.replaceChildren(hero, h('div', { class: 'band' }, sections));
  if (focus) {
    const el = document.getElementById(focus.startsWith('d') ? 'topics-' + focus : 'topic-' + focus);
    if (el) { el.classList.add('focus'); requestAnimationFrame(() => el.scrollIntoView({ block: 'start' })); }
  }
}
function topicRow(o, t) {
  const cardPct = pctOf(t.cm, t.cards);
  const links = (k, items) => h('div', { class: 't-col' }, h('span', { class: 't-k' }, k), items.length ? h('ul', {}, items) : h('span', { class: 'muted' }, 'None'));
  const deckItems = t.decks.map((d) => h('li', {}, h('a', { href: '#deck-' + d.id }, d.title)));
  for (const [href, label] of EXTRA[o.id] || []) deckItems.push(h('li', {}, h('a', { href }, label)));
  const labItems = t.labs.map((x) => h('li', { class: 'st-' + x.st }, statusLight(x.st), h('a', { href: '#lab-' + x.lab.id }, x.lab.title)));
  const qText = t.qs.length ? `${t.qs.length} question${t.qs.length === 1 ? '' : 's'}${t.qacc != null ? `, ${t.qacc}% right so far` : ''}` : null;
  return h('li', { class: 'topic', id: 'topic-' + o.id },
    h('div', { class: 't-head' }, h('span', { class: 't-num' }, o.id === 'F' ? 'Basics' : o.id), h('div', { class: 't-title' }, h('h3', {}, o.t),
      o.sub ? h('p', { class: 't-sub' }, o.sub.join(', ')) : null, o.note ? h('p', { class: 't-sub' }, o.note) : null),
      h('div', { class: 't-prog', title: `${t.cm} of ${t.cards} cards mastered` }, h('span', { class: 'meter small' + (cardPct >= 80 ? ' good' : '') }, h('i', { style: { width: cardPct + '%' } })), h('span', { class: 'pct' }, `${cardPct}%`))),
    h('div', { class: 't-links' },
      links('Decks', deckItems),
      PHONE ? null : links('Labs', labItems),
      h('div', { class: 't-col' }, h('span', { class: 't-k' }, 'Questions'), qText ? h('p', {}, qText, ' ', h('a', { class: 'quiz', href: '#quiz-' + o.id }, 'Quiz me')) : h('span', { class: 'muted' }, 'None'))));
}
