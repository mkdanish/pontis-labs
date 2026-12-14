// Spaced repetition (Leitner boxes) over the drill cards.
import { store } from './store.js';
import { DECKS, allCards } from '../study/decks.js';
import LEGACY from '../study/legacy.js';
import LEGACY2 from '../study/legacy2.js';
import LEGACY3 from '../study/legacy3.js';
const DAY = 86400000;
export const IV = [0, 1, 3, 7, 16, 35, 80]; // days per box
export const CARDS = allCards().filter((c) => c.a && c.a !== '—');
export const BYID = Object.fromEntries(CARDS.map((c) => [c.id, c]));
export const DECKMAP = Object.fromEntries(DECKS.map((d) => [d.id, d]));
// progress saved under a card's earlier id still counts for the new card: the decks were rebuilt (legacy.js) and
// later the card questions rewritten (legacy2.js), so an id is followed back through both
const OLD = {};
for (const L of [LEGACY, LEGACY2, LEGACY3]) for (const [o, n] of Object.entries(L)) if (!OLD[n]) OLD[n] = o;
export const stOf = (id) => { const C = store.data.srs.cards; for (let k = id, i = 0; k && i < 4; k = OLD[k], i++) if (C[k]) return C[k]; return null; };
const isDue = (st, now = Date.now()) => !!st && st.due <= now;
export const mastered = (st) => !!st && st.s >= 3;
// Records how well a card was remembered and when to show it next. Missed ('again') sends the card back to the first
// box, Shaky ('hard') keeps its box, Got it ('good') and Easy move it up one or two boxes; each box waits longer (IV).
export function grade(id, g, now = Date.now()) {
  const S = store.data.srs;
  const st = { s: 0, n: 0, lapse: 0, ...(stOf(id) || {}) };
  if (g === 'again') { if (st.s > 0) st.lapse++; st.s = 0; st.due = now + 60000; }
  else if (g === 'hard') { st.s = Math.max(1, st.s); st.due = now + Math.max(0.5, IV[st.s] / 2) * DAY; }
  else if (g === 'good') { st.s = Math.min(6, st.s + 1); st.due = now + IV[st.s] * DAY; }
  else { st.s = Math.min(6, st.s + 2); st.due = now + IV[st.s] * DAY; }
  st.n++;
  st.at = now;
  S.cards[id] = st;
  store.set('srs', S);
  return st;
}
export const nextLabel = (id, g) => {
  const st = stOf(id) || { s: 0 };
  if (g === 'again') return '1 min';
  const s = g === 'hard' ? Math.max(1, st.s) : g === 'good' ? Math.min(6, st.s + 1) : Math.min(6, st.s + 2);
  const d = g === 'hard' ? Math.max(0.5, IV[s] / 2) : IV[s];
  return d < 1 ? '12 h' : d === 1 ? '1 day' : `${d} days`;
};
// cards mastered, due and seen in a deck
export function deckStats(deckId, now = Date.now()) {
  const cs = CARDS.filter((c) => c.deck === deckId);
  let m = 0, due = 0, seen = 0;
  for (const c of cs) { const st = stOf(c.id); if (st) { seen++; if (mastered(st)) m++; if (isDue(st, now)) due++; } }
  return { total: cs.length, mastered: m, due, seen };
}
// the cards due for review, most overdue first
export function dueCards(now = Date.now(), decks = null) {
  return CARDS.filter((c) => (!decks || decks.includes(c.deck)) && isDue(stOf(c.id), now))
    .sort((a, b) => stOf(a.id).due - stOf(b.id).due);
}
// the cards never studied
export function newCards(decks = null) { return CARDS.filter((c) => (!decks || decks.includes(c.deck)) && !stOf(c.id)); }
// the cards mastered in an exam domain
export function domainMastery(d) {
  const cs = CARDS.filter((c) => c.domain === d);
  return { total: cs.length, mastered: cs.filter((c) => mastered(stOf(c.id))).length };
}
