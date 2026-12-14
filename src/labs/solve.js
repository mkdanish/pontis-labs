// Plays a lab's solution on a simulated network, step by step. The tests (test/run-tests.js) use it to prove every
// lab can be solved, and tools/segplan.mjs uses it to see each lab's finished address plan. The app does not need it.
import { newSession, flushEvents, tick } from '../sim.js';
import { dhcpRequest, webGet } from '../net/fwd.js';
import { makeT } from './checks.js';
// IOS messages that mean a solution line was wrong
const ERROR = /^% ?(Invalid|Incomplete|Ambiguous|Bad|Unrecognized)|Command rejected|% Connection|^Bad mask|overlaps with|% OSPF: Reload/;
/**
 * Types each line of `text` on a device's console and returns the error messages it printed.
 * `creds` ({ user, pass, enable }) answer the login and enable-password prompts once a lab has set them.
 */
export function runCli(net, devId, text, log = false, creds = null) {
  const s = newSession(net, devId);
  s.start();
  const errors = [];
  let afterUser = false;
  const answerPrompts = () => {
    for (let k = 0; k < 4 && creds && s.pending; k++) {
      const prompt = s.pending.prompt;
      if (/Username:/.test(prompt)) { s.input(creds.user); afterUser = true; } else if (/Password:/.test(prompt)) {
        s.input(afterUser ? creds.pass : creds.enable);
        afterUser = false;
      } else break;
    }
  };
  answerPrompts();
  for (const line of text.split('\n')) {
    const out = s.input(line);
    if (/^\s*en(a(b(le?)?)?)?\s*$/i.test(line)) answerPrompts();
    if (log) { console.log(`${devId}> ${line}`); for (const o of out) if (typeof o === 'string') console.log('   ' + o); }
    for (const o of out) if (typeof o === 'string' && ERROR.test(o.trim())) errors.push(`${devId}: "${line}" -> ${o.trim()}`);
    // accept "[confirm]" and file-name questions with Enter
    while (s.pending && /\[confirm\]|filename \[/.test(s.pending.prompt)) s.input('');
  }
  return errors;
}
/**
 * Plays one solution step and returns any problems. A step is one of:
 *   { dev, cli }        type config on a device      { pc, set }       change a PC's settings
 *   { renew }           renew a PC's DHCP lease      { event }         press a lab's event button
 *   { web, url }        browse from a PC             { wait }          let simulated seconds pass
 *   { answer, value }   type the answer to an "ask" task (stored in `answers`)
 */
export function runStep(net, lab, step, answers = {}, log = false) {
  const problems = [];
  if (step.dev) problems.push(...runCli(net, step.dev, step.cli, log, lab.creds));
  if (step.pc || step.event || step.renew) net.bump();
  if (step.pc) {
    const cfg = net.devs[step.pc].cfg;
    Object.assign(cfg, step.set);
    if (step.set.dhcp) cfg.ip = null;
    net.compute();
    if (step.set.dhcp) dhcpRequest(net, step.pc);
    net.compute();
  }
  if (step.renew) { net.compute(); dhcpRequest(net, step.renew); net.compute(); }
  if (step.web) { const page = webGet(net, net.devs[step.web], step.url); if (!page.ok) problems.push(`${step.web}: ${step.url} -> ${page.title}`); }
  if (step.event) { lab.events.find((e) => e.id === step.event).run(net); net.compute(); }
  if (step.answer != null) answers[step.answer] = typeof step.value === 'function' ? step.value(makeT(net)) : step.value;
  if (step.wait) tick(net, Date.now() + step.wait * 1000);
  flushEvents(net);
  return problems;
}
