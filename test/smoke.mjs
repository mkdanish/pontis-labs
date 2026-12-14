// Types a series of commands on a small router-switch-PC network and prints what the CLI answers: a quick look
// at the simulator after a change.   node test/smoke.mjs
import { buildLab, newSession, flushEvents } from '../src/sim.js';
const spec = {
  id: 'smoke',
  devices: [
    { id: 'R1', model: '2911' },
    { id: 'SW1', model: '2960' },
    { id: 'PC1', model: 'PC', pc: { ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1' } },
  ],
  links: [['R1:g0/0', 'SW1:g0/1'], ['SW1:f0/1', 'PC1']],
};
const net = buildLab(spec);
console.log('init errors', net.initErrors);
const s = newSession(net, 'R1');
const run = (sess, line) => {
  const out = sess.input(line);
  console.log('>> ' + line);
  for (const o of out) if (typeof o === 'string') console.log(o); else if (o.t !== undefined) process.stdout.write(o.t + (o.nl ? '\n' : ''));
  for (const e of flushEvents(net)) console.log('   [log ' + e.dev + '] ' + e.text);
};
console.log(s.start().join('\n'));
run(s, '');
for (const l of ['en', 'conf t', 'hostname R1', 'int g0/0', 'ip add 192.168.1.1 255.255.255.0', 'no sh', 'end', 'sh ip int br', 'ping 192.168.1.10', 'ping 192.168.1.10', 'show arp', 'show run | section interface GigabitEthernet0/0']) run(s, l);
const p = newSession(net, 'PC1');
console.log(p.start().join('\n'));
run(p, 'ping 192.168.1.1');
run(p, 'ipconfig');
const sw = newSession(net, 'SW1');
sw.start(); sw.input('');
run(sw, 'en');
run(sw, 'show mac address-table');
run(sw, 'show spanning-tree');
run(sw, 'show int status');
run(sw, 'show vlan brief');
run(s, 'show cdp neighbors');
run(s, 'conf t');
run(s, 'interface ?');
run(s, 'hostnam R2');
run(s, 'ip route 0.0.0.0 0.0.0.0 ?');
