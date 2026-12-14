// Interface naming, parsing and hardware models.
export const IFT = {
  FastEthernet: { s: 'Fa', cdp: 'Fas', speed: 100, help: 'FastEthernet IEEE 802.3' },
  GigabitEthernet: { s: 'Gi', cdp: 'Gig', speed: 1000, help: 'GigabitEthernet IEEE 802.3z' },
  Loopback: { s: 'Lo', cdp: 'Loo', speed: 8000000, help: 'Loopback interface', virt: true },
  'Port-channel': { s: 'Po', cdp: 'Por', speed: 0, help: 'Ethernet Channel of interfaces', virt: true },
  Vlan: { s: 'Vl', cdp: 'Vla', speed: 1000, help: 'Catalyst Vlans', virt: true },
};
// port names such as GigabitEthernet0/0 to GigabitEthernet0/2
function range(type, prefix, a, b) { const out = []; for (let i = a; i <= b; i++) out.push(`${type}${prefix}${i}`); return out; }
export const MODELS = {
  '2911': {
    kind: 'router', code: 'R', label: 'Cisco 2911 router', platform: 'CISCO2911/K9', cdpPlat: 'CISCO2911', caps: 'R B S I',
    ports: range('GigabitEthernet', '0/', 0, 2),
    types: ['GigabitEthernet', 'Loopback'],
    ios: 'C2900 Software (C2900-UNIVERSALK9-M), Version 15.7(3)M8, RELEASE SOFTWARE (fc1)', image: 'flash0:c2900-universalk9-mz.SPA.157-3.M8.bin',
  },
  '2960': {
    kind: 'switch', code: 'S', label: 'Catalyst 2960 switch', platform: 'WS-C2960-24TT-L', cdpPlat: 'WS-C2960-24TT-L', caps: 'S I',
    ports: [...range('FastEthernet', '0/', 1, 24), ...range('GigabitEthernet', '0/', 1, 2)],
    types: ['FastEthernet', 'GigabitEthernet', 'Port-channel', 'Vlan'],
    ios: 'C2960 Software (C2960-LANBASEK9-M), Version 15.2(7)E8, RELEASE SOFTWARE (fc2)', image: 'flash:c2960-lanbasek9-mz.152-7.E8.bin',
  },
  '3650': {
    kind: 'mls', code: 'M', label: 'Catalyst 3650 multilayer switch', platform: 'WS-C3650-24PS', cdpPlat: 'WS-C3650-24PS', caps: 'R S I',
    ports: [...range('GigabitEthernet', '1/0/', 1, 24), ...range('GigabitEthernet', '1/1/', 1, 4)],
    types: ['GigabitEthernet', 'Loopback', 'Port-channel', 'Vlan'],
    ios: 'Cisco IOS Software [Fuji], Catalyst L3 Switch Software (CAT3K_CAA-UNIVERSALK9-M), Version 16.9.8, RELEASE SOFTWARE (fc2)', image: 'flash:packages.conf',
  },
  PC: { kind: 'pc', code: 'P', label: 'PC', ports: ['FastEthernet0'], types: ['FastEthernet'] },
  Server: { kind: 'server', code: 'P', label: 'Server', ports: ['FastEthernet0'], types: ['FastEthernet'] },
};
// the type part of an interface name: GigabitEthernet0/1 -> GigabitEthernet
export const ifType = (name) => { const m = /^([A-Za-z-]+)/.exec(name); return m ? m[1] : ''; };
// the number part: GigabitEthernet0/1 -> 0/1
export const ifNum = (name) => name.slice(ifType(name).length);
// the short form IOS prints in tables: GigabitEthernet0/1 -> Gi0/1
export const shortIf = (name) => { const t = ifType(name); return (IFT[t] ? IFT[t].s : t) + ifNum(name); };
// the form CDP prints: GigabitEthernet0/1 -> Gig 0/1
export const cdpIf = (name) => { const t = ifType(name); return (IFT[t] ? IFT[t].cdp : t) + ' ' + ifNum(name); };
// whether a name is a subinterface: G0/0.10
export const isSub = (name) => /\.\d+$/.test(name);
// the physical interface of a subinterface: G0/0.10 -> G0/0
export const parentOf = (name) => name.replace(/\.\d+$/, '');
// Resolve a user string like "g0/1", "gi 0/1", "GigabitEthernet0/1", "vlan 10" to a canonical name for given types.
export function resolveIfType(word, types) {
  const w = word.toLowerCase();
  const hits = types.filter((t) => t.toLowerCase().startsWith(w));
  if (hits.length === 1) return hits[0];
  const exact = types.find((t) => t.toLowerCase() === w);
  return exact || null;
}
export function parseIfName(str, types) {
  const m = /^\s*([A-Za-z-]+)\s*([\d/.:]+)\s*$/.exec(str || '');
  if (!m) return null;
  const t = resolveIfType(m[1], types);
  if (!t) return null;
  return t + m[2];
}
// Port numbering used for STP port IDs
export function portIndex(model, name) {
  const ports = MODELS[model] ? MODELS[model].ports : [];
  const i = ports.indexOf(name);
  if (i >= 0) return i + 1;
  if (ifType(name) === 'Port-channel') return 64 + +ifNum(name);
  return 0;
}
const ORDER_RUN = ['Loopback', 'Port-channel', 'FastEthernet', 'GigabitEthernet', 'Vlan'];
const ORDER_BRIEF = ['FastEthernet', 'GigabitEthernet', 'Port-channel', 'Loopback', 'Vlan'];
// the numbers of an interface name, for sorting: 1/0/10 -> [1, 0, 10]
function numKey(n) { return n.split(/[/.:]/).map((x) => +x || 0); }
// sorts interfaces as IOS lists them: by type, then by number
function cmpIf(a, b, order = ORDER_RUN) {
  const ta = order.indexOf(ifType(a)), tb = order.indexOf(ifType(b));
  if (ta !== tb) return ta - tb;
  const na = numKey(ifNum(a)), nb = numKey(ifNum(b));
  for (let i = 0; i < Math.max(na.length, nb.length); i++) { const x = na[i] ?? -1, y = nb[i] ?? -1; if (x !== y) return x - y; }
  return 0;
}
// interface names in IOS order (brief: the order of show ip interface brief)
export const sortIfs = (list, brief) => list.slice().sort((a, b) => cmpIf(a, b, brief ? ORDER_BRIEF : ORDER_RUN));
