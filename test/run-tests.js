// Runs every lab: checks its starting state, plays its solution, and makes sure every task passes.
//   node test/run-tests.js [lab-id]      LOG=1 prints each solution command and its output
import { LABS, EXAM_LABS } from '../src/labs/index.js';
import { buildLab, saveState } from '../src/sim.js';
import { runChecks, gradeSaved } from '../src/labs/checks.js';
import { runStep } from '../src/labs/solve.js';
const only = process.argv[2];
let fails = 0;
for (const lab of [...LABS, ...EXAM_LABS]) {
  if (only && lab.id !== only) continue;
  const net = buildLab(lab);
  const problems = net.initErrors.length ? ['init: ' + net.initErrors.join(' | ')] : [];
  const answers = {};
  const before = runChecks(net, lab, answers);
  const done = lab.tasks.map(() => false);
  for (const step of lab.solution || []) {
    problems.push(...runStep(net, lab, step, answers, !!process.env.LOG));
    runChecks(net, lab, answers).forEach((ok, i) => { if (ok) done[i] = true; });
  }
  // sections pass by themselves; a multiple-choice task needs a valid answer index
  lab.tasks.forEach((task, i) => { if (!task.check) done[i] = task.section ? true : task.type === 'mcq' && Number.isInteger(task.answer); });
  const missing = lab.tasks.map((task, i) => (done[i] ? null : `#${i + 1} ${(task.text || task.q || '').slice(0, 70)}`)).filter(Boolean);
  const passingTooEarly = before.filter((ok, i) => ok && !lab.tasks[i].info).length;
  lab.tasks.forEach((task, i) => {
    if (task.type === 'ask' && !(lab.solution || []).some((s) => s.answer === i)) problems.push(`ask task #${i + 1} has no answer step in the solution`);
  });
  // an exam lab is graded once, at the end, from its saved state: every task must pass that way too
  if (EXAM_LABS.includes(lab)) {
    gradeSaved(lab, saveState(net)).forEach((ok, i) => { if (ok === false) problems.push(`exam grading misses #${i + 1}`); });
    if (lab.tasks.some((task) => !task.check || task.type || task.info || task.hint)) problems.push('exam labs have only checked configuration tasks, without hints');
  }
  const ok = !missing.length && !problems.length;
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${lab.id.padEnd(22)} tasks ${lab.tasks.length}, passing before solution: ${passingTooEarly}`);
  for (const p of problems) console.log('     ! ' + p);
  for (const m of missing) console.log('     x ' + m);
}
console.log(fails ? `${fails} lab(s) failing` : 'all labs pass');
process.exitCode = fails ? 1 : 0;
