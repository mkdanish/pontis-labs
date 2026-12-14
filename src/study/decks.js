// Memorisation decks, one file per exam domain. A deck can hold any mix of:
//   tables  [{ name, cols, ask, rows, flip? }]  fill-in grids (ask = quizzed columns; flip = cards show the value and ask for the row name)
//   matrix  { name, rows, cols, options, cells } pick the outcome of each pairing (symmetric)
//   orders  [{ name, items }]                    put a sequence in order
//   cards   [{ q, a, alt? }]                      question and answer
// Every deck names the CCNA v1.1 objectives it serves in `obj` (see blueprint.js); `note` flags material outside the topic list.
import D1 from './d1.js';
import D2 from './d2.js';
import D3 from './d3.js';
import D4 from './d4.js';
import D5 from './d5.js';
import D6 from './d6.js';
export const DECKS = [...D1, ...D2, ...D3, ...D4, ...D5, ...D6];
// Card ids hash the card's content, so reordering or adding cards never moves progress onto the wrong card.
const fnv = (s) => { let h = 0x811c9dc5; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
const key = (s) => String(s).replace(/\s+/g, ' ').trim();
export const asksOf = (T) => (Array.isArray(T.ask) ? T.ask : [T.ask]);
export const cellId = (d, T, ri, ci) => `${d.id}:t${fnv(key(T.name) + '|' + key(T.rows[ri][0]) + '|' + key(T.cols[ci]))}`;
export const pairId = (d, i, j) => `${d.id}:m${fnv(key(d.matrix.rows[Math.min(i, j)]) + '|' + key(d.matrix.cols[Math.max(i, j)]))}`;
export const orderId = (d, o) => `${d.id}:o${fnv(key(o.name))}`;
const cardId = (d, c) => `${d.id}:c${fnv(key(c.q))}`;
// Card questions are full sentences. A table gives a question per quizzed column in `q` ({r} is the row's name, or
// its entry in `qr`; {rl} the same with a lower-case first letter; {v} the value a flip card shows), or a question per
// row in `rq` (a string, with {x} for the column heading, or { column: question }). Matrices and orders have a `q`
// ({a} and {b} are the pair, {al} and {bl} in lower case).
const lc1 = (s) => String(s).replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase());
const fill = (t, o) => t.replace(/\{(\w+)\}/g, (m, k) => (o[k] != null ? o[k] : m));
// one cell of a table drill as a question
export function tableQ(T, i, c) {
  const r = T.rows[i];
  const rq = T.rq && T.rq[i];
  if (rq) return typeof rq === 'string' ? fill(rq, { x: T.cols[c] }) : rq[c] || null;
  const t = T.q && T.q[c];
  if (!t) return null;
  const name = (T.qr && T.qr[i]) || r[0];
  return fill(t, { r: name, rl: lc1(name), v: r[c], x: T.cols[c] });
}
// Flashcards generated from every deck (each quizzed table cell becomes a card).
export function allCards() {
  const out = [];
  for (const d of DECKS) {
    const base = { deck: d.id, domain: d.domain };
    for (const T of d.tables || []) {
      T.rows.forEach((r, i) => {
        for (const c of asksOf(T)) {
          if (!r[c] || r[c] === '—') continue;
          const q = tableQ(T, i, c);
          const card = T.flip
            ? { q: q || `${T.name}: ${r[c]} — ${T.cols[0]}?`, a: r[0] }
            : { q: q || `${T.name}: ${r[0]} — ${T.cols[c]}?`, a: r[c] };
          out.push({ id: cellId(d, T, i, c), ...base, kind: 't', tab: T.name, col: c, ...card });
        }
      });
    }
    if (d.matrix) {
      const m = d.matrix;
      m.rows.forEach((r, i) => m.cols.forEach((col, j) => {
        if (j < i) return;
        const q = m.q ? fill(m.q, { a: r, b: col, al: lc1(r), bl: lc1(col) }) : `${m.name}: ${r} + ${col}?`;
        out.push({ id: pairId(d, i, j), ...base, kind: 'm', q, a: m.cells[i][j] });
      }));
    }
    for (const o of d.orders || []) out.push({ id: orderId(d, o), ...base, kind: 'o', q: o.q || `${o.name}: in order?`, a: o.items.join(' → ') });
    for (const c of d.cards || []) out.push({ id: cardId(d, c), ...base, kind: 'c', q: c.q, a: c.a, alt: c.alt });
  }
  return out;
}
const norm = (s) => String(s || '').toLowerCase().replace(/[–—−]/g, '-').replace(/[`’']/g, '').replace(/[^a-z0-9.:/+*^-]+/g, ' ').trim();
// whether a typed flashcard answer is right: case, a leading article and the explanation in brackets do not matter
export function answerOk(card, typed) {
  const art = (x) => x.replace(/^(the|a|an) /, '');
  const t = art(norm(typed));
  if (!t) return false;
  const opts = [card.a, ...(card.alt || [])].map((x) => art(norm(x)));
  // also accept the answer without its explanation in brackets: "Router (one collision domain…)" → "router"
  const bare = art(norm(String(card.a).replace(/\s*\([^)]*\)/g, '')));
  if (opts.includes(t) || t === bare) return true;
  // accept the leading number for answers like "15 seconds", "110", "TCP 22"
  const first = norm(card.a).split(' ')[0];
  return /^[0-9.]+$/.test(first) && t === first;
}
