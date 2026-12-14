// Mega labs: long, multi-part builds that combine many CCNA topics on one network.
import { PC, IFC, P30 } from './helpers.js';
const ALL = (list, fn) => list.every(fn);
// ---------------------------------------------------------------- campus
const ACC = ['ASW1', 'ASW2'];
const DIS = ['DSW1', 'DSW2'];
const SWS = [...ACC, ...DIS];
const VL = { 10: 'STAFF', 20: 'GUEST', 99: 'MGMT', 1000: 'NATIVE' };
// every trunk end: [switch, port]
const TRUNKS = [['DSW1', 'Port-channel1'], ['DSW2', 'Port-channel1'], ['DSW1', 'g1/0/4'], ['DSW1', 'g1/0/5'], ['DSW2', 'g1/0/4'], ['DSW2', 'g1/0/5'], ['ASW1', 'g0/1'], ['ASW1', 'g0/2'], ['ASW2', 'g0/1'], ['ASW2', 'g0/2']];
const trunkOk = (t, [d, p]) => t.trunkMode(d, p) && t.noneg(d, p) && t.native(d, p, 1000) && t.allowedOnly(d, p, [10, 20, 99, 1000]) && t.trunk(d, p);
const hsrpCfg = (t, d, vlan, grp) => { const h = t.icfg(d, 'Vlan' + vlan) && t.icfg(d, 'Vlan' + vlan).hsrp; return !!h && h.ver === 2 && !!h.groups[grp] && h.groups[grp].vip === `10.10.${vlan}.1`; };
const hsrpPrio = (t, d, vlan, grp) => { const g = t.icfg(d, 'Vlan' + vlan).hsrp.groups[grp]; return { prio: g.prio == null ? 100 : g.prio, pre: !!g.preempt }; };
const PCS = [['PC1', '10.10.10.'], ['PC2', '10.10.20.'], ['PC3', '10.10.10.'], ['PC4', '10.10.20.']];
const accessCli = (name, mgmt) => `enable
configure terminal
vlan 10
name STAFF
vlan 20
name GUEST
vlan 99
name MGMT
vlan 1000
name NATIVE
exit
interface f0/1
switchport mode access
switchport access vlan 10
spanning-tree portfast
spanning-tree bpduguard enable
interface f0/2
switchport mode access
switchport access vlan 20
spanning-tree portfast
spanning-tree bpduguard enable
interface range f0/3 - 24
shutdown
interface range g0/1 - 2
switchport mode trunk
switchport nonegotiate
switchport trunk native vlan 1000
switchport trunk allowed vlan 10,20,99,1000
exit
spanning-tree mode rapid-pvst
interface vlan 99
ip address 10.10.99.${mgmt} 255.255.255.0
no shutdown
exit
ip default-gateway 10.10.99.1
end`;
const distCli = (me, ip, rid, r1ip, prim, sec, act) => `enable
configure terminal
vlan 10
name STAFF
vlan 20
name GUEST
vlan 99
name MGMT
vlan 1000
name NATIVE
exit
interface range g1/0/2 - 3
channel-group 1 mode active
interface port-channel 1
switchport trunk encapsulation dot1q
switchport mode trunk
switchport nonegotiate
switchport trunk native vlan 1000
switchport trunk allowed vlan 10,20,99,1000
interface range g1/0/4 - 5
switchport trunk encapsulation dot1q
switchport mode trunk
switchport nonegotiate
switchport trunk native vlan 1000
switchport trunk allowed vlan 10,20,99,1000
exit
spanning-tree mode rapid-pvst
spanning-tree vlan ${prim} root primary
spanning-tree vlan ${sec} root secondary
ip routing
${[10, 20, 99].map((v) => `interface vlan ${v}
ip address 10.10.${v}.${ip} 255.255.255.0
standby version 2
standby ${v} ip 10.10.${v}.1
${act.includes(v) ? `standby ${v} priority 110\n` : ''}standby ${v} preempt
${v !== 99 ? 'ip helper-address 10.0.0.1\n' : ''}no shutdown`).join('\n')}
interface g1/0/1
no switchport
ip address ${r1ip} 255.255.255.252
no shutdown
exit
router ospf 1
router-id ${rid}
network 10.0.0.0 0.0.0.7 area 0
network 10.10.0.0 0.0.255.255 area 0
passive-interface vlan 10
passive-interface vlan 20
passive-interface vlan 99
end`;
const campus = {
  id: 'mega-campus', title: 'Mega lab: build a two-tier campus', domain: 3, topic: 'Mega lab', level: 'Challenge', minutes: 120,
  summary: 'Eleven devices, six parts: VLANs, LACP, static trunks, Rapid PVST+, SVIs with HSRPv2, OSPF, DHCP relay, PAT and a failover test.',
  intro: [
    'You are building a small campus from bare switches. Two **access switches** (ASW1, ASW2) connect the PCs. Two **distribution multilayer switches** (DSW1, DSW2) route between the VLANs and share each gateway with **HSRP**. R1 is the edge router: it runs **OSPF** with the distribution switches, hands out addresses with **DHCP** and translates everything to its ISP address with **PAT**. Hostnames are set; everything else is up to you.',
    'VLANs: 10 `STAFF` (10.10.10.0/24), 20 `GUEST` (10.10.20.0/24), 99 `MGMT` (10.10.99.0/24) and 1000 `NATIVE` (no hosts, native VLAN only). In each /24, DSW1 uses **.2**, DSW2 **.3** and the HSRP virtual gateway is **.1**.',
    'Routed links: R1 G0/1 `10.0.0.1/30` to DSW1 G1/0/1 `10.0.0.2/30`, R1 G0/2 `10.0.0.5/30` to DSW2 G1/0/1 `10.0.0.6/30`, R1 G0/0 `198.51.100.2/30` to the ISP at `198.51.100.1`. The ISP and its web server (`203.0.113.80`) are already configured and know nothing about your 10.x networks.',
    'Work part by part and check the tasks as you go. On the 3650s, set `switchport trunk encapsulation dot1q` before `switchport mode trunk`. Take your time: this is a long one.',
  ],
  devices: [
    { id: 'ISP', model: '2911', x: 72, y: 4, init: 'hostname ISP\n' + IFC('g0/0', '198.51.100.1', P30) + '\n' + IFC('g0/1', '203.0.113.1') },
    { id: 'Web', model: 'Server', x: 94, y: 4, label: 'www 203.0.113.80', pc: { ...PC('203.0.113.80', '203.0.113.1'), svc: { http: true, https: true } } },
    { id: 'R1', model: '2911', x: 45, y: 22, init: 'hostname R1' },
    { id: 'DSW1', model: '3650', x: 22, y: 46, init: 'hostname DSW1' },
    { id: 'DSW2', model: '3650', x: 68, y: 46, init: 'hostname DSW2' },
    { id: 'ASW1', model: '2960', x: 22, y: 70, init: 'hostname ASW1' },
    { id: 'ASW2', model: '2960', x: 68, y: 70, init: 'hostname ASW2' },
    { id: 'PC1', model: 'PC', x: 8, y: 94, pc: { dhcp: true } },
    { id: 'PC2', model: 'PC', x: 34, y: 94, pc: { dhcp: true } },
    { id: 'PC3', model: 'PC', x: 56, y: 94, pc: { dhcp: true } },
    { id: 'PC4', model: 'PC', x: 82, y: 94, pc: { dhcp: true } },
  ],
  links: [
    ['ISP:g0/1', 'Web'], ['ISP:g0/0', 'R1:g0/0'], ['R1:g0/1', 'DSW1:g1/0/1'], ['R1:g0/2', 'DSW2:g1/0/1'],
    ['DSW1:g1/0/2', 'DSW2:g1/0/2'], ['DSW1:g1/0/3', 'DSW2:g1/0/3'],
    ['DSW1:g1/0/4', 'ASW1:g0/1'], ['DSW2:g1/0/4', 'ASW1:g0/2'], ['DSW1:g1/0/5', 'ASW2:g0/1'], ['DSW2:g1/0/5', 'ASW2:g0/2'],
    ['ASW1:f0/1', 'PC1'], ['ASW1:f0/2', 'PC2'], ['ASW2:f0/1', 'PC3'], ['ASW2:f0/2', 'PC4'],
  ],
  tasks: [
    { section: 'Part 1: Access layer' },
    { text: 'On ASW1 and ASW2 create VLAN 10 `STAFF`, VLAN 20 `GUEST`, VLAN 99 `MGMT` and VLAN 1000 `NATIVE`.', hint: '`vlan 10` → `name STAFF`, and so on. `show vlan brief` to check.', check: (t) => ALL(ACC, (s) => Object.entries(VL).every(([v, n]) => t.vlanName(s, +v, n))) },
    { text: 'On both access switches, make Fa0/1 a static access port in VLAN 10 and Fa0/2 a static access port in VLAN 20, each with PortFast and BPDU Guard.', hint: '`switchport mode access`, `switchport access vlan 10`, `spanning-tree portfast`, `spanning-tree bpduguard enable`', check: (t) => ALL(ACC, (s) => t.accessPort(s, 'f0/1', 10) && t.accessPort(s, 'f0/2', 20) && ['f0/1', 'f0/2'].every((p) => t.portfast(s, p) && t.bpduguard(s, p))) },
    { text: 'Shut down every unused FastEthernet port (Fa0/3 to Fa0/24) on both access switches.', hint: '`interface range f0/3 - 24` → `shutdown`', check: (t) => ALL(ACC, (s) => Array.from({ length: 22 }, (_, k) => `f0/${k + 3}`).every((p) => t.ifShut(s, p))) },
    { section: 'Part 2: Distribution and trunks' },
    { text: 'Create the same four VLANs on DSW1 and DSW2.', check: (t) => ALL(DIS, (s) => Object.entries(VL).every(([v, n]) => t.vlanName(s, +v, n))) },
    { text: 'Bundle G1/0/2 and G1/0/3 between DSW1 and DSW2 into Port-channel 1 with LACP, active on both sides.', hint: '`interface range g1/0/2 - 3` → `channel-group 1 mode active`. Check with `show etherchannel summary`.', check: (t) => t.ecUp('DSW1', 1) && t.ecUp('DSW2', 1) && t.ecMode('DSW1', 1, ['active']) && t.ecMode('DSW2', 1, ['active']) },
    { text: 'Make Po1 and all four distribution-to-access links static 802.1Q trunks: DTP off, native VLAN 1000, allowed VLANs 10, 20, 99 and 1000 only (both ends of every link).', hint: 'Configure Po1 as the interface, not its members. `switchport mode trunk`, `switchport nonegotiate`, `switchport trunk native vlan 1000`, `switchport trunk allowed vlan 10,20,99,1000`.', check: (t) => TRUNKS.every((x) => trunkOk(t, x)) },
    { text: 'Run Rapid PVST+ on all four switches.', check: (t) => ALL(SWS, (s) => t.stpMode(s, 'rapid-pvst')) },
    { text: 'Make DSW1 the primary root bridge for VLANs 10 and 99 and the secondary root for VLAN 20. Make DSW2 the primary root for VLAN 20 and the secondary root for VLANs 10 and 99.', hint: '`spanning-tree vlan 10,99 root primary` and `spanning-tree vlan 20 root secondary` on DSW1; the mirror image on DSW2.', check: (t) => t.stpRoot('DSW1', 10) && t.stpRoot('DSW1', 99) && t.stpRoot('DSW2', 20) && t.cfg('DSW1').stp.prio[20] === 28672 && t.cfg('DSW2').stp.prio[10] === 28672 && t.cfg('DSW2').stp.prio[99] === 28672 },
    { section: 'Part 3: Gateways and HSRP' },
    { text: 'Enable IP routing on both distribution switches and create SVIs for VLANs 10, 20 and 99: DSW1 is .2 and DSW2 is .3 in each subnet. All six SVIs must be up/up.', check: (t) => ALL(DIS, (s) => t.cfg(s).ipRouting) && [10, 20, 99].every((v) => t.ifIp('DSW1', 'Vlan' + v, `10.10.${v}.2`) && t.ifIp('DSW2', 'Vlan' + v, `10.10.${v}.3`) && t.ifUp('DSW1', 'Vlan' + v) && t.ifUp('DSW2', 'Vlan' + v)) },
    { text: 'Configure HSRP version 2 on every SVI, using the VLAN number as the group number and .1 as the virtual IP.', hint: '`standby version 2`, `standby 10 ip 10.10.10.1`', check: (t) => ALL(DIS, (s) => [10, 20, 99].every((v) => hsrpCfg(t, s, v, v))) },
    { text: 'Make the active gateway follow the root bridge: DSW1 Active for VLANs 10 and 99, DSW2 Active for VLAN 20. Use priority 110 on the active switch and preempt on both.', hint: '`standby 10 priority 110`, `standby 10 preempt`', check: (t) => [[10, 'DSW1', 'DSW2'], [99, 'DSW1', 'DSW2'], [20, 'DSW2', 'DSW1']].every(([v, a, b]) => t.hsrp(a, 'Vlan' + v, v) === 'Active' && t.hsrp(b, 'Vlan' + v, v) === 'Standby' && hsrpPrio(t, a, v, v).prio === 110 && hsrpPrio(t, a, v, v).pre && hsrpPrio(t, b, v, v).pre) },
    { text: 'Give the access switches management addresses in VLAN 99: ASW1 `10.10.99.11/24` and ASW2 `10.10.99.12/24`, each with default gateway `10.10.99.1`. Then ping the gateway from both switches.', hint: '`interface vlan 99` → `ip address …` → `no shutdown`, then `ip default-gateway 10.10.99.1`.', check: (t) => t.ifIp('ASW1', 'Vlan99', '10.10.99.11') && t.ifIp('ASW2', 'Vlan99', '10.10.99.12') && ALL(ACC, (s) => t.cfg(s).defaultGw === '10.10.99.1' && t.pinged(s, '10.10.99.1')) },
    { section: 'Part 4: Routing' },
    { text: 'Address the routed links from the intro: R1 G0/0, G0/1 and G0/2, and G1/0/1 on each distribution switch as a routed port. All must be up/up.', hint: 'On the 3650s: `interface g1/0/1` → `no switchport` → `ip address 10.0.0.2 255.255.255.252`.', check: (t) => t.ifIp('R1', 'g0/0', '198.51.100.2') && t.ifIp('R1', 'g0/1', '10.0.0.1') && t.ifIp('R1', 'g0/2', '10.0.0.5') && t.ifIp('DSW1', 'g1/0/1', '10.0.0.2') && t.ifIp('DSW2', 'g1/0/1', '10.0.0.6') && ALL(DIS, (s) => t.icfg(s, 'g1/0/1').sw === false && t.ifUp(s, 'g1/0/1')) && ['g0/0', 'g0/1', 'g0/2'].every((p) => t.ifUp('R1', p)) },
    { text: 'Run OSPF process 1 in area 0 on R1, DSW1 and DSW2, with router IDs 1.1.1.1, 2.2.2.2 and 3.3.3.3. Advertise the two /30 links and every SVI subnet. R1 must see both distribution switches as FULL neighbours.', hint: '`router ospf 1` → `router-id 2.2.2.2` → `network 10.0.0.0 0.0.0.7 area 0` → `network 10.10.0.0 0.0.255.255 area 0`', check: (t) => t.ospfRid('R1', '1.1.1.1') && t.ospfRid('DSW1', '2.2.2.2') && t.ospfRid('DSW2', '3.3.3.3') && t.ospfNbr('R1', '2.2.2.2') && t.ospfNbr('R1', '3.3.3.3') && [10, 20, 99].every((v) => t.route('R1', `10.10.${v}.0/24`, 'O')) },
    { text: 'Stop OSPF neighbours forming over the user VLANs: make the SVIs passive on both distribution switches.', hint: '`passive-interface vlan 10` (and 20, 99) under `router ospf 1`.', check: (t) => ALL(DIS, (s) => [10, 20, 99].every((v) => t.passive(s, 'Vlan' + v))) && !t.ospfNbr('DSW1', '3.3.3.3') },
    { text: 'Give R1 a default route to the ISP and advertise it into OSPF. DSW1 and DSW2 learn it as an external route.', hint: '`ip route 0.0.0.0 0.0.0.0 198.51.100.1`, then `default-information originate` under `router ospf 1`.', check: (t) => t.routeVia('R1', '0.0.0.0/0', '198.51.100.1') && ALL(DIS, (s) => t.route(s, '0.0.0.0/0', 'O')) },
    { section: 'Part 5: DHCP and Internet access' },
    { text: 'Make R1 the DHCP server: pool `STAFF` for 10.10.10.0/24 and pool `GUEST` for 10.10.20.0/24, each with default router .1. Exclude .1 to .10 in both subnets.', hint: '`ip dhcp excluded-address 10.10.10.1 10.10.10.10`, `ip dhcp pool STAFF` → `network 10.10.10.0 255.255.255.0` → `default-router 10.10.10.1`', check: (t) => [['STAFF', 10], ['GUEST', 20]].every(([n, v]) => { const p = t.cfg('R1').dhcp.pools[n]; return !!p && p.net === `10.10.${v}.0` && (p.router || []).includes(`10.10.${v}.1`); }) && ['10.10.10.1', '10.10.10.10', '10.10.20.1', '10.10.20.10'].every((ip) => t.excluded('R1', ip)) },
    { text: 'Relay DHCP to R1 (`10.0.0.1`) from the VLAN 10 and 20 SVIs on both distribution switches. Then renew all four PCs (`ipconfig /renew`): each must lease an address in its own VLAN.', hint: '`ip helper-address 10.0.0.1` on `interface vlan 10` and `interface vlan 20`.', check: (t) => ALL(DIS, (s) => [10, 20].every((v) => t.helper(s, 'Vlan' + v, '10.0.0.1'))) && PCS.every(([p, pre]) => t.pcLease(p, pre)) },
    { text: 'Configure PAT on R1: translate 10.10.0.0/16 to the G0/0 address. Then check that every PC can ping the web server at `203.0.113.80`.', hint: '`access-list 1 permit 10.10.0.0 0.0.255.255`, `ip nat inside source list 1 interface g0/0 overload`, `ip nat inside` on G0/1 and G0/2, `ip nat outside` on G0/0.', check: (t) => t.natSide('R1', 'g0/0', 'outside') && t.natSide('R1', 'g0/1', 'inside') && t.natSide('R1', 'g0/2', 'inside') && t.tested(PCS.map(([p]) => p), '203.0.113.80') },
    { section: 'Part 6: Prove the redundancy' },
    { text: 'Fail DSW1: shut down G1/0/1 to G1/0/5. Check that DSW2 becomes Active for all three VLANs and that every PC can still ping the web server.', hint: '`interface range g1/0/1 - 5` → `shutdown` on DSW1, then watch `show standby brief` on DSW2.', check: (t) => Array.from({ length: 5 }, (_, k) => `g1/0/${k + 1}`).every((p) => t.ifShut('DSW1', p)) && [10, 20, 99].every((v) => t.hsrp('DSW2', 'Vlan' + v, v) === 'Active') && t.tested(PCS.map(([p]) => p), '203.0.113.80') },
    { text: 'Bring DSW1’s interfaces back up. Because of preempt, DSW1 takes the Active role back for VLANs 10 and 99.', check: (t) => Array.from({ length: 5 }, (_, k) => `g1/0/${k + 1}`).every((p) => !t.ifShut('DSW1', p)) && t.hsrp('DSW1', 'Vlan10', 10) === 'Active' && t.hsrp('DSW1', 'Vlan99', 99) === 'Active' && t.hsrp('DSW2', 'Vlan20', 20) === 'Active' },
    { type: 'mcq', text: 'With `default-information originate` on R1, which code does `show ip route` on DSW1 give the default route?', options: ['S*', 'O*E2', 'O IA', 'D*EX'], answer: 1, why: 'A default route redistributed into OSPF is an external type 2 route by default; the asterisk marks the candidate default.' },
    { type: 'mcq', text: 'Why line up the STP root bridge and the HSRP active router for each VLAN?', options: ['HSRP will not start unless the active router is also the root bridge', 'So frames to the gateway take the direct link from the access switch instead of crossing the other distribution switch', 'Rapid PVST+ needs the root bridge to own the VLAN SVI', 'It stops the Port-channel from load-balancing the VLANs'], answer: 1, why: 'If the active gateway were on the non-root switch, the access switch would block its direct uplink to it, so every packet to the gateway would detour through the root and across Po1.' },
  ],
  solution: [
    { dev: 'ASW1', cli: accessCli('ASW1', 11) },
    { dev: 'ASW2', cli: accessCli('ASW2', 12) },
    { dev: 'DSW1', cli: distCli('DSW1', 2, '2.2.2.2', '10.0.0.2', '10,99', '20', [10, 99]) },
    { dev: 'ASW1', cli: 'ping 10.10.99.1' },
    { dev: 'ASW2', cli: 'ping 10.10.99.1' },
    { dev: 'DSW2', cli: distCli('DSW2', 3, '3.3.3.3', '10.0.0.6', '20', '10,99', [20]) },
    { dev: 'R1', cli: `enable
configure terminal
${IFC('g0/0', '198.51.100.2', P30)}
${IFC('g0/1', '10.0.0.1', P30)}
${IFC('g0/2', '10.0.0.5', P30)}
exit
router ospf 1
router-id 1.1.1.1
network 10.0.0.0 0.0.0.7 area 0
default-information originate
exit
ip route 0.0.0.0 0.0.0.0 198.51.100.1
ip dhcp excluded-address 10.10.10.1 10.10.10.10
ip dhcp excluded-address 10.10.20.1 10.10.20.10
ip dhcp pool STAFF
network 10.10.10.0 255.255.255.0
default-router 10.10.10.1
ip dhcp pool GUEST
network 10.10.20.0 255.255.255.0
default-router 10.10.20.1
exit
access-list 1 permit 10.10.0.0 0.0.255.255
ip nat inside source list 1 interface g0/0 overload
interface g0/0
ip nat outside
interface range g0/1 - 2
ip nat inside
end` },
    { renew: 'PC1' }, { renew: 'PC2' }, { renew: 'PC3' }, { renew: 'PC4' }, { dev: 'PC1', cli: 'ping 203.0.113.80' },
    { dev: 'DSW1', cli: 'enable\nconfigure terminal\ninterface range g1/0/1 - 5\nshutdown\nend' },
    { dev: 'PC1', cli: 'ping 203.0.113.80' },
    { dev: 'DSW1', cli: 'enable\nconfigure terminal\ninterface range g1/0/1 - 5\nno shutdown\nend' },
  ],
  takeaways: [
    'Build bottom-up and verify each layer: VLANs and trunks (`show interfaces trunk`), then STP (`show spanning-tree`), then gateways (`show standby brief`), then routing (`show ip route`).',
    'Put the STP root and the HSRP active router on the same switch for each VLAN, and split VLANs between the two distribution switches to use both.',
    'Passive interfaces keep OSPF off user VLANs while still advertising them.',
    'Preempt is what lets the preferred gateway take its role back after a failure.',
  ],
};
// ---------------------------------------------------------------- VTP, no DTP and static routing
const TR2 = [['SW1', 'g0/2'], ['SW2', 'g0/1'], ['SW2', 'g0/2'], ['SW3', 'g0/1']];
const SRV = '172.16.30.100';
const r2r3 = 'hostname R2\n' + IFC('g0/0', '10.1.12.2', P30) + '\n' + IFC('g0/1', '10.1.23.1', P30) + '\ninterface loopback0\nip address 198.51.100.1 255.255.255.255';
const sw2cli = (name, mgmt) => `interface vlan 99
ip address 192.168.99.${mgmt} 255.255.255.0
no shutdown
exit
ip default-gateway 192.168.99.1`;
const branch = {
  id: 'mega-static', title: 'Mega lab: static trunks, VTP and static routing', domain: 3, topic: 'Mega lab', level: 'Challenge', minutes: 90,
  summary: 'Lock trunks down with DTP off, run VTP across a transparent switch, route with router-on-a-stick and build a static network with summary and floating routes.',
  intro: [
    'Three branch switches hang off R1, which routes the VLANs over one link (**router-on-a-stick**). R1 reaches the data-centre router R3 through R2, plus a direct **backup link**. There is no routing protocol: every path is a **static route**.',
    '**DTP** is on by default and lets an attacker negotiate a trunk, so production trunks are hard-coded with `switchport mode trunk` and DTP is silenced with `switchport nonegotiate`. Host ports are static access ports.',
    '**VTP** copies VLANs from a server to clients over trunks. A **transparent** switch keeps its own VLAN database (revision 0) and only relays VTP messages, so it still needs the VLANs created locally to carry their traffic. Neither DTP nor VTP is named in the v1.1 topics, but both are closely related and can come up.',
    'VLANs: 10 `SALES` 192.168.10.0/24, 20 `ENG` 192.168.20.0/24, 99 `MGMT` 192.168.99.0/24, gateway .1 on R1. Links: R1 G0/1 `10.1.12.1/30` to R2 (`10.1.12.2`), R1 G0/2 `10.1.13.1/30` to R3 G0/2 (`10.1.13.2`, backup), R2 G0/1 `10.1.23.1/30` to R3 (`10.1.23.2`). R2 and R3 are addressed already; R2 also has a loopback `198.51.100.1` standing in for the Internet.',
  ],
  devices: [
    { id: 'R2', model: '2911', x: 50, y: 6, label: 'R2 (WAN)', init: r2r3 },
    { id: 'R1', model: '2911', x: 22, y: 30, init: 'hostname R1' },
    { id: 'R3', model: '2911', x: 78, y: 30, init: 'hostname R3\n' + IFC('g0/0', '10.1.23.2', P30) + '\n' + IFC('g0/1', '172.16.30.1') + '\n' + IFC('g0/2', '10.1.13.2', P30) },
    { id: 'Srv', model: 'Server', x: 92, y: 62, label: 'Server 172.16.30.100', pc: PC(SRV, '172.16.30.1') },
    { id: 'SW1', model: '2960', x: 22, y: 54, init: 'hostname SW1' },
    { id: 'SW2', model: '2960', x: 10, y: 72, init: 'hostname SW2' },
    { id: 'SW3', model: '2960', x: 46, y: 72, init: 'hostname SW3' },
    { id: 'PC1', model: 'PC', x: 8, y: 96, pc: PC('192.168.10.11', '192.168.10.1') },
    { id: 'PC2', model: 'PC', x: 36, y: 96, pc: PC('192.168.20.12', '192.168.20.1') },
    { id: 'PC3', model: 'PC', x: 58, y: 96, pc: PC('192.168.10.13', '192.168.10.1') },
  ],
  links: [['R1:g0/1', 'R2:g0/0'], ['R2:g0/1', 'R3:g0/0'], ['R1:g0/2', 'R3:g0/2'], ['R3:g0/1', 'Srv'], ['R1:g0/0', 'SW1:g0/1'], ['SW1:g0/2', 'SW2:g0/1'], ['SW2:g0/2', 'SW3:g0/1'], ['SW2:f0/1', 'PC1'], ['SW3:f0/1', 'PC2'], ['SW3:f0/2', 'PC3']],
  tasks: [
    { section: 'Part 1: Turn DTP off' },
    { text: 'Right now the switch-to-switch links are plain access links: every port is `dynamic auto`, and two auto ports never form a trunk. Confirm with `show interfaces trunk` on SW2.', info: true, check: () => true },
    { text: 'Make SW1–SW2 and SW2–SW3 static 802.1Q trunks with DTP turned off at both ends.', hint: '`switchport mode trunk` then `switchport nonegotiate` on SW1 G0/2, SW2 G0/1, SW2 G0/2 and SW3 G0/1.', check: (t) => TR2.every(([d, p]) => t.trunkMode(d, p) && t.noneg(d, p) && t.trunk(d, p)) },
    { text: 'SW1 G0/1 faces R1, which never speaks DTP: make it a static trunk with DTP off as well.', check: (t) => t.trunkMode('SW1', 'g0/1') && t.noneg('SW1', 'g0/1') },
    { type: 'ask', text: 'What does `show interfaces g0/2 switchport` on SW1 now report for "Negotiation of Trunking"?', check: (t, a) => /^off$/i.test(String(a || '').trim()) && t.noneg('SW1', 'g0/2') },
    { section: 'Part 2: VTP' },
    { text: 'Make SW1 the VTP server for domain `BRANCH`, with VTP version 2 and password `cisco123`.', hint: '`vtp domain BRANCH`, `vtp version 2`, `vtp password cisco123` (server is the default mode).', check: (t) => { const v = t.vtp('SW1'); return v.domain === 'BRANCH' && v.ver === 2 && v.pw === 'cisco123' && v.mode === 'server'; } },
    { text: 'Make SW3 a VTP client in the same domain, with the same password.', check: (t) => { const v = t.vtp('SW3'); return v.domain === 'BRANCH' && v.pw === 'cisco123' && v.mode === 'client'; } },
    { text: 'Keep SW2 out of VTP updates: make it a transparent switch in domain `BRANCH`.', hint: '`vtp domain BRANCH`, `vtp mode transparent`', check: (t) => { const v = t.vtp('SW2'); return v.domain === 'BRANCH' && v.mode === 'transparent'; } },
    { text: 'On SW1, create VLAN 10 `SALES`, VLAN 20 `ENG` and VLAN 99 `MGMT`. Check that they reach SW3 through the transparent SW2.', check: (t) => t.vlanName('SW3', 10, 'SALES') && t.vlanName('SW3', 20, 'ENG') && t.vlanName('SW3', 99, 'MGMT') },
    { text: 'SW2 relays VTP but does not learn from it. Create the same three VLANs on SW2 so it can carry their traffic.', check: (t) => t.vtp('SW2').mode === 'transparent' && [10, 20, 99].every((v) => t.vlanExists('SW2', v)) },
    { type: 'ask', text: 'What configuration revision number does `show vtp status` show on SW2?', check: (t, a) => String(a || '').trim() === String(t.vtp('SW2').rev) && t.vtp('SW2').mode === 'transparent' },
    { text: 'Make the host ports static access ports: PC1 (SW2 Fa0/1) in VLAN 10, PC2 (SW3 Fa0/1) in VLAN 20 and PC3 (SW3 Fa0/2) in VLAN 10.', check: (t) => t.accessPort('SW2', 'f0/1', 10) && t.accessPort('SW3', 'f0/1', 20) && t.accessPort('SW3', 'f0/2', 10) },
    { section: 'Part 3: Router-on-a-stick' },
    { text: 'On R1, bring up G0/0 and create subinterfaces .10, .20 and .99 with 802.1Q tags that match the VLANs. Each is the .1 gateway of its subnet. Then ping PC2 and PC3 from PC1.', hint: '`interface g0/0.10` → `encapsulation dot1Q 10` → `ip address 192.168.10.1 255.255.255.0`. Do not forget `no shutdown` on G0/0 itself.', check: (t) => [10, 20, 99].every((v) => t.ifIp('R1', `g0/0.${v}`, `192.168.${v}.1`) && t.ifUp('R1', `g0/0.${v}`)) && t.pinged('PC1', '192.168.20.12') && t.pinged('PC1', '192.168.10.13') },
    { text: 'Give the switches management addresses in VLAN 99: SW1 `.11`, SW2 `.12` and SW3 `.13`, each with default gateway `192.168.99.1`. Check that R1 can ping all three.', check: (t) => [['SW1', 11], ['SW2', 12], ['SW3', 13]].every(([s, n]) => t.ifIp(s, 'Vlan99', `192.168.99.${n}`) && t.cfg(s).defaultGw === '192.168.99.1' && t.pinged('R1', `192.168.99.${n}`)) },
    { section: 'Part 4: Static routing' },
    { text: 'Address R1 G0/1 as `10.1.12.1/30` (to R2) and G0/2 as `10.1.13.1/30` (the backup link to R3). Both must be up/up.', check: (t) => t.ifIp('R1', 'g0/1', '10.1.12.1') && t.ifIp('R1', 'g0/2', '10.1.13.1') && t.ifUp('R1', 'g0/1') && t.ifUp('R1', 'g0/2') },
    { text: 'On R1, add a default route to R2 (`10.1.12.2`). PC1 still cannot reach the Internet stand-in `198.51.100.1` until R2 has a route back.', hint: '`ip route 0.0.0.0 0.0.0.0 10.1.12.2`', check: (t) => t.routeVia('R1', '0.0.0.0/0', '10.1.12.2') },
    { text: 'On R2, add one static route via R1 that covers all three branch subnets (192.168.10.0, 192.168.20.0 and 192.168.99.0). Use the longest prefix that still covers them all, then ping `198.51.100.1` from PC1.', hint: '10 = 00001010, 20 = 00010100, 99 = 01100011 in the third octet: only the first bit is shared.', check: (t) => t.routeVia('R2', '192.168.0.0/17', '10.1.12.1') && !t.route('R2', '192.168.0.0/16') && t.pinged('PC1', '198.51.100.1') },
    { text: 'On R2, route the server LAN `172.16.30.0/24` to R3. On R3, send everything else to R2 with a default route. Then ping the server (`172.16.30.100`) from PC1.', check: (t) => t.routeVia('R2', '172.16.30.0/24', '10.1.23.2') && t.routeVia('R3', '0.0.0.0/0', '10.1.23.1') && t.pinged('PC1', SRV) },
    { text: 'Prepare the backup link. On R1, add a primary route to 172.16.30.0/24 via R2 and a floating route via R3 with AD 10. On R3, add a primary route to 192.168.0.0/17 via R2 and a floating route via R1 with AD 10. Only the primary routes should appear in the routing tables.', hint: '`ip route 172.16.30.0 255.255.255.0 10.1.13.2 10` on R1. Why does R3 need a primary /17 at all? Think longest match.', check: (t) => t.staticCfg('R1', '172.16.30.0/24', 10) && t.staticCfg('R3', '192.168.0.0/17', 10) && t.routeVia('R1', '172.16.30.0/24', '10.1.12.2') && t.routeAd('R1', '172.16.30.0/24') === 1 && t.routeVia('R3', '192.168.0.0/17', '10.1.23.1') && t.routeAd('R3', '192.168.0.0/17') === 1 },
    { section: 'Part 5: Fail over' },
    { text: 'Fail R2: shut down its G0/0 and G0/1. Check that the floating routes take over and that PC1 can still ping the server.', check: (t) => t.ifShut('R2', 'g0/0') && t.ifShut('R2', 'g0/1') && t.routeVia('R1', '172.16.30.0/24', '10.1.13.2') && t.routeVia('R3', '192.168.0.0/17', '10.1.13.1') && t.pinged('PC1', SRV) },
    { type: 'ask', text: 'While R2 is down, what administrative distance does `show ip route` on R1 show for 172.16.30.0/24?', check: (t, a) => String(a || '').trim() === '10' },
    { text: 'Bring R2’s interfaces back up and check that the primary routes return to both routing tables.', check: (t) => !t.ifShut('R2', 'g0/0') && !t.ifShut('R2', 'g0/1') && t.routeVia('R1', '172.16.30.0/24', '10.1.12.2') && t.routeVia('R3', '192.168.0.0/17', '10.1.23.1') },
    { type: 'mcq', text: 'R3 already had a default route via R2. Why did it also need a primary route for 192.168.0.0/17?', options: ['IOS refuses a floating route unless a primary route with the same prefix exists', 'Without it the more specific floating /17 would win by longest match, so return traffic would always use the backup link', 'Default routes are not used for return traffic', 'The floating route needs a primary route to track'], answer: 1, why: 'Prefix length beats administrative distance. AD only decides between routes to the same prefix and length.' },
  ],
  solution: [
    { dev: 'SW1', cli: 'enable\nconfigure terminal\nvtp domain BRANCH\nvtp version 2\nvtp password cisco123\ninterface range g0/1 - 2\nswitchport mode trunk\nswitchport nonegotiate\nexit\nvlan 10\nname SALES\nvlan 20\nname ENG\nvlan 99\nname MGMT\nexit\n' + sw2cli('SW1', 11) + '\nend' },
    { dev: 'SW2', cli: 'enable\nconfigure terminal\nvtp domain BRANCH\nvtp mode transparent\nvlan 10\nname SALES\nvlan 20\nname ENG\nvlan 99\nname MGMT\nexit\ninterface range g0/1 - 2\nswitchport mode trunk\nswitchport nonegotiate\ninterface f0/1\nswitchport mode access\nswitchport access vlan 10\nexit\n' + sw2cli('SW2', 12) + '\nend' },
    { dev: 'SW3', cli: 'enable\nconfigure terminal\nvtp domain BRANCH\nvtp password cisco123\nvtp mode client\ninterface g0/1\nswitchport mode trunk\nswitchport nonegotiate\ninterface f0/1\nswitchport mode access\nswitchport access vlan 20\ninterface f0/2\nswitchport mode access\nswitchport access vlan 10\nexit\n' + sw2cli('SW3', 13) + '\nend' },
    { answer: 4, value: 'Off' },
    { answer: 11, value: '0' },
    { dev: 'R1', cli: 'enable\nconfigure terminal\ninterface g0/0\nno shutdown\ninterface g0/0.10\nencapsulation dot1Q 10\nip address 192.168.10.1 255.255.255.0\ninterface g0/0.20\nencapsulation dot1Q 20\nip address 192.168.20.1 255.255.255.0\ninterface g0/0.99\nencapsulation dot1Q 99\nip address 192.168.99.1 255.255.255.0\n' + IFC('g0/1', '10.1.12.1', P30) + '\n' + IFC('g0/2', '10.1.13.1', P30) + '\nexit\nip route 0.0.0.0 0.0.0.0 10.1.12.2\nip route 172.16.30.0 255.255.255.0 10.1.12.2\nip route 172.16.30.0 255.255.255.0 10.1.13.2 10\nend' },
    { dev: 'PC1', cli: 'ping 192.168.20.12\nping 192.168.10.13' },
    { dev: 'R1', cli: 'ping 192.168.99.11\nping 192.168.99.12\nping 192.168.99.13' },
    { dev: 'R2', cli: 'enable\nconfigure terminal\nip route 192.168.0.0 255.255.128.0 10.1.12.1\nip route 172.16.30.0 255.255.255.0 10.1.23.2\nend' },
    { dev: 'PC1', cli: 'ping 198.51.100.1' },
    { dev: 'R3', cli: 'enable\nconfigure terminal\nip route 0.0.0.0 0.0.0.0 10.1.23.1\nip route 192.168.0.0 255.255.128.0 10.1.23.1\nip route 192.168.0.0 255.255.128.0 10.1.13.1 10\nend' },
    { dev: 'PC1', cli: 'ping 172.16.30.100' },
    { dev: 'R2', cli: 'enable\nconfigure terminal\ninterface range g0/0 - 1\nshutdown\nend' },
    { dev: 'PC1', cli: 'ping 172.16.30.100' },
    { answer: 24, value: '10' },
    { dev: 'R2', cli: 'enable\nconfigure terminal\ninterface range g0/0 - 1\nno shutdown\nend' },
  ],
  takeaways: [
    '`switchport mode trunk` plus `switchport nonegotiate` is a trunk that never negotiates; `switchport mode access` is a port that never becomes one.',
    'A transparent switch relays VTP but keeps its own VLANs at revision 0: create the VLANs it must carry by hand.',
    'Longest prefix match beats administrative distance; a floating route only floats against a route to the same prefix and length.',
    'Recursive static routes do not notice a failure further down the path, so test failover by failing the whole next-hop router.',
  ],
};
export default [campus, branch];
