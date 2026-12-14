// Small building blocks shared by the lab files: device setup shortcuts and answer comparisons.
// Typed answers ignore case and extra spaces, because case does not change what a name or address means.
import { v6parse, v6str } from '../core/util.js';
// ----- device setup
/** A PC's starting settings. The gateway and DNS server are optional. */
export const PC = (ip, gw = null, mask = '255.255.255.0', dns = null) => ({ ip, mask, gw, dns });
/** Config lines for a routed interface: its address, any extra lines, then `no shutdown`. */
export const IFC = (n, ip, mask = '255.255.255.0', extra = '') => `interface ${n}\nip address ${ip} ${mask}\n${extra}no shutdown`;
/** The mask of a point-to-point /30 link. */
export const P30 = '255.255.255.252';
// ----- comparing typed answers
/** Text with outer spaces removed, in lower case: `norm(' R1 ') === 'r1'`. */
export const norm = (a) => String(a ?? '').trim().toLowerCase();
/** True when two names are the same apart from case and outer spaces. */
export const sameText = (a, b) => norm(a) === norm(b);
/** Only the hex digits of a typed value, in lower case. */
export const hex = (s) => norm(s).replace(/[^0-9a-f]/g, '');
/** A MAC address typed in any common form: 0060.5c30.4001, 00-60-5C-30-40-01 or 00:60:5c:30:40:01. */
export const sameMac = (a, mac) => hex(a).length === 12 && hex(a) === hex(mac);
const IF_TYPES = ['FastEthernet', 'GigabitEthernet', 'TenGigabitEthernet', 'Loopback', 'Port-channel', 'Vlan', 'Serial', 'Ethernet'];
/** The full name of an interface typed in any common form: g0/1, Gi0/1 and GigabitEthernet 0/1 all give GigabitEthernet0/1. */
export function normIf(s) {
  const m = /^([a-z-]+)([\d/.:]+)$/i.exec(String(s ?? '').replace(/\s+/g, ''));
  if (!m) return '';
  const type = IF_TYPES.find((x) => x.toLowerCase().startsWith(m[1].toLowerCase()));
  return type ? type + m[2] : '';
}
/** An IPv6 address typed in any valid form (with or without a /prefix), against a parsed address or a string. */
export function v6same(a, b) {
  const x = v6parse(String(a ?? '').trim().replace(/\/\d+$/, ''));
  const y = Array.isArray(b) ? b : v6parse(String(b ?? ''));
  return !!x && !!y && v6str(x) === v6str(y);
}
