// Everything the learner has done, saved in this browser (localStorage): progress, the flashcard schedule, exam
// results, the state of each lab and an exam set still in progress. Nothing is sent anywhere. Export and Import on
// the Progress page move it between browsers.
const LS = 'rackside:'; // the app's first name: kept so saved progress carries over
const KEYS = ['progress', 'srs', 'exams'];
const clone = (o) => JSON.parse(JSON.stringify(o));
const p2 = (n) => String(n).padStart(2, '0');
// keys from saved or imported data become object keys: refuse the ones that reach an object's prototype
const safeKey = (k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
const own = (o) => Object.entries(o && typeof o === 'object' ? o : {}).filter(([k]) => safeKey(k));
export const today = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
// one item saved in this browser, or null; a browser that blocks storage just has nothing
function lsGet(k) { try { const s = localStorage.getItem(LS + k); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
// saves one item in this browser
function lsSet(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
// removes one item from this browser
function lsDel(k) { try { localStorage.removeItem(LS + k); } catch (e) { /* ignore */ } }
export const defaults = () => ({
  progress: { v: 1, labs: {}, lastLab: null, subnet: {}, drills: {}, settings: { paging: true, typed: false }, days: [] },
  srs: { v: 1, cards: {} },
  exams: { v: 1, list: [], q: {} },
});
export const store = {
  mode: 'local',
  data: defaults(),
  listeners: [],
  // calls fn whenever saved data changes
  onChange(fn) { this.listeners.push(fn); },
  // tells the listeners that the data changed
  fire(kind = 'data') { for (const f of this.listeners) try { f(kind); } catch (e) { console.error(e); } },
  // one saved section: progress, srs (flashcards) or exams
  get(k) { return this.data[k]; },
  // changes a section and saves it
  set(k, v) { this.data[k] = v; lsSet(k, v); },
  // reads what this browser holds; called once as the page starts
  loadLocal() {
    if (this.localLoaded) return;
    this.localLoaded = true;
    for (const k of KEYS) { const v = lsGet(k); if (v) this.data[k] = { ...defaults()[k], ...v }; }
    this.data.progress.settings = { ...defaults().progress.settings, ...(this.data.progress.settings || {}) };
  },
  // a lab's devices, or an exam set in progress, each saved under its own key
  localDoc(k) { return lsGet(k); },
  saveDoc(k, state) { this.data[k] = state; lsSet(k, state); },
  clearDoc(k) { lsDel(k); delete this.data[k]; },
  localLab(id) { return this.localDoc('lab-' + id); },
  saveLab(id, state) { this.saveDoc('lab-' + id, state); },
  clearLab(id) { this.clearDoc('lab-' + id); },
  // a backup file: everything this browser holds for the app
  exportAll() {
    const labs = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(LS + 'lab-')) labs[k.slice(LS.length + 4)] = lsGet(k.slice(LS.length));
      }
    } catch (e) { /* storage unavailable */ }
    return { app: 'pontis-labs', v: 1, exported: new Date().toISOString(), data: clone({ progress: this.data.progress, srs: this.data.srs, exams: this.data.exams }), labs };
  },
  // restores a backup file made by exportAll, after checking that it is one
  importAll(obj) {
    if (!obj || !['pontis-labs', 'nettrain', 'rackside-ccna'].includes(obj.app) || obj.v !== 1 || !obj.data) throw new Error('This is not a Pontis Labs progress file.');
    const d = defaults();
    for (const k of KEYS) {
      const v = obj.data[k];
      if (v && typeof v === 'object' && !Array.isArray(v)) this.set(k, { ...d[k], ...Object.fromEntries(own(clone(v))) });
    }
    this.data.progress.settings = { ...d.progress.settings, ...(this.data.progress.settings || {}) };
    for (const [id, st] of own(obj.labs)) if (/^[a-z0-9-]+$/.test(id) && st && st.v === 1) this.saveLab(id, st);
    this.fire('data');
  },
  // deletes every saved item: progress, flashcards, exams and lab states
  resetAll() {
    const keys = [];
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(LS)) keys.push(k.slice(LS.length)); } } catch (e) { /* ignore */ }
    for (const k of keys) lsDel(k);
    this.data = defaults();
    this.fire();
  },
};
