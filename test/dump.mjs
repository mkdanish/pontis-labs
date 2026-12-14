// Prints the output of commands on one device of a lab, after the lab's solution has been played.
//   node test/dump.mjs <lab> <dev> "<cmd1>" "<cmd2>" ...     NOSOL=1 skips the solution; "cmd?" shows help
import { LABS } from '../src/labs/index.js';
import { buildLab, newSession, flushEvents } from '../src/sim.js';
import { runStep } from '../src/labs/solve.js';
const [labId, dev, ...cmds] = process.argv.slice(2);
const lab = LABS.find((l) => l.id === labId);
const net = buildLab(lab);
if (!process.env.NOSOL) for (const step of lab.solution) runStep(net, lab, step);
flushEvents(net);
const s = newSession(net, dev);
s.start();
s.input('');
if (!net.devs[dev].isHost) s.input('enable');
for (const c of cmds) {
  const out = c.endsWith('?') ? s.helpText(c.slice(0, -1)) : s.input(c);
  console.log(`${s.prompt}${c}`);
  for (const o of out) { if (typeof o === 'string') console.log(o); else if (o.t !== undefined) process.stdout.write(o.t + (o.nl ? '\n' : '')); }
  for (const e of flushEvents(net)) console.log(e.text);
}
