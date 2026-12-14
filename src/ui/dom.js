// Small DOM helpers.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Creates an element: h('a', { href: '#labs', class: 'btn' }, 'Labs'). `text` sets the text, `html` sets markup
// (only for our own content), `on...` adds an event listener, and children can be text, elements or arrays.
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) { if (kid == null || kid === false) continue; el.append(kid instanceof Node ? kid : document.createTextNode(String(kid))); }
  return el;
}
// Inline markdown for authored text: `code`, **bold**, *em*. Input is our own content; still escaped first.
// A very long word (an IPv6 address, a URL) may wrap after its punctuation where a line is too short for it.
export function md(s) {
  return esc(s)
    .replace(/[^\s`*]{22,}/g, (w) => w.replace(/([:/.,-])(?=[^\s:/.,-])/g, '$1<wbr>'))
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
}
// a function that runs fn once calls have stopped for ms milliseconds; .flush() runs it now
export function debounce(fn, ms) {
  let t = null;
  const f = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  f.flush = (...a) => { clearTimeout(t); fn(...a); };
  return f;
}
export const shuffle = (a, r = Math.random) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// attributes for an answer box: a phone keyboard must not capitalise, correct or suggest what is typed
export const PLAIN = { autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false' };
// A phone (a touch screen under 600 px on its short side, held either way) gets the study version: drills, subnetting
// and practice questions. The labs and the exam simulation need a keyboard and a large screen, so they are left out.
// app.css lays the study version out under the same media query.
export const PHONE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (max-device-width: 599px), (pointer: coarse) and (max-device-height: 599px)').matches;
// When a new card or problem replaces the last one, bring it on screen. A phone shows all of it (its top, when it is
// taller than the screen); a larger screen moves only when the top of the new one has scrolled out of sight.
export const showTop = (el) => { if (PHONE) el.scrollIntoView({ block: 'nearest' }); else if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' }); };
export const DOMAINS = { 1: 'Network Fundamentals', 2: 'Network Access', 3: 'IP Connectivity', 4: 'IP Services', 5: 'Security Fundamentals', 6: 'Automation & Programmability' };
export const WEIGHTS = { 1: 20, 2: 20, 3: 25, 4: 10, 5: 15, 6: 10 };
// copies text to the clipboard and says so on the button
export function copyText(text, btn) {
  const done = (ok) => { if (!btn) return; const t = btn.textContent; btn.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(() => { btn.textContent = t; }, 1400); };
  try { navigator.clipboard.writeText(text).then(() => done(true), () => done(false)); } catch (e) { done(false); }
}
