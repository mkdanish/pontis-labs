// Exam labs: short configuration tasks in the style of the simulations on the CCNA exam. Each exam simulation draws
// three of them. Nothing is checked until the exam is submitted and there are no hints, so every task says exactly
// what to configure, and every check looks at the finished configuration or at the traffic it lets through.
import { PC, IFC, P30, v6same } from './helpers.js';
const SW = (name, extra = '') => `hostname ${name}\n${extra}`;
const ACCESS = (port, vlan) => `interface ${port}\nswitchport mode access\nswitchport access vlan ${vlan}`;
// the channel-group settings of a switch port, or {} when it has none
const group = (t, sw, port) => t.icfg(sw, port).cg || {};
// a route to `prefix` through a next-hop address or out of an interface
const via = (t, router, prefix, nh, ifn) => t.routeVia(router, prefix, nh) || t.routeVia(router, prefix, ifn);
export default [
  {
    id: 'exam-vlans', title: 'VLANs and an 802.1Q trunk', domain: 2, topic: 'VLANs and trunking', level: 'Exam', minutes: 10, obj: ['2.1', '2.2'],
    summary: 'Named VLANs, access ports, a static trunk without DTP, a native VLAN and an allowed list.',
    intro: [
      'Two access switches serve the Engineering team (VLAN 10, 192.168.10.0/24) and the Finance team (VLAN 20, 192.168.20.0/24). SW1 is already configured. Configure SW2 to match it and build the link between the switches so that each team keeps its own VLAN on both sides.',
      'The PCs are already addressed. You may use any show command.',
    ],
    devices: [
      { id: 'SW1', model: '2960', x: 30, y: 25, init: SW('SW1', 'vlan 10\nname ENGINEERING\nvlan 20\nname FINANCE\nvlan 99\nname NATIVE\n' + ACCESS('f0/1', 10) + '\n' + ACCESS('f0/2', 20)) },
      { id: 'SW2', model: '2960', x: 70, y: 25, init: SW('SW2') },
      { id: 'PC1', model: 'PC', x: 12, y: 75, pc: PC('192.168.10.11') },
      { id: 'PC2', model: 'PC', x: 38, y: 75, pc: PC('192.168.20.12') },
      { id: 'PC3', model: 'PC', x: 62, y: 75, pc: PC('192.168.10.13') },
      { id: 'PC4', model: 'PC', x: 88, y: 75, pc: PC('192.168.20.14') },
    ],
    links: [['SW1:g0/1', 'SW2:g0/1'], ['SW1:f0/1', 'PC1'], ['SW1:f0/2', 'PC2'], ['SW2:f0/1', 'PC3'], ['SW2:f0/2', 'PC4']],
    tasks: [
      { text: 'On SW2, create VLAN 10 named `ENGINEERING`, VLAN 20 named `FINANCE` and VLAN 99 named `NATIVE`.', check: (t) => t.vlanName('SW2', 10, 'ENGINEERING') && t.vlanName('SW2', 20, 'FINANCE') && t.vlanName('SW2', 99, 'NATIVE') },
      { text: 'On SW2, make Fa0/1 a static access port in VLAN 10 and Fa0/2 a static access port in VLAN 20.', check: (t) => t.accessPort('SW2', 'f0/1', 10) && t.accessPort('SW2', 'f0/2', 20) },
      { text: 'Make G0/1 a static 802.1Q trunk on both switches and stop DTP negotiation on it.', check: (t) => ['SW1', 'SW2'].every((s) => t.trunkMode(s, 'g0/1') && t.noneg(s, 'g0/1')) && t.trunk('SW1', 'g0/1') },
      { text: 'Use VLAN 99 as the native VLAN of the trunk at both ends.', check: (t) => t.native('SW1', 'g0/1', 99) && t.native('SW2', 'g0/1', 99) },
      { text: 'Allow only VLANs 10, 20 and 99 on the trunk at both ends.', check: (t) => t.allowedOnly('SW1', 'g0/1', [10, 20, 99]) && t.allowedOnly('SW2', 'g0/1', [10, 20, 99]) },
      { text: 'Result: PC1 reaches PC3 and PC2 reaches PC4.', check: (t) => t.ping('PC1', '192.168.10.13') && t.ping('PC2', '192.168.20.14') },
    ],
    solution: [
      { dev: 'SW2', cli: 'enable\nconfigure terminal\nvlan 10\nname ENGINEERING\nvlan 20\nname FINANCE\nvlan 99\nname NATIVE\nexit\ninterface f0/1\nswitchport mode access\nswitchport access vlan 10\ninterface f0/2\nswitchport mode access\nswitchport access vlan 20\ninterface g0/1\nswitchport mode trunk\nswitchport nonegotiate\nswitchport trunk native vlan 99\nswitchport trunk allowed vlan 10,20,99\nend' },
      { dev: 'SW1', cli: 'enable\nconfigure terminal\ninterface g0/1\nswitchport mode trunk\nswitchport nonegotiate\nswitchport trunk native vlan 99\nswitchport trunk allowed vlan 10,20,99\nend' },
    ],
  },
  {
    id: 'exam-etherchannel', title: 'EtherChannel with LACP', domain: 2, topic: 'EtherChannel', level: 'Exam', minutes: 10, obj: ['2.4', '2.2'],
    summary: 'Bundle two links with LACP, trunk the port-channel and set the load-balancing method.',
    intro: [
      'SW1 and SW2 are joined by two gigabit links. Bundle them into one logical link that carries the user VLANs.',
      'VLAN 10 (192.168.10.0/24) and VLAN 20 (192.168.20.0/24) and the access ports already exist on both switches.',
    ],
    devices: [
      { id: 'SW1', model: '2960', x: 30, y: 25, init: SW('SW1', 'vlan 10\nvlan 20\n' + ACCESS('f0/1', 10) + '\n' + ACCESS('f0/2', 20)) },
      { id: 'SW2', model: '2960', x: 70, y: 25, init: SW('SW2', 'vlan 10\nvlan 20\n' + ACCESS('f0/1', 10) + '\n' + ACCESS('f0/2', 20)) },
      { id: 'PC1', model: 'PC', x: 12, y: 75, pc: PC('192.168.10.11') },
      { id: 'PC2', model: 'PC', x: 38, y: 75, pc: PC('192.168.20.11') },
      { id: 'PC3', model: 'PC', x: 62, y: 75, pc: PC('192.168.10.12') },
      { id: 'PC4', model: 'PC', x: 88, y: 75, pc: PC('192.168.20.12') },
    ],
    links: [['SW1:g0/1', 'SW2:g0/1'], ['SW1:g0/2', 'SW2:g0/2'], ['SW1:f0/1', 'PC1'], ['SW1:f0/2', 'PC2'], ['SW2:f0/1', 'PC3'], ['SW2:f0/2', 'PC4']],
    tasks: [
      { text: 'Put G0/1 and G0/2 of both switches in channel group 1 with LACP. SW1 must start the negotiation; SW2 must only answer it.', check: (t) => ['g0/1', 'g0/2'].every((p) => group(t, 'SW1', p).mode === 'active' && group(t, 'SW2', p).mode === 'passive' && group(t, 'SW1', p).id === 1 && group(t, 'SW2', p).id === 1) },
      { text: 'Make Port-channel 1 a static 802.1Q trunk on both switches.', check: (t) => t.trunkMode('SW1', 'po1') && t.trunkMode('SW2', 'po1') },
      { text: 'Allow only VLANs 10 and 20 on the port-channel trunk.', check: (t) => t.allowedOnly('SW1', 'po1', [10, 20]) && t.allowedOnly('SW2', 'po1', [10, 20]) },
      { text: 'Balance traffic over the links by source and destination IP address on both switches.', check: (t) => t.cfg('SW1').ecLb === 'src-dst-ip' && t.cfg('SW2').ecLb === 'src-dst-ip' },
      { text: 'Result: both links are bundled in Port-channel 1, and the PCs of each VLAN reach each other across it.', check: (t) => t.ecUp('SW1', 1, 2) && t.ecUp('SW2', 1, 2) && t.trunk('SW1', 'po1') && t.ping('PC1', '192.168.10.12') && t.ping('PC2', '192.168.20.12') },
    ],
    solution: [
      { dev: 'SW1', cli: 'enable\nconfigure terminal\ninterface range g0/1 - 2\nchannel-group 1 mode active\nexit\ninterface port-channel 1\nswitchport mode trunk\nswitchport trunk allowed vlan 10,20\nexit\nport-channel load-balance src-dst-ip\nend' },
      { dev: 'SW2', cli: 'enable\nconfigure terminal\ninterface range g0/1 - 2\nchannel-group 1 mode passive\nexit\ninterface port-channel 1\nswitchport mode trunk\nswitchport trunk allowed vlan 10,20\nexit\nport-channel load-balance src-dst-ip\nend' },
    ],
  },
  {
    id: 'exam-intervlan', title: 'Inter-VLAN routing on a stick', domain: 2, topic: 'Inter-VLAN routing', level: 'Exam', minutes: 12, obj: ['2.2', '1.6'],
    summary: 'A trunk to the router, 802.1Q subinterfaces, and a management address on the switch.',
    intro: [
      'Users in VLAN 10 and VLAN 20 must reach each other through R1, which connects to SW1 over a single link. SW1 must also be reachable for management in VLAN 99.',
      'The VLANs and the access ports already exist on SW1. Each PC uses the `.1` address of its subnet as its default gateway.',
    ],
    devices: [
      { id: 'R1', model: '2911', x: 20, y: 25, init: 'hostname R1' },
      { id: 'SW1', model: '2960', x: 55, y: 25, init: SW('SW1', 'vlan 10\nname USERS\nvlan 20\nname GUESTS\nvlan 99\nname MGMT\n' + ACCESS('f0/1', 10) + '\n' + ACCESS('f0/2', 20)) },
      { id: 'PC1', model: 'PC', x: 38, y: 85, pc: PC('192.168.10.10', '192.168.10.1') },
      { id: 'PC2', model: 'PC', x: 72, y: 85, pc: PC('192.168.20.10', '192.168.20.1') },
    ],
    links: [['R1:g0/0', 'SW1:g0/1'], ['SW1:f0/1', 'PC1'], ['SW1:f0/2', 'PC2']],
    tasks: [
      { text: 'On SW1, make G0/1 a static 802.1Q trunk.', check: (t) => t.trunkMode('SW1', 'g0/1') },
      { text: 'On R1, enable G0/0 and route VLAN 10 and VLAN 20 on the subinterfaces G0/0.10 (`192.168.10.1/24`) and G0/0.20 (`192.168.20.1/24`).', check: (t) => !t.ifShut('R1', 'g0/0') && [[10, '192.168.10.1'], [20, '192.168.20.1']].every(([v, ip]) => t.ifIp('R1', `g0/0.${v}`, ip, '255.255.255.0') && (t.icfg('R1', `g0/0.${v}`).enc || {}).vlan === v) },
      { text: 'On R1, add the subinterface G0/0.99 for the management VLAN 99 with the address `192.168.99.1/24`.', check: (t) => t.ifIp('R1', 'g0/0.99', '192.168.99.1', '255.255.255.0') && (t.icfg('R1', 'g0/0.99').enc || {}).vlan === 99 },
      { text: 'On SW1, give interface VLAN 99 the address `192.168.99.2/24` and make R1 the switch’s default gateway.', check: (t) => t.ifIp('SW1', 'Vlan99', '192.168.99.2', '255.255.255.0') && !t.ifShut('SW1', 'Vlan99') && t.cfg('SW1').defaultGw === '192.168.99.1' },
      { text: 'Result: PC1 reaches PC2, and PC1 reaches SW1 at `192.168.99.2`.', check: (t) => t.ping('PC1', '192.168.20.10') && t.ping('PC1', '192.168.99.2') },
    ],
    solution: [
      { dev: 'SW1', cli: 'enable\nconfigure terminal\ninterface g0/1\nswitchport mode trunk\nexit\ninterface vlan 99\nip address 192.168.99.2 255.255.255.0\nno shutdown\nexit\nip default-gateway 192.168.99.1\nend' },
      { dev: 'R1', cli: 'enable\nconfigure terminal\ninterface g0/0\nno shutdown\ninterface g0/0.10\nencapsulation dot1q 10\nip address 192.168.10.1 255.255.255.0\ninterface g0/0.20\nencapsulation dot1q 20\nip address 192.168.20.1 255.255.255.0\ninterface g0/0.99\nencapsulation dot1q 99\nip address 192.168.99.1 255.255.255.0\nend' },
    ],
  },
  {
    id: 'exam-static', title: 'IPv4 static and floating static routes', domain: 3, topic: 'Static routing', level: 'Exam', minutes: 12, obj: ['3.3', '3.1'],
    summary: 'Network, default, host and floating static routes between a branch and headquarters.',
    intro: [
      'The branch router R1 connects to the headquarters router R2 over a primary link (10.0.12.0/30) and a backup link (10.0.21.0/30). R2’s Loopback0 (`203.0.113.1`) stands for the internet.',
      'All interfaces are addressed. Use static routes only.',
    ],
    devices: [
      { id: 'PC1', model: 'PC', x: 8, y: 50, pc: PC('192.168.1.10', '192.168.1.1') },
      { id: 'R1', model: '2911', x: 34, y: 50, label: 'R1 (branch)', init: 'hostname R1\n' + IFC('g0/0', '192.168.1.1') + '\n' + IFC('g0/1', '10.0.12.1', P30) + '\n' + IFC('g0/2', '10.0.21.1', P30) + '\ninterface loopback0\nip address 1.1.1.1 255.255.255.255' },
      { id: 'R2', model: '2911', x: 66, y: 50, label: 'R2 (HQ)', init: 'hostname R2\n' + IFC('g0/0', '172.16.2.1') + '\n' + IFC('g0/1', '10.0.12.2', P30) + '\n' + IFC('g0/2', '10.0.21.2', P30) + '\ninterface loopback0\nip address 203.0.113.1 255.255.255.255' },
      { id: 'Srv', model: 'Server', x: 92, y: 50, label: 'HQ server', pc: PC('172.16.2.10', '172.16.2.1') },
    ],
    links: [['PC1', 'R1:g0/0'], ['R1:g0/1', 'R2:g0/1'], ['R1:g0/2', 'R2:g0/2'], ['R2:g0/0', 'Srv']],
    tasks: [
      { text: 'On R1, route the HQ LAN `172.16.2.0/24` through R2’s address on the primary link (`10.0.12.2`).', check: (t) => via(t, 'R1', '172.16.2.0/24', '10.0.12.2', 'GigabitEthernet0/1') },
      { text: 'On R1, add a floating static route to `172.16.2.0/24` through the backup link (`10.0.21.2`) with an administrative distance of 10, so it is used only when the primary route is gone.', check: (t) => t.cfg('R1').routes.some((r) => r.net === '172.16.2.0' && r.mask === '255.255.255.0' && (r.nh === '10.0.21.2' || r.ifn === 'GigabitEthernet0/2') && r.ad === 10) && via(t, 'R1', '172.16.2.0/24', '10.0.12.2', 'GigabitEthernet0/1') },
      { text: 'On R1, send all other traffic to `10.0.12.2` with a default route.', check: (t) => via(t, 'R1', '0.0.0.0/0', '10.0.12.2', 'GigabitEthernet0/1') },
      { text: 'On R2, route the branch LAN `192.168.1.0/24` through `10.0.12.1`.', check: (t) => via(t, 'R2', '192.168.1.0/24', '10.0.12.1', 'GigabitEthernet0/1') },
      { text: 'On R2, add a host route to R1’s Loopback0 (`1.1.1.1`) through `10.0.12.1`.', check: (t) => via(t, 'R2', '1.1.1.1/32', '10.0.12.1', 'GigabitEthernet0/1') },
      { text: 'Result: PC1 reaches the HQ server (`172.16.2.10`) and the internet address `203.0.113.1`.', check: (t) => t.ping('PC1', '172.16.2.10') && t.ping('PC1', '203.0.113.1') },
    ],
    solution: [
      { dev: 'R1', cli: 'enable\nconfigure terminal\nip route 172.16.2.0 255.255.255.0 10.0.12.2\nip route 172.16.2.0 255.255.255.0 10.0.21.2 10\nip route 0.0.0.0 0.0.0.0 10.0.12.2\nend' },
      { dev: 'R2', cli: 'enable\nconfigure terminal\nip route 192.168.1.0 255.255.255.0 10.0.12.1\nip route 1.1.1.1 255.255.255.255 10.0.12.1\nend' },
    ],
  },
  {
    id: 'exam-ipv6', title: 'IPv6 addressing and static routes', domain: 3, topic: 'IPv6', level: 'Exam', minutes: 12, obj: ['1.8', '3.3'],
    summary: 'Global, EUI-64 and link-local addresses, IPv6 routing, and static and default IPv6 routes.',
    intro: [
      'Two sites must exchange IPv6 traffic. PC1 configures itself with SLAAC from R1. PC2 is set to `2001:db8:cafe:2::10/64` with the gateway `fe80::2`.',
      'The router interfaces are enabled but have no IPv6 configuration.',
    ],
    devices: [
      { id: 'PC1', model: 'PC', x: 8, y: 50, pc: { v6mode: 'auto' } },
      { id: 'R1', model: '2911', x: 36, y: 50, init: 'hostname R1\ninterface g0/0\nno shutdown\ninterface g0/1\nno shutdown' },
      { id: 'R2', model: '2911', x: 64, y: 50, init: 'hostname R2\ninterface g0/0\nno shutdown\ninterface g0/1\nno shutdown' },
      { id: 'PC2', model: 'PC', x: 92, y: 50, pc: { v6mode: 'static', v6: '2001:db8:cafe:2::10', v6len: 64, v6gw: 'fe80::2' } },
    ],
    links: [['PC1', 'R1:g0/0'], ['R1:g0/1', 'R2:g0/1'], ['R2:g0/0', 'PC2']],
    tasks: [
      { text: 'Enable IPv6 routing on both routers.', check: (t) => t.cfg('R1').ipv6Routing && t.cfg('R2').ipv6Routing },
      { text: 'On R1, give G0/0 the address `2001:db8:cafe:1::1/64` and G0/1 the address `2001:db8:cafe:12::1/64`.', check: (t) => t.icfg('R1', 'g0/0').v6.some((x) => v6same(x.addr, '2001:db8:cafe:1::1')) && t.icfg('R1', 'g0/1').v6.some((x) => v6same(x.addr, '2001:db8:cafe:12::1')) },
      { text: 'On R2, give G0/1 the address `2001:db8:cafe:12::2/64` and give G0/0 an EUI-64 address in `2001:db8:cafe:2::/64`.', check: (t) => t.icfg('R2', 'g0/1').v6.some((x) => v6same(x.addr, '2001:db8:cafe:12::2')) && t.icfg('R2', 'g0/0').v6.some((x) => x.eui && v6same(x.addr, '2001:db8:cafe:2::')) },
      { text: 'On R2, set the link-local address of G0/0 to `fe80::2`, the gateway PC2 uses.', check: (t) => v6same(t.icfg('R2', 'g0/0').v6ll, 'fe80::2') },
      { text: 'On R1, add a static route to `2001:db8:cafe:2::/64` through `2001:db8:cafe:12::2`.', check: (t) => t.cfg('R1').routes6.some((r) => r.len === 64 && v6same(r.pfx, '2001:db8:cafe:2::') && v6same(r.nh, '2001:db8:cafe:12::2')) },
      { text: 'On R2, add a default IPv6 route through `2001:db8:cafe:12::1`.', check: (t) => t.cfg('R2').routes6.some((r) => r.len === 0 && v6same(r.nh, '2001:db8:cafe:12::1')) },
      { text: 'Result: PC1 reaches PC2 at `2001:db8:cafe:2::10`.', check: (t) => t.ping6('PC1', '2001:db8:cafe:2::10') },
    ],
    solution: [
      { dev: 'R1', cli: 'enable\nconfigure terminal\nipv6 unicast-routing\ninterface g0/0\nipv6 address 2001:db8:cafe:1::1/64\ninterface g0/1\nipv6 address 2001:db8:cafe:12::1/64\nexit\nipv6 route 2001:db8:cafe:2::/64 2001:db8:cafe:12::2\nend' },
      { dev: 'R2', cli: 'enable\nconfigure terminal\nipv6 unicast-routing\ninterface g0/1\nipv6 address 2001:db8:cafe:12::2/64\ninterface g0/0\nipv6 address 2001:db8:cafe:2::/64 eui-64\nipv6 address fe80::2 link-local\nexit\nipv6 route ::/0 2001:db8:cafe:12::1\nend' },
    ],
  },
  {
    id: 'exam-ospf', title: 'Single-area OSPFv2', domain: 3, topic: 'OSPF', level: 'Exam', minutes: 12, obj: ['3.4'],
    summary: 'A router ID, area 0 on every interface, a passive LAN, a point-to-point link and a cost.',
    intro: [
      'R2 and R3 already run OSPF process 1 in area 0 with the router IDs 2.2.2.2 and 3.3.3.3. Bring R1 into the same area so that the three LANs reach each other.',
      'All interfaces are addressed: R1–R2 is 10.0.12.0/30 and R1–R3 is 10.0.13.0/30.',
    ],
    devices: [
      { id: 'R1', model: '2911', x: 50, y: 20, init: 'hostname R1\n' + IFC('g0/0', '192.168.1.1') + '\n' + IFC('g0/1', '10.0.12.1', P30) + '\n' + IFC('g0/2', '10.0.13.1', P30) },
      { id: 'R2', model: '2911', x: 15, y: 20, init: 'hostname R2\n' + IFC('g0/0', '192.168.2.1') + '\n' + IFC('g0/1', '10.0.12.2', P30) + '\nrouter ospf 1\nrouter-id 2.2.2.2\nnetwork 192.168.2.0 0.0.0.255 area 0\nnetwork 10.0.12.0 0.0.0.3 area 0' },
      { id: 'R3', model: '2911', x: 85, y: 20, init: 'hostname R3\n' + IFC('g0/0', '192.168.3.1') + '\n' + IFC('g0/1', '10.0.13.2', P30) + '\nrouter ospf 1\nrouter-id 3.3.3.3\nnetwork 192.168.3.0 0.0.0.255 area 0\nnetwork 10.0.13.0 0.0.0.3 area 0' },
      { id: 'PC1', model: 'PC', x: 50, y: 85, pc: PC('192.168.1.10', '192.168.1.1') },
      { id: 'PC2', model: 'PC', x: 15, y: 85, pc: PC('192.168.2.10', '192.168.2.1') },
      { id: 'PC3', model: 'PC', x: 85, y: 85, pc: PC('192.168.3.10', '192.168.3.1') },
    ],
    links: [['R1:g0/1', 'R2:g0/1'], ['R1:g0/2', 'R3:g0/1'], ['R1:g0/0', 'PC1'], ['R2:g0/0', 'PC2'], ['R3:g0/0', 'PC3']],
    tasks: [
      { text: 'On R1, start OSPF process 10 with the router ID `1.1.1.1`.', check: (t) => t.ospfRid('R1', '1.1.1.1') && !!t.cfg('R1').ospf[10] },
      { text: 'Run OSPF area 0 on all three R1 interfaces.', check: (t) => ['g0/0', 'g0/1', 'g0/2'].every((p) => t.ospfOn('R1', p)) },
      { text: 'Stop R1 from sending OSPF hellos to its LAN (G0/0) while still advertising the LAN.', check: (t) => t.passive('R1', 'g0/0') && t.ospfOn('R1', 'g0/0') },
      { text: 'Make the R1–R2 link an OSPF point-to-point network on both routers.', check: (t) => t.ospfRole('R1', 'g0/1') === 'P2P' && t.ospfRole('R2', 'g0/1') === 'P2P' },
      { text: 'Set the OSPF cost of R1’s G0/2 interface to 50.', check: (t) => t.ospfCost('R1', 'g0/2') === 50 },
      { text: 'Result: R1 is FULL with R2 and R3, and PC1 reaches PC2 and PC3.', check: (t) => t.ospfNbr('R1', '2.2.2.2') && t.ospfNbr('R1', '3.3.3.3') && t.ping('PC1', '192.168.2.10') && t.ping('PC1', '192.168.3.10') },
    ],
    solution: [
      { dev: 'R1', cli: 'enable\nconfigure terminal\nrouter ospf 10\nrouter-id 1.1.1.1\nnetwork 192.168.1.0 0.0.0.255 area 0\nnetwork 10.0.12.0 0.0.0.3 area 0\nnetwork 10.0.13.0 0.0.0.3 area 0\npassive-interface g0/0\nexit\ninterface g0/1\nip ospf network point-to-point\ninterface g0/2\nip ospf cost 50\nend' },
      { dev: 'R2', cli: 'enable\nconfigure terminal\ninterface g0/1\nip ospf network point-to-point\nend' },
    ],
  },
  {
    id: 'exam-nat', title: 'PAT and static NAT', domain: 4, topic: 'NAT', level: 'Exam', minutes: 12, obj: ['4.1'],
    summary: 'NAT inside and outside, PAT on the outside interface with a named ACL, and a static NAT for a server.',
    intro: [
      'The office LAN uses 10.10.10.0/24. The ISP routes only the public block 198.51.100.0/29, which includes R1’s outside address `198.51.100.2`. R1 already has a default route to the ISP.',
      'Configure NAT on R1 only.',
    ],
    devices: [
      { id: 'PC1', model: 'PC', x: 14, y: 85, pc: PC('10.10.10.11', '10.10.10.1') },
      { id: 'PC2', model: 'PC', x: 34, y: 85, pc: PC('10.10.10.12', '10.10.10.1') },
      { id: 'Web', model: 'Server', x: 4, y: 30, label: 'Web server', pc: PC('10.10.10.100', '10.10.10.1') },
      { id: 'SW1', model: '2960', x: 24, y: 30, init: 'hostname SW1' },
      { id: 'R1', model: '2911', x: 48, y: 30, label: 'R1 (edge)', init: 'hostname R1\n' + IFC('g0/0', '10.10.10.1') + '\n' + IFC('g0/1', '198.51.100.2', '255.255.255.248') + '\nip route 0.0.0.0 0.0.0.0 198.51.100.1' },
      { id: 'ISP', model: '2911', x: 72, y: 30, init: 'hostname ISP\n' + IFC('g0/0', '198.51.100.1', '255.255.255.248') + '\n' + IFC('g0/1', '203.0.113.1') },
      { id: 'Remote', model: 'PC', x: 95, y: 30, label: 'Internet host', pc: PC('203.0.113.10', '203.0.113.1') },
    ],
    links: [['PC1', 'SW1:f0/1'], ['PC2', 'SW1:f0/2'], ['Web', 'SW1:f0/3'], ['SW1:g0/1', 'R1:g0/0'], ['R1:g0/1', 'ISP:g0/0'], ['ISP:g0/1', 'Remote']],
    tasks: [
      { text: 'Mark R1 G0/0 as the NAT inside interface and G0/1 as the NAT outside interface.', check: (t) => t.natSide('R1', 'g0/0', 'inside') && t.natSide('R1', 'g0/1', 'outside') },
      { text: 'Create the standard ACL `INSIDE-NETS` that permits `10.10.10.0/24`.', check: (t) => t.aclPermits('R1', 'INSIDE-NETS', { src: '10.10.10.11' }) && !t.aclPermits('R1', 'INSIDE-NETS', { src: '10.10.20.11' }) },
      { text: 'Translate the hosts that `INSIDE-NETS` permits to R1’s G0/1 address, sharing it with PAT.', check: (t) => t.natRule('R1', (r) => t.sameName(r.acl, 'INSIDE-NETS', t.cfg('R1').acls) && r.ifn === 'GigabitEthernet0/1' && r.overload) },
      { text: 'Publish the web server: map `10.10.10.100` to the public address `198.51.100.5` with static NAT.', check: (t) => t.natStatic('R1', '10.10.10.100', '198.51.100.5') },
      { text: 'Result: PC1 and PC2 reach the internet host `203.0.113.10`, and the internet host opens `http://198.51.100.5`.', check: (t) => t.ping('PC1', '203.0.113.10') && t.ping('PC2', '203.0.113.10') && t.tcp('Remote', '198.51.100.5', 80) },
    ],
    solution: [
      { dev: 'R1', cli: 'enable\nconfigure terminal\ninterface g0/0\nip nat inside\ninterface g0/1\nip nat outside\nexit\nip access-list standard INSIDE-NETS\npermit 10.10.10.0 0.0.0.255\nexit\nip nat inside source list INSIDE-NETS interface g0/1 overload\nip nat inside source static 10.10.10.100 198.51.100.5\nend' },
    ],
  },
  {
    id: 'exam-dhcp', title: 'DHCP server and relay', domain: 4, topic: 'DHCP', level: 'Exam', minutes: 10, obj: ['4.6', '4.3'],
    summary: 'Excluded ranges, two pools on one router, and a relay agent for the remote LAN.',
    intro: [
      'R1 is the DHCP server for the Sales LAN (172.16.10.0/24) behind it and for the Support LAN (172.16.20.0/24) behind R2. Every PC is set to get its address by DHCP.',
      'Routing between the two LANs already works. The first nine addresses of each LAN are kept for network devices.',
    ],
    devices: [
      { id: 'PC1', model: 'PC', x: 12, y: 85, pc: { dhcp: true } },
      { id: 'PC2', model: 'PC', x: 38, y: 85, pc: { dhcp: true } },
      { id: 'SW1', model: '2960', x: 25, y: 30, init: 'hostname SW1' },
      { id: 'R1', model: '2911', x: 50, y: 30, label: 'R1 (DHCP server)', init: 'hostname R1\n' + IFC('g0/0', '172.16.10.1') + '\n' + IFC('g0/1', '10.0.12.1', P30) + '\nip route 172.16.20.0 255.255.255.0 10.0.12.2' },
      { id: 'R2', model: '2911', x: 75, y: 30, init: 'hostname R2\n' + IFC('g0/0', '172.16.20.1') + '\n' + IFC('g0/1', '10.0.12.2', P30) + '\nip route 172.16.10.0 255.255.255.0 10.0.12.1' },
      { id: 'PC3', model: 'PC', x: 95, y: 30, pc: { dhcp: true } },
    ],
    links: [['PC1', 'SW1:f0/1'], ['PC2', 'SW1:f0/2'], ['SW1:g0/1', 'R1:g0/0'], ['R1:g0/1', 'R2:g0/1'], ['R2:g0/0', 'PC3']],
    tasks: [
      { text: 'On R1, keep `172.16.10.1` to `172.16.10.9` and `172.16.20.1` to `172.16.20.9` out of the pools.', check: (t) => ['172.16.10.1', '172.16.10.9', '172.16.20.1', '172.16.20.9'].every((ip) => t.excluded('R1', ip)) && !t.excluded('R1', '172.16.10.10') && !t.excluded('R1', '172.16.20.10') },
      { text: 'On R1, create the pool `SALES` for 172.16.10.0/24 with the default router `172.16.10.1` and the DNS server `172.16.10.5`.', check: (t) => { const pools = t.cfg('R1').dhcp.pools, p = pools[t.findName(pools, 'SALES')]; return !!p && p.net === '172.16.10.0' && p.mask === '255.255.255.0' && p.router.includes('172.16.10.1') && p.dns.includes('172.16.10.5'); } },
      { text: 'On R1, create the pool `SUPPORT` for 172.16.20.0/24 with the default router `172.16.20.1`.', check: (t) => { const pools = t.cfg('R1').dhcp.pools, p = pools[t.findName(pools, 'SUPPORT')]; return !!p && p.net === '172.16.20.0' && p.mask === '255.255.255.0' && p.router.includes('172.16.20.1'); } },
      { text: 'On R2, relay the DHCP requests of its LAN to R1 at `10.0.12.1`.', check: (t) => t.helper('R2', 'g0/0', '10.0.12.1') },
      { text: 'Result: PC1 and PC2 lease addresses from `SALES`, PC3 leases one from `SUPPORT`, and PC3 reaches PC1.', check: (t) => ['PC1', 'PC2'].every((p) => t.pcLease(p, '172.16.10.')) && t.pcLease('PC3', '172.16.20.') && t.ping('PC3', t.dev('PC1').rt.lease.ip) },
    ],
    solution: [
      { dev: 'R1', cli: 'enable\nconfigure terminal\nip dhcp excluded-address 172.16.10.1 172.16.10.9\nip dhcp excluded-address 172.16.20.1 172.16.20.9\nip dhcp pool SALES\nnetwork 172.16.10.0 255.255.255.0\ndefault-router 172.16.10.1\ndns-server 172.16.10.5\nip dhcp pool SUPPORT\nnetwork 172.16.20.0 255.255.255.0\ndefault-router 172.16.20.1\nend' },
      { dev: 'R2', cli: 'enable\nconfigure terminal\ninterface g0/0\nip helper-address 10.0.12.1\nend' },
      { renew: 'PC1' }, { renew: 'PC2' }, { renew: 'PC3' },
    ],
  },
  {
    id: 'exam-acl', title: 'Extended and standard ACLs', domain: 5, topic: 'ACLs', level: 'Exam', minutes: 12, obj: ['5.6'],
    summary: 'A named extended ACL near the source, and a standard ACL that limits VTY access.',
    intro: [
      'The server `172.16.1.10` must be protected. Users are in 192.168.10.0/24: PC1 is `192.168.10.10` and PC2 is `192.168.10.20`. R1 accepts Telnet with the line password `Vty-Pass1`.',
      'Write the ACLs so that they enforce exactly the rules given, and apply each where the task says.',
    ],
    devices: [
      { id: 'PC1', model: 'PC', x: 12, y: 85, pc: PC('192.168.10.10', '192.168.10.1') },
      { id: 'PC2', model: 'PC', x: 38, y: 85, pc: PC('192.168.10.20', '192.168.10.1') },
      { id: 'SW1', model: '2960', x: 25, y: 30, init: 'hostname SW1' },
      { id: 'R1', model: '2911', x: 55, y: 30, init: 'hostname R1\n' + IFC('g0/0', '192.168.10.1') + '\n' + IFC('g0/1', '172.16.1.1') + '\nline vty 0 4\npassword Vty-Pass1\nlogin\ntransport input telnet' },
      { id: 'Srv', model: 'Server', x: 88, y: 30, label: 'Server', pc: PC('172.16.1.10', '172.16.1.1') },
    ],
    links: [['PC1', 'SW1:f0/1'], ['PC2', 'SW1:f0/2'], ['SW1:g0/1', 'R1:g0/0'], ['R1:g0/1', 'Srv']],
    tasks: [
      { text: 'Create the named extended ACL `SERVER-IN` with these rules: PC2 may not reach the server at all; the other hosts of 192.168.10.0/24 may reach only the server’s web service (TCP 80); all other traffic is permitted.', check: (t) => !t.aclPermits('R1', 'SERVER-IN', { src: '192.168.10.20', dst: '172.16.1.10', proto: 'tcp', dport: 80 }) && t.aclPermits('R1', 'SERVER-IN', { src: '192.168.10.10', dst: '172.16.1.10', proto: 'tcp', dport: 80 }) && !t.aclPermits('R1', 'SERVER-IN', { src: '192.168.10.10', dst: '172.16.1.10', proto: 'icmp', icmp: 'echo' }) && !t.aclPermits('R1', 'SERVER-IN', { src: '192.168.10.10', dst: '172.16.1.10', proto: 'tcp', dport: 23 }) && t.aclPermits('R1', 'SERVER-IN', { src: '192.168.10.10', dst: '172.16.1.1', proto: 'icmp', icmp: 'echo' }) },
      { text: 'Apply `SERVER-IN` on R1 where it stops the traffic closest to its source.', check: (t) => t.aclOn('R1', 'g0/0', 'in', 'SERVER-IN') },
      { text: 'Create the standard ACL `VTY-ADMIN` that permits only PC1, and use it to limit Telnet access to R1’s VTY lines 0 to 4.', check: (t) => t.vty('R1').every((l) => t.sameName(l.acIn, 'VTY-ADMIN', t.cfg('R1').acls)) && t.aclPermits('R1', 'VTY-ADMIN', { src: '192.168.10.10' }) && !t.aclPermits('R1', 'VTY-ADMIN', { src: '192.168.10.20' }) },
      { text: 'Result: PC1 opens the server’s web page but cannot ping it, PC2 cannot open it, PC1 can still ping `172.16.1.1`, and only PC1 can Telnet to R1.', check: (t) => t.tcp('PC1', '172.16.1.10', 80) && !t.ping('PC1', '172.16.1.10') && !t.tcp('PC2', '172.16.1.10', 80) && t.ping('PC1', '172.16.1.1') && t.remote('PC1', '192.168.10.1', 'telnet') && !t.remote('PC2', '192.168.10.1', 'telnet') },
    ],
    solution: [
      { dev: 'R1', cli: 'enable\nconfigure terminal\nip access-list extended SERVER-IN\ndeny ip host 192.168.10.20 host 172.16.1.10\npermit tcp 192.168.10.0 0.0.0.255 host 172.16.1.10 eq www\ndeny ip any host 172.16.1.10\npermit ip any any\nexit\ninterface g0/0\nip access-group SERVER-IN in\nexit\nip access-list standard VTY-ADMIN\npermit host 192.168.10.10\nexit\nline vty 0 4\naccess-class VTY-ADMIN in\nend' },
    ],
  },
  {
    id: 'exam-secure', title: 'Device access and port security', domain: 5, topic: 'Device security', level: 'Exam', minutes: 12, obj: ['5.3', '4.8', '5.7'],
    summary: 'An enable secret, password encryption, a local admin, SSH version 2 and sticky port security.',
    intro: [
      'Secure the access switch SW1. Its management address is `192.168.1.2` in VLAN 1. The Admin PC on Fa0/24 manages it; PC1 and PC2 are user ports.',
      'Use exactly the names and passwords given.',
    ],
    devices: [
      { id: 'SW1', model: '2960', x: 50, y: 25, init: SW('SW1', 'interface vlan 1\nip address 192.168.1.2 255.255.255.0\nno shutdown') },
      { id: 'PC1', model: 'PC', x: 15, y: 78, pc: PC('192.168.1.11') },
      { id: 'PC2', model: 'PC', x: 50, y: 78, pc: PC('192.168.1.12') },
      { id: 'Admin', model: 'PC', x: 85, y: 78, pc: PC('192.168.1.100') },
    ],
    links: [['SW1:f0/1', 'PC1'], ['SW1:f0/2', 'PC2'], ['SW1:f0/24', 'Admin']],
    tasks: [
      { text: 'Protect privileged EXEC mode with the secret `Exam-En4ble`, and encrypt every plain-text password in the configuration.', check: (t) => t.secret('SW1', 'Exam-En4ble') && t.pwEnc('SW1') },
      { text: 'Create the local user `netadmin` with privilege level 15 and the secret `Adm1n-Pass`.', check: (t) => { const u = t.cfg('SW1').users.netadmin; return t.user('SW1', 'netadmin', 15) && !!u.secret && u.secret.pw === 'Adm1n-Pass'; } },
      { text: 'Prepare SSH: set the domain name `exam.lab`, generate a 2048-bit RSA key pair and allow only SSH version 2.', check: (t) => t.sameName(t.cfg('SW1').domainName, 'exam.lab') && !!t.cfg('SW1').rsa && t.cfg('SW1').rsa.bits >= 2048 && t.cfg('SW1').sshVer === 2 },
      { text: 'On VTY lines 0 to 15, use the local user database and accept SSH only.', check: (t) => t.vty('SW1', 0, 15).every((l) => l.login === 'local' && !!l.transport && l.transport.join() === 'ssh') },
      { text: 'Make Fa0/1 and Fa0/2 static access ports with port security: one MAC address at most, learned sticky, and a violation drops and logs the frames without disabling the port.', check: (t) => ['f0/1', 'f0/2'].every((p) => { const i = t.icfg('SW1', p); return i.mode === 'access' && t.portSec('SW1', p) && i.ps.max === 1 && i.ps.stickyOn && i.ps.viol === 'restrict'; }) },
      { text: 'Result: the Admin PC can open an SSH session to SW1, and Telnet to SW1 is refused.', check: (t) => t.remote('Admin', '192.168.1.2', 'ssh') && !t.remote('Admin', '192.168.1.2', 'telnet') },
    ],
    solution: [
      { dev: 'SW1', cli: 'enable\nconfigure terminal\nenable secret Exam-En4ble\nservice password-encryption\nusername netadmin privilege 15 secret Adm1n-Pass\nip domain-name exam.lab\ncrypto key generate rsa modulus 2048\nip ssh version 2\nline vty 0 15\nlogin local\ntransport input ssh\nexit\ninterface range f0/1 - 2\nswitchport mode access\nswitchport port-security\nswitchport port-security maximum 1\nswitchport port-security mac-address sticky\nswitchport port-security violation restrict\nend' },
    ],
  },
];
