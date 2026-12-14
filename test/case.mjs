// Plays every lab's solution with names typed in the opposite case (r1 for R1, CCNA.LAB for ccna.lab, users-in for
// USERS-IN ...) and checks that every task still passes. Passwords, secrets, SNMP communities, user names and VTP
// settings keep their case: IOS compares those exactly.
//   node test/case.mjs [lab-id]
import { LABS, EXAM_LABS } from '../src/labs/index.js';
import { buildLab } from '../src/sim.js';
import { runChecks } from '../src/labs/checks.js';
import { runStep } from '../src/labs/solve.js';
const swap = (s) => s.replace(/[a-z]/gi, (ch) => (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()));
// commands whose last part is a name or free text that IOS keeps but does not compare
const TEXT = [/^(\s*hostname )(\S+)$/i, /^(\s*name )(.+)$/i, /^(\s*description )(.+)$/i, /^(\s*snmp-server (?:location|contact) )(.+)$/i, /^(\s*ip domain[- ]name )(\S+)$/i, /^(\s*domain-name )(\S+)$/i];
// ACLs and pools: the name is swapped wherever it appears, so the definition and its uses still match exactly
const DEFINES = /^\s*(?:ip access-list (?:standard|extended)|ip nat pool|arp access-list) ([A-Za-z][\w-]*)/i;
function swapNames(lab) {
  const names = new Set();
  for (const step of lab.solution || []) for (const line of (step.cli || '').split('\n')) { const m = DEFINES.exec(line); if (m) names.add(m[1]); }
  const swapLine = (line) => {
    for (const re of TEXT) if (re.test(line)) return line.replace(re, (all, cmd, text) => cmd + swap(text));
    for (const n of names) line = line.replace(new RegExp(`(?<=\\s|^)${n}(?=\\s|$)`, 'g'), swap(n));
    return line;
  };
  return (lab.solution || []).map((step) => (step.cli ? { ...step, cli: step.cli.split('\n').map(swapLine).join('\n') } : step));
}
let fails = 0;
for (const lab of [...LABS, ...EXAM_LABS]) {
  if (process.argv[2] && lab.id !== process.argv[2]) continue;
  const net = buildLab(lab);
  const answers = {};
  const done = lab.tasks.map((task) => !task.check);
  const problems = [];
  for (const step of swapNames(lab)) {
    problems.push(...runStep(net, lab, step, answers));
    runChecks(net, lab, answers).forEach((ok, i) => { if (ok) done[i] = true; });
  }
  const missing = lab.tasks.map((task, i) => (done[i] ? null : `#${i + 1} ${(task.text || '').slice(0, 70)}`)).filter(Boolean);
  if (missing.length || problems.length) fails++;
  console.log(`${missing.length || problems.length ? 'FAIL' : 'ok  '} ${lab.id}`);
  for (const p of problems) console.log('     ! ' + p);
  for (const m of missing) console.log('     x ' + m);
}
console.log(fails ? `${fails} lab(s) failing with names in the other case` : 'all labs pass with names in the other case');
process.exitCode = fails ? 1 : 0;
