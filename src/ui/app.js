// App shell: routes, header state and where the page says progress is saved.
import { LABS } from '../labs/index.js';
import { store } from './store.js';
import { PHONE } from './dom.js';
import { LabView } from './labview.js';
import { renderLabs } from './labslist.js';
import { renderDrills, renderDeck, renderReview, renderSpeed } from './drills.js';
import { renderSubnetting } from './subnetting.js';
import { renderExam, startTopicQuiz, leaveExam } from './exam.js';
import { renderTopics } from './topics.js';
import { renderProgress } from './progress.js';
const view = document.getElementById('view');
const saveEl = document.getElementById('save');
let lab = null;
let name = '';
// the navigation tab a page belongs to
function tabFor(r) {
  if (!r || r.startsWith('lab')) return PHONE ? 'drills' : 'labs';
  if (r === 'drills' || r.startsWith('deck-') || r === 'review' || r === 'speed') return 'drills';
  if (r.startsWith('topics')) return 'topics';
  if (r.startsWith('quiz-')) return 'exam';
  return r;
}
// shows the page named in the address: #labs, #lab-vlans, #exam...
function route() {
  // a malformed %-escape in a hand-typed address would throw: fall back to the raw text
  let r = location.hash.slice(1);
  try { r = decodeURIComponent(r); } catch (e) { /* keep the raw text */ }
  if (lab) { lab.destroy(); lab = null; }
  leaveExam();
  // a phone has no labs: the drills are its start page
  if (PHONE && (!r || r.startsWith('lab'))) r = 'drills';
  name = r;
  const tab = tabFor(r);
  for (const a of document.querySelectorAll('.tabs a')) { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  view.classList.toggle('wide', !r || r.startsWith('lab-'));
  document.body.classList.toggle('app', !r || r.startsWith('lab-'));
  if (!r || r.startsWith('lab-')) {
    const id = r.slice(4);
    const P = store.data.progress;
    const L = LABS.find((l) => l.id === id) || LABS.find((l) => l.id === P.lastLab) || LABS[0];
    lab = new LabView(L, { labs: LABS });
    lab.mount(view);
    document.title = `${L.title}: Pontis Labs`;
    window.scrollTo(0, 0);
    return;
  }
  document.title = 'Pontis Labs';
  // start at the top: the page drawn next may then bring its first card, or the topic asked for, on screen
  window.scrollTo(0, 0);
  if (r === 'labs' || r.startsWith('labs-')) renderLabs(view, LABS, r.slice(5) || 'all');
  else if (r === 'drills') renderDrills(view);
  else if (r.startsWith('deck-')) renderDeck(view, r.slice(5));
  else if (r === 'review') renderReview(view);
  else if (r === 'speed') renderSpeed(view);
  else if (r === 'subnetting') renderSubnetting(view);
  else if (r === 'exam') renderExam(view);
  else if (r.startsWith('quiz-')) startTopicQuiz(view, r.slice(5));
  else if (r === 'topics' || r.startsWith('topics-')) renderTopics(view, LABS, r.slice(7));
  else if (r === 'progress') renderProgress(view, LABS);
  else if (PHONE) renderDrills(view);
  else renderLabs(view, LABS, 'all');
}
// the saving status in the header
function showSave() {
  if (!saveEl) return;
  saveEl.textContent = 'Saved in this browser';
  saveEl.dataset.mode = store.mode;
}
store.onChange((kind) => {
  showSave();
  if (kind !== 'data') return;
  // refresh views that only display saved data
  if (lab) { lab.updateTasks(); return; }
  if (name === 'labs' || name.startsWith('labs-')) renderLabs(view, LABS, name.slice(5) || 'all');
  else if (name === 'drills') renderDrills(view);
  else if (name === 'progress') renderProgress(view, LABS);
  else if (name === 'topics' || name.startsWith('topics-')) renderTopics(view, LABS);
});
// label stacked table cells for the phone layout
new MutationObserver(() => {
  for (const c of view.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c;
    while ((p = p.previousElementSibling)) i += p.colSpan;
    const t = c.closest('table');
    c.dataset.l = (t && t.tHead && t.tHead.rows[0].cells[i] && t.tHead.rows[0].cells[i].textContent) || '';
  }
}).observe(view, { childList: true, subtree: true });
// on a phone the name in the header leads to the drills, its start page
if (PHONE) { const b = document.querySelector('.brand'); b.href = '#drills'; b.setAttribute('aria-label', 'Pontis Labs: drills'); }
// a tap on the tab of the section already shown goes back to that section's first page (out of exam results, for one)
document.querySelector('.tabs').addEventListener('click', (e) => { const a = e.target.closest('a'); if (a && a.hash === location.hash) route(); });
window.addEventListener('hashchange', route);
store.loadLocal();
route();
showSave();
