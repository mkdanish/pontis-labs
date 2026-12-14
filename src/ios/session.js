// A terminal session on one device: modes, prompts, login, help, completion, errors, nested telnet/ssh.
import { nfaFor, walk, help, complete, fmtRows, fmtWords, tokenize } from './grammar.js';
import { isIp, regexOrLiteral } from '../core/util.js';
import { connect, resolveName } from '../net/fwd.js';
import { aclCheck } from '../net/acl.js';
import { renderBoot } from './boot.js';
const PROMPT = { user: '>', priv: '#', config: '(config)#', if: '(config-if)#', subif: '(config-subif)#', range: '(config-if-range)#', line: '(config-line)#', router: '(config-router)#', vlan: '(config-vlan)#', dhcp: '(dhcp-config)#', sacl: '(config-std-nacl)#', eacl: '(config-ext-nacl)#', arpacl: '(config-arp-nacl)#' };
const EXEC = new Set(['user', 'priv']);
const SUB = new Set(['if', 'subif', 'range', 'line', 'router', 'vlan', 'dhcp', 'sacl', 'eacl', 'arpacl']);
// whether a typed password matches a stored one
export function checkPw(stored, typed) { if (!stored) return false; if (stored.pw != null) return stored.pw === typed; return false; }
// the parts of a device a configuration command can change
function stateOf(d) { try { return JSON.stringify([d.cfg, d.vdb || null]); } catch (e) { return String(Math.random()); } }
// One IOS command-line session (console, Telnet or SSH) on a device: login, modes, prompts, and running each
// line the learner types.
export class Session {
  constructor(net, dev, o = {}) {
    this.net = net;
    this.dev = dev;
    this.via = o.via || 'console';
    this.vty = o.vty ?? null;
    this.from = o.from || null;
    this.user = o.user || null;
    this.parent = o.parent || null;
    this.mode = 'user';
    this.ctx = {};
    this.pending = null;
    this.child = null;
    this.alive = true;
    this.state = 'ready';
    this.hist = [];
    this.termLen = 24;
    this.monitor = false;
    this.onClose = null;
  }
  // the console or VTY line this session uses
  get line() { return this.via === 'console' ? this.dev.cfg.lines.con : this.dev.cfg.lines.vty[this.vty || 0]; }
  // the prompt to show: R1#, R1(config-if)#, or a question such as Password:
  get prompt() {
    if (this.child) return this.child.prompt;
    if (this.pending) return this.pending.prompt;
    if (this.state === 'idle') return '';
    return this.dev.cfg.hostname + PROMPT[this.mode];
  }
  // whether the current question hides what is typed, as for a password
  get secret() { return this.child ? this.child.secret : !!(this.pending && this.pending.secret); }
  // the innermost session: a Telnet or SSH session opened from this one, else this one
  get active() { return this.child ? this.child.active : this; }
  // whether `logging synchronous` is on for this line
  get logSync() { return !!this.line.sync; }
  // -------- entry
  start(first) {
    const out = [];
    if (this.via === 'console' && first === 'boot') { out.push(...renderBoot(this.dev)); this.state = 'idle'; return out; }
    if (this.via === 'console' && first === 'idle') { out.push('', '', `${this.dev.cfg.hostname} con0 is now available`, '', '', '', '', '', 'Press RETURN to get started.'); this.state = 'idle'; return out; }
    return this.login();
  }
  // the banners and the login questions for a new session (line password or local user)
  login() {
    const out = [];
    this.state = 'ready';
    this.mode = 'user';
    this.ctx = {};
    const c = this.dev.cfg;
    if (c.banner.motd) out.push(...c.banner.motd.split('\n'));
    const ln = this.line;
    const finish = () => {
      const o = [];
      if (c.banner.exec) o.push(...c.banner.exec.split('\n'));
      if (ln.priv === 15 || (this.user && c.users[this.user] && c.users[this.user].priv === 15)) this.mode = 'priv';
      return o;
    };
    if (ln.login === 'line') {
      if (!ln.pw) {
        if (this.via === 'console') { out.push(...finish()); return out; }
        out.push('', 'Password required, but none set', '');
        this.close();
        return out;
      }
      if (c.banner.login) out.push(...c.banner.login.split('\n'));
      out.push('', 'User Access Verification', '');
      let tries = 0;
      const ask = () => this.ask('Password: ', (v) => {
        if (checkPw(ln.pw, v)) return finish();
        tries++;
        if (tries >= 3) { if (this.via === 'console') return ['% Bad passwords', ...this.start('idle')]; this.close(); return ['% Bad passwords', '']; }
        ask();
        return [];
      }, { secret: true });
      ask();
      return out;
    }
    if (ln.login === 'local') {
      if (this.user && this.via === 'ssh') { out.push(...finish()); return out; }
      if (c.banner.login) out.push(...c.banner.login.split('\n'));
      out.push('', 'User Access Verification', '');
      let tries = 0;
      const askU = () => this.ask('Username: ', (u) => {
        this.ask('Password: ', (p) => {
          const rec = c.users[u];
          if (rec && (checkPw(rec.secret, p) || checkPw(rec.password, p))) { this.user = u; return finish(); }
          tries++;
          if (tries >= 3) {
            if (this.via === 'console') return ['', '% Login invalid', '', ...this.start('idle')];
            this.close();
            return ['', '% Login invalid', ''];
          }
          askU();
          return ['', '% Login invalid', ''];
        }, { secret: true });
        return [];
      });
      askU();
      return out;
    }
    out.push(...finish());
    return out;
  }
  // ends the session and frees its VTY line
  close() { this.alive = false; this.state = 'closed'; if (this.via !== 'console' && this.dev.rt.vtyUsed) this.dev.rt.vtyUsed[this.vty] = null; }
  // asks a question (Password:, [confirm]...): the next line typed goes to cb
  ask(prompt, cb, o = {}) { this.pending = { prompt, cb, secret: !!o.secret, raw: !!o.raw }; }
  // switches mode, such as interface configuration mode for G0/1
  enter(mode, ctx = {}) { this.mode = mode; this.ctx = ctx; }
  // -------- input
  input(raw) {
    if (this.child) {
      const out = this.child.input(raw);
      if (!this.child.alive) { this.child = null; out.push('', `[Connection to ${this.childTarget} closed by foreign host]`); }
      return out;
    }
    const line = raw.replace(/\r/g, '');
    if (this.state === 'idle') {
      // "Press RETURN to get started": a command typed here starts the session and then runs,
      // unless the line needs a password first
      const out = this.login();
      if (line.trim() && this.state === 'ready' && !this.pending && !this.child) out.push(this.prompt + line, ...this.input(line));
      return out;
    }
    if (this.pending) { const p = this.pending; this.pending = null; const r = p.cb(line) || []; return r; }
    if (!line.trim()) return [];
    if (/\?$/.test(line)) return this.helpText(line.slice(0, -1));
    this.hist.push(line);
    if (this.hist.length > 20) this.hist.shift();
    return this.exec(line);
  }
  // parses and runs one command line, with output modifiers such as `| include`
  exec(line, opt = {}) {
    const out = [];
    // output modifiers on show / more
    let pipe = null;
    const pm = /^(.*?\S)\s+\|\s*(.*)$/.exec(line);
    if (pm && /^\s*(do\s+)?(sh|sho|show|more|wr)/i.test(line)) { line = pm[1]; pipe = pm[2]; }
    let mode = opt.mode || this.mode;
    if (!EXEC.has(mode)) {
      const m = /^\s*do(\s+(.*))?$/i.exec(line);
      if (m) {
        if (!m[2]) { out.push('% Incomplete command.', ''); return out; }
        return this.exec(m[2] + (pipe ? ' | ' + pipe : ''), { mode: 'priv', viaDo: true });
      }
    }
    if (pipe) {
      const pr = parsePipe(pipe);
      if (pr.err) { out.push(...this.caret(line.length + 3 + (pr.pos || 0)), '% Invalid input detected at \'^\' marker.', ''); return out; }
      const sub = this.exec(line, { mode, viaDo: opt.viaDo });
      return applyPipe(sub, pr);
    }
    const n = nfaFor(this.dev.model, mode);
    const ctx = { dev: this.dev, sess: this };
    let r = walk(n, line, ctx);
    if (!r.ok && SUB.has(mode)) { const g = walk(nfaFor(this.dev.model, 'config'), line, ctx); if (g.ok) { r = g; mode = 'config'; this.enter('config'); } }
    if (!r.ok) {
      if (EXEC.has(mode) && (r.err === 'invalid' && r.at === 0)) return this.unknownExec(line);
      if (r.err === 'invalid') {
        out.push(...this.caret(r.pos), '% Invalid input detected at \'^\' marker.', '');
      } else if (r.err === 'ambiguous') out.push(`% Ambiguous command:  "${line.trim()}"`);
      else if (r.err === 'incomplete') out.push('% Incomplete command.', '');
      return out;
    }
    if (mode === 'user' && r.cmd.opt.priv) { out.push(...this.caret(r.toks[0].pos), '% Invalid input detected at \'^\' marker.', ''); return out; }
    const c = {
      s: this, dev: this.dev, net: this.net, cfg: this.dev.cfg, a: r.a, neg: !!r.neg, mode, ctx: this.ctx, viaDo: !!opt.viaDo,
      out: (...l) => out.push(...l), line,
    };
    const cfgMode = !EXEC.has(mode);
    const before = cfgMode ? stateOf(this.dev) : null;
    try { r.cmd.h(c, r.a); } catch (e) { out.push('% Internal simulator error: ' + e.message); if (typeof console !== 'undefined') console.error(e); }
    if (cfgMode || r.cmd.opt.changes) { if (!cfgMode || stateOf(this.dev) !== before) this.net.bump(); this.changed(); } else this.net.compute();
    this.dev.rt.cmds.push({ mode, line: line.trim(), cmd: r.cmd.s, neg: !!r.neg, t: Date.now() });
    if (this.dev.rt.cmds.length > 400) this.dev.rt.cmds.shift();
    return out;
  }
  // recomputes the network after a configuration change
  changed() { this.net.compute(); }
  // the ^ marker under the place where IOS stopped understanding a command
  caret(pos) { const pl = this.dev.cfg.hostname.length + PROMPT[this.mode].length; return [' '.repeat(pl + pos) + '^']; }
  // a word IOS does not know in EXEC mode: an address or a host name opens Telnet to it, anything else is an error
  unknownExec(line) {
    const w = tokenize(line)[0].t;
    const out = [];
    if (isIp(w)) return this.openRemote('telnet', w, null);
    const looksHost = /^[a-z0-9][a-z0-9.-]*$/i.test(w);
    if (!looksHost) { out.push(...this.caret(0), '% Invalid input detected at \'^\' marker.', ''); return out; }
    if (this.dev.cfg.domainLookup) {
      out.push(`Translating "${w}"...domain server (255.255.255.255)`);
      const r = resolveName(this.net, this.dev, w);
      if (r.ip) return out.concat(this.openRemote('telnet', r.ip, null));
      out.push({ delay: 2600 }, '% Unknown command or computer name, or unable to find computer address');
    } else { out.push(`Translating "${w}"`, '% Unknown command or computer name, or unable to find computer address'); }
    return out;
  }
  // -------- telnet / ssh client
  openRemote(proto, target, user, port) {
    const out = [];
    let ip = target;
    if (!isIp(target)) {
      const r = resolveName(this.net, this.dev, target);
      if (!r.ip) { out.push(`Translating "${target}"...domain server (255.255.255.255)`, '% Bad IP address or host name', '% Unknown command or computer name, or unable to find computer address'); return out; }
      ip = r.ip;
    }
    const dport = port || (proto === 'ssh' ? 22 : 23);
    const c = connect(this.net, this.dev.id, ip, dport, 'tcp');
    if (!c.ok) {
      if (proto === 'telnet') out.push(`Trying ${ip} ...${dport !== 23 ? ' ' + dport + ' ...' : ''}`);
      if (proto === 'ssh') out.push(c.reason === 'refused' ? '% Connection refused by remote host' : '% Connection timed out; remote host not responding');
      else out.push(c.reason === 'refused' ? '% Connection refused by remote host' : c.reason === 'unreach' ? '% Destination unreachable; gateway or host down' : '% Connection timed out; remote host not responding');
      out.push('');
      return out;
    }
    const rd = this.net.devs[c.dev];
    if (rd.isHost) { out.push('% Connection refused by remote host', ''); return out; }
    // pick a vty line
    rd.rt.vtyUsed = rd.rt.vtyUsed || [];
    const nv = rd.kind === 'router' ? 5 : 16;
    let vty = -1;
    for (let k = 0; k < nv; k++) if (!rd.rt.vtyUsed[k]) { vty = k; break; }
    if (vty < 0) { out.push('% Connection refused by remote host', ''); return out; }
    const ln = rd.cfg.lines.vty[vty];
    const want = proto;
    const tp = ln.transport;
    if (tp && !tp.includes('all') && !tp.includes(want)) { out.push('% Connection refused by remote host', ''); return out; }
    if (ln.acIn != null) {
      const chk = aclCheck(rd, ln.acIn, { src: c.seenSrc, dst: ip, proto: 'tcp', dport }, true);
      if (!chk.permit) { out.push('% Connection refused by remote host', ''); return out; }
    }
    if (proto === 'ssh') {
      if (ln.login !== 'local') { out.push('% Connection refused by remote host', ''); return out; }
      const rec = rd.cfg.users[user];
      const sess = new Session(this.net, rd, { via: 'ssh', vty, from: c.seenSrc, user, parent: this });
      this.ask('Password: ', (p) => {
        if (!rec || !(checkPw(rec.secret, p) || checkPw(rec.password, p))) return ['% Authentication failed.', ''];
        rd.rt.vtyUsed[vty] = { user, from: c.seenSrc, proto: 'ssh', t: Date.now() };
        (rd.rt.logins = rd.rt.logins || []).push({ user, from: c.seenSrc, proto: 'ssh', t: Date.now() });
        this.child = sess;
        this.childTarget = ip;
        sess.user = user;
        return sess.login();
      }, { secret: true });
      return out;
    }
    out.push(`Trying ${ip} ... Open`);
    const sess = new Session(this.net, rd, { via: 'telnet', vty, from: c.seenSrc, parent: this });
    rd.rt.vtyUsed[vty] = { user: null, from: c.seenSrc, proto: 'telnet', t: Date.now() };
    const lo = sess.login();
    if (sess.alive) (rd.rt.logins = rd.rt.logins || []).push({ user: sess.user || null, from: c.seenSrc, proto: 'telnet', t: Date.now() });
    out.push(...lo);
    if (sess.alive) { this.child = sess; this.childTarget = ip; }
    else { out.push(`[Connection to ${ip} closed by foreign host]`); rd.rt.vtyUsed[vty] = null; }
    return out;
  }
  // -------- help / completion / control keys
  helpText(lineSoFar) {
    if (this.child) return this.child.helpText(lineSoFar);
    if (this.pending || this.state !== 'ready') return [];
    let mode = this.mode;
    let line = lineSoFar;
    const pm = /^(.*?\S)\s+\|\s*(.*)$/.exec(line);
    if (pm && /^\s*(do\s+)?(sh|sho|show)/i.test(line)) return pipeHelp(pm[2]);
    if (!EXEC.has(mode)) { const m = /^\s*do\s+(.*)$/i.exec(line); if (m) { mode = 'priv'; line = m[1]; } }
    const n = nfaFor(this.dev.model, mode);
    const ctx = { dev: this.dev, sess: this };
    const showLike = /^\s*(sh|sho|show)\b/i.test(line);
    const extra = (cr) => (cr && showLike ? [['|', 'Output modifiers']] : []);
    let r = help(n, line, ctx, extra);
    if (r.err && SUB.has(mode)) { const g = help(nfaFor(this.dev.model, 'config'), line, ctx, extra); if (!g.err) r = g; }
    if (!EXEC.has(this.mode) && !line.trim()) {
      // config modes also offer "do"
      if (r.rows && !r.rows.some((x) => x[0] === 'do')) { r.rows.push(['do', 'To run exec commands in config mode']); r.rows.sort((a, b) => (a[0] === '<cr>') - (b[0] === '<cr>') || a[0].toLowerCase().localeCompare(b[0].toLowerCase())); }
    }
    if (r.err === 'unrecognized') return ['% Unrecognized command'];
    if (r.err === 'invalid') return [...this.caret(r.pos), '% Invalid input detected at \'^\' marker.', ''];
    if (r.err === 'ambiguous') return [`% Ambiguous command:  "${line}"`];
    if (r.words) return fmtWords(r.words).concat(['']);
    if (r.rows) { if (mode === 'user' && !line.trim()) r.rows = r.rows.filter((x) => !PRIV_ONLY.has(x[0])); return fmtRows(r.rows).concat(['']); }
    return [];
  }
  // Tab: completes the current word
  complete(lineSoFar) {
    if (this.child) return this.child.complete(lineSoFar);
    if (this.pending) return null;
    let mode = this.mode;
    let pre = '';
    let line = lineSoFar;
    if (!EXEC.has(mode)) { const m = /^(\s*do\s+)(.*)$/i.exec(line); if (m) { mode = 'priv'; pre = m[1]; line = m[2]; } }
    const ctx = { dev: this.dev, sess: this };
    let r = complete(nfaFor(this.dev.model, mode), line, ctx);
    if (!r && SUB.has(mode)) r = complete(nfaFor(this.dev.model, 'config'), line, ctx);
    return r == null ? null : pre + r;
  }
  // Ctrl+Z: back to privileged EXEC mode
  ctrlZ() {
    if (this.child) return this.child.ctrlZ();
    if (this.pending) { this.pending = null; return []; }
    if (EXEC.has(this.mode)) return [];
    this.enter('priv');
    this.configured();
    return [];
  }
  // Ctrl+C: cancels a question or leaves configuration mode
  ctrlC() {
    if (this.child) return this.child.ctrlC();
    if (this.pending) { this.pending = null; return ['']; }
    if (!EXEC.has(this.mode)) { this.enter('priv'); this.configured(); }
    return [];
  }
  // the %SYS-5-CONFIG_I log after leaving configuration mode
  configured() {
    const who = this.via === 'console' ? 'console by console' : `console by ${this.user || 'vty' + this.vty} on vty${this.vty} (${this.from})`;
    this.net.emit(this.dev.id, `%SYS-5-CONFIG_I: Configured from ${who}`, { sev: 5, delay: 200 });
  }
}
const PRIV_ONLY = new Set(['clear', 'clock', 'configure', 'copy', 'debug', 'delete', 'dir', 'erase', 'reload', 'undebug', 'write']);
// -------- output modifiers
function parsePipe(s) {
  const m = /^(\S+)\s*(.*)$/.exec(s.trim());
  if (!m) return { err: true, pos: 0 };
  const kw = m[1].toLowerCase();
  const opts = ['begin', 'count', 'exclude', 'include', 'section'];
  const hit = opts.filter((o) => o.startsWith(kw));
  if (hit.length !== 1) return { err: true, pos: 0 };
  if (!m[2]) return { err: true, pos: s.length, incomplete: true };
  return { op: hit[0], re: regexOrLiteral(m[2]) };
}
// applies an output modifier (| include, | exclude, | begin, | section, | count) to command output
function applyPipe(lines, p) {
  const text = lines.filter((l) => typeof l === 'string');
  switch (p.op) {
    case 'include': return text.filter((l) => p.re.test(l));
    case 'exclude': return text.filter((l) => !p.re.test(l));
    case 'begin': { const i = text.findIndex((l) => p.re.test(l)); return i < 0 ? [] : text.slice(i); }
    case 'count': return [`Number of lines which match regexp = ${text.filter((l) => p.re.test(l)).length}`];
    case 'section': {
      const out = [];
      for (let i = 0; i < text.length; i++) {
        if (/^\S/.test(text[i]) && p.re.test(text[i])) {
          out.push(text[i]);
          while (i + 1 < text.length && /^\s/.test(text[i + 1])) out.push(text[++i]);
        } else if (/^\s/.test(text[i]) && p.re.test(text[i])) {
          // a matching child line: include its parent block
          let j = i;
          while (j > 0 && /^\s/.test(text[j])) j--;
          if (!out.includes(text[j])) { out.push(text[j]); for (let k = j + 1; k < text.length && /^\s/.test(text[k]); k++) out.push(text[k]); }
        }
      }
      return out;
    }
  }
  return text;
}
// the ? help after a |
function pipeHelp(after) {
  const rows = [['append', 'Append redirected output to URL (URLs supporting append operation only)'], ['begin', 'Begin with the line that matches'], ['count', 'Count number of lines which match regexp'], ['exclude', 'Exclude lines that match'], ['include', 'Include lines that match'], ['redirect', 'Redirect output to URL'], ['section', 'Filter a section of output'], ['tee', 'Copy output to URL']];
  const t = after.trim();
  if (!t) return fmtRows(rows).concat(['']);
  if (!/\s/.test(after)) return fmtWords(rows.map((r) => r[0]).filter((w) => w.startsWith(t.toLowerCase()))).concat(['']);
  return fmtRows([['LINE', 'Regular Expression']]).concat(['']);
}
