// Console terminal bound to an IOS or PC session.
import { h } from './dom.js';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAXLINES = 3000;
const MAXINPUT = 512; // characters in one command line
const MAXPASTE = 3000; // lines in one paste
const EXEC = new Set(['user', 'priv']);
// A console window: prints a session's output (with --More-- paging and typing delays) and sends what the learner
// types to the session, with history, Tab completion, ? help and the Ctrl shortcuts IOS has.
export class Terminal {
  constructor({ session, kind, onCommand, paging }) {
    this.session = session;
    this.kind = kind; // 'ios' | 'pc'
    this.onCommand = onCommand || (() => {});
    this.paging = paging || (() => true);
    this.busy = false;
    this.more = null;
    this.promptHidden = false;
    this.histIdx = null;
    this.draft = '';
    this.lastWasLog = false;
    this.queue = [];
    this.fast = false;
    this.build();
  }
  // whether the console behaves like IOS: an IOS device, or a Telnet or SSH session opened from a PC
  get iosLike() { return this.kind === 'ios' || !!this.session.child; }
  // creates the output area, the prompt and the input line
  build() {
    this.out = h('div', { class: 'term-out', role: 'log', 'aria-live': 'polite' });
    this.promptEl = h('span', { class: 'term-prompt' });
    this.input = h('input', { class: 'term-in', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Console input', enterkeyhint: 'send', maxlength: MAXINPUT });
    this.lineEl = h('label', { class: 'term-line' }, this.promptEl, this.input);
    this.moreEl = h('div', { class: 'term-more', hidden: true, onclick: () => this.more && this.more.next('page') }, ' --More-- ');
    this.scroll = h('div', { class: 'term-scroll' }, this.out, this.moreEl, this.lineEl);
    this.el = h('div', { class: 'term' + (this.kind === 'pc' ? ' term-pc' : '') }, this.scroll);
    this.scroll.addEventListener('mouseup', () => { if (!String(window.getSelection() || '')) this.focus(); });
    this.input.addEventListener('keydown', (e) => this.key(e));
    this.input.addEventListener('beforeinput', (e) => {
      if (this.more) { e.preventDefault(); return; }
      if (e.data === '?' && this.iosLike && !this.session.secret && !this.session.pending) { e.preventDefault(); this.help(); }
    });
    this.input.addEventListener('paste', (e) => {
      const text = (e.clipboardData || window.clipboardData).getData('text');
      if (!text || !/\n/.test(text)) return;
      e.preventDefault();
      // a whole configuration pastes line by line; an absurdly large paste is cut short
      const lines = text.replace(/\r/g, '').split('\n').map((l) => l.slice(0, MAXINPUT));
      if (lines.length > MAXPASTE) this.line(`% Paste cut to the first ${MAXPASTE} lines`, 'tl-msg');
      this.typeLines(lines.slice(0, MAXPASTE));
    });
    this.refresh();
  }
  // on-screen keys for touch screens
  keybar() {
    const k = (label, title, fn) => h('button', { type: 'button', class: 'key', title, 'aria-label': title, onpointerdown: (e) => e.preventDefault(), onclick: () => { fn(); this.focus(); } }, label);
    return h('div', { class: 'keys' },
      k('Tab', 'Complete the word', () => this.iosLike && this.complete()),
      k('?', 'Context help', () => (this.iosLike ? this.help() : this.insert('?'))),
      k('↑', 'Previous command', () => this.history(-1)),
      k('↓', 'Next command', () => this.history(1)),
      k('^Z', 'Ctrl+Z: back to privileged EXEC', () => this.ctrl('z')),
      k('^C', 'Ctrl+C: break', () => this.ctrl('c')));
  }
  // puts the cursor in the input line
  focus() { this.input.focus({ preventScroll: true }); }
  // shows the current prompt
  refresh() {
    const s = this.session;
    this.promptEl.textContent = this.promptHidden || this.more ? '' : s.prompt;
    const secret = !!s.secret;
    if (this.input.type !== (secret ? 'password' : 'text')) this.input.type = secret ? 'password' : 'text';
    this.input.readOnly = this.busy || !!this.more;
    this.lineEl.classList.toggle('paging', !!this.more);
    this.el.classList.toggle('busy', this.busy);
    this.toBottom();
  }
  // scrolls to the newest output
  toBottom() { this.scroll.scrollTop = this.scroll.scrollHeight; }
  // adds one line of output
  line(text, cls) {
    const d = h('div', { class: 'tl' + (cls ? ' ' + cls : '') });
    d.textContent = text === '' ? '​' : text;
    this.out.appendChild(d);
    this.cur = null;
    while (this.out.childElementCount > MAXLINES) this.out.firstChild.remove();
    return d;
  }
  // adds characters to the current line (ping prints its ! one at a time)
  chars(t, nl) {
    if (!this.cur) this.cur = this.line('');
    if (this.cur.textContent === '​') this.cur.textContent = '';
    this.cur.textContent += t;
    if (nl) this.cur = null;
  }
  // clears the screen
  clear() { this.out.textContent = ''; this.cur = null; }
  // prints command output: lines, delays (as during a ping), screen clears and --More-- pages
  async play(items) {
    const plain = items.every((x) => typeof x === 'string');
    const len = this.kind === 'ios' || this.session.child ? this.session.active.termLen : 0;
    if (plain && len > 0 && this.paging() && items.length > len - 1) return this.page(items, len - 1);
    for (const it of items) {
      if (typeof it === 'string') { for (const l of it.split('\n')) this.line(l, /^%/.test(l) ? 'tl-msg' : null); }
      else if (it.cls) this.clear();
      else if (it.delay) { this.refresh(); if (!this.fast) await sleep(Math.min(it.delay, 2600)); }
      else if (it.t !== undefined) this.chars(it.t, it.nl);
      this.toBottom();
    }
  }
  // prints long output one screen at a time, waiting at --More--
  page(lines, n) {
    return new Promise((resolve) => {
      let i = 0;
      const show = (k) => { const end = Math.min(lines.length, i + k); for (; i < end; i++) this.line(lines[i]); };
      show(n);
      if (i >= lines.length) { resolve(); return; }
      this.more = {
        next: (mode) => {
          if (mode === 'page') show(n);
          else if (mode === 'line') show(1);
          else i = lines.length;
          if (i >= lines.length) { this.more = null; this.moreEl.hidden = true; this.refresh(); resolve(); }
          else this.toBottom();
        },
      };
      this.moreEl.hidden = false;
      this.refresh();
    });
  }
  // prints the prompt and the line the learner typed
  echo(text) {
    const p = this.promptHidden ? '' : this.session.prompt;
    // at "Press RETURN to get started" the session echoes the command itself, after its prompt
    const idle = (this.session.active || this.session).state === 'idle';
    this.line(p + (this.session.secret || idle ? '' : text));
    this.promptHidden = false;
  }
  // runs one action on the session (a typed line, Tab, ?, Ctrl+C...) and prints its output, one action at a time
  async run(fn, echoText, suffix = '', record = null) {
    if (this.busy) return;
    this.busy = true;
    this.lastWasLog = false;
    this.echo(echoText + suffix);
    this.refresh();
    let out = [];
    try { out = fn() || []; } catch (e) { out = ['% Simulator error: ' + e.message]; console.error(e); }
    try { this.onCommand(record); } catch (e) { console.error(e); }
    await this.play(out);
    this.busy = false;
    this.fast = false;
    this.refresh();
    this.flushQueue();
  }
  // Enter: sends the typed line to the session
  async submit() { const line = this.input.value; this.input.value = ''; this.histIdx = null; await this.run(() => this.session.input(line), line, '', line); }
  // ?: shows the help for what is typed so far, as IOS does
  help() {
    if (this.busy || this.more) return;
    const pos = this.input.selectionStart ?? this.input.value.length;
    const before = this.input.value.slice(0, pos);
    const out = this.session.helpText(before);
    if (out == null) { this.insert('?'); return; }
    this.line((this.promptHidden ? '' : this.session.prompt) + before + '?');
    this.promptHidden = false;
    this.lastWasLog = false;
    for (const l of out) this.line(l, /^%/.test(l) ? 'tl-msg' : null);
    this.input.value = before;
    this.refresh();
  }
  // types text at the cursor
  insert(t) {
    const i = this.input;
    const a = i.selectionStart ?? i.value.length, b = i.selectionEnd ?? a;
    i.value = i.value.slice(0, a) + t + i.value.slice(b);
    i.setSelectionRange(a + t.length, a + t.length);
  }
  // Tab: completes the current word
  complete() {
    if (this.busy || this.more) return;
    const r = this.session.complete(this.input.value);
    if (r != null) { this.input.value = r; this.input.setSelectionRange(r.length, r.length); }
  }
  // up and down arrow: earlier and later commands
  history(dir) {
    if (this.busy || this.more) return;
    const hist = this.session.active.hist;
    if (!hist.length) return;
    if (this.histIdx == null) { this.draft = this.input.value; this.histIdx = hist.length; }
    this.histIdx = Math.max(0, Math.min(hist.length, this.histIdx + dir));
    this.input.value = this.histIdx === hist.length ? this.draft : hist[this.histIdx];
    const n = this.input.value.length;
    requestAnimationFrame(() => this.input.setSelectionRange(n, n));
  }
  // Ctrl+C and Ctrl+Z
  async ctrl(k) {
    if (this.more) { this.more.next('quit'); return; }
    if (k === 'c' && this.busy) { this.fast = true; return; }
    if (this.busy) return;
    const v = this.input.value;
    this.input.value = '';
    if (k === 'z') await this.run(() => this.session.ctrlZ(), v, '^Z');
    else await this.run(() => this.session.ctrlC(), v, '^C');
  }
  // the keys the input line handles: Enter, Tab, ?, arrows, Ctrl+P/N and the --More-- keys
  key(e) {
    if (this.more) { e.preventDefault(); this.more.next(e.key === ' ' ? 'page' : e.key === 'Enter' ? 'line' : 'quit'); return; }
    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
    if (e.key === 'Enter') { e.preventDefault(); if (!this.busy) this.submit(); return; }
    if (e.key === 'Tab') { e.preventDefault(); if (this.iosLike) this.complete(); return; }
    if (e.key === '?' && this.iosLike && !this.session.secret && !this.session.pending && !ctrl) { e.preventDefault(); this.help(); return; }
    if (e.key === 'ArrowUp' || (ctrl && e.key === 'p')) { e.preventDefault(); this.history(-1); return; }
    if (e.key === 'ArrowDown' || (ctrl && e.key === 'n')) { e.preventDefault(); this.history(1); return; }
    if (ctrl && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); this.ctrl('z'); return; }
    if (ctrl && (e.key === 'c' || e.key === 'C') && !String(window.getSelection() || '')) { e.preventDefault(); this.ctrl('c'); return; }
    if (ctrl && e.shiftKey && (e.key === '^' || e.key === '6')) { e.preventDefault(); this.fast = true; return; }
    if (ctrl && e.key === 'a') { e.preventDefault(); this.input.setSelectionRange(0, 0); return; }
    if (ctrl && e.key === 'e') { e.preventDefault(); const n = this.input.value.length; this.input.setSelectionRange(n, n); return; }
    if (ctrl && e.key === 'u') { e.preventDefault(); this.input.value = ''; return; }
    if (ctrl && e.key === 'w') {
      e.preventDefault();
      const pos = this.input.selectionStart;
      const left = this.input.value.slice(0, pos).replace(/\S+\s*$/, '');
      this.input.value = left + this.input.value.slice(pos);
      this.input.setSelectionRange(left.length, left.length);
    }
  }
  // type several lines, one after another (paste, or the solution's "Type it for me")
  async typeLines(lines, gap = 0, confirm = null, creds = null) {
    if (this.typing) return;
    this.typing = true;
    this.el.classList.add('typing');
    lines = lines.slice();
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (lines.length) lines[0] = this.input.value + lines[0];
    this.input.value = '';
    try {
      for (const l of lines) {
        while (this.busy) await sleep(30);
        this.input.value = l;
        if (gap) await sleep(gap);
        const p = this.submit();
        // a pasted line ends a --More-- pager, as on a real console
        for (;;) { const done = await Promise.race([p.then(() => true), sleep(40).then(() => false)]); if (done) break; if (this.more) this.more.next('quit'); }
        // accept a default the solution does not spell out ([confirm], file names)
        while (confirm && this.session.active.pending && confirm.test(this.session.prompt)) await this.submit();
        // `enable` on a device with an enable secret: answer with the lab's password
        if (creds && /^\s*en(a(b(le?)?)?)?\s*$/i.test(l) && this.session.active.pending && /Password/.test(this.session.prompt)) { this.input.value = creds.enable; await this.submit(); }
      }
    } finally { this.typing = false; this.el.classList.remove('typing'); }
  }
  // put the console where a solution can start: privileged EXEC, no pending prompt
  async ready(creds) {
    const s = this.session.active;
    if (s.state === 'idle') await this.run(() => this.session.input(''), '');
    if (creds && s.pending && /Username:/.test(this.session.prompt)) {
      this.input.value = creds.user;
      await this.submit();
      if (s.pending && /Password:/.test(this.session.prompt)) { this.input.value = creds.pass; await this.submit(); }
    }
    if (s.pending) await this.run(() => this.session.ctrlC(), '', '^C');
    if (!EXEC.has(s.mode)) await this.run(() => this.session.ctrlZ(), '', '^Z');
  }
  // syslog messages for this device's console
  log(texts, sync) {
    if (this.busy || this.more) { this.queue.push([texts, sync]); return; }
    if (!this.lastWasLog) this.line((this.promptHidden ? '' : this.session.prompt) + (this.session.secret ? '' : this.input.value));
    for (const t of texts) this.line(t, 'tl-msg');
    this.lastWasLog = true;
    if (!sync) this.promptHidden = true;
    this.refresh();
  }
  // runs the lines typed or pasted while output was still printing
  flushQueue() { const q = this.queue; this.queue = []; for (const [t, s] of q) this.log(t, s); }
}
