// Subnetting trainer: problem generators with worked explanations (magic-number method).
import { ip2n, n2ip, lenToMask, lenToMaskN, netN, bcastN, rng, v6parse, v6str, v6full, v6net, eui64 } from '../core/util.js';
const pick = (r, a) => a[Math.floor(r() * a.length)];
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
// a random address from a private block or a public one
function randomIp(r) {
  const kind = pick(r, ['10', '172', '192', 'pub']);
  if (kind === '10') return [10, int(r, 0, 255), int(r, 0, 255), int(r, 1, 254)].join('.');
  if (kind === '172') return [172, int(r, 16, 31), int(r, 0, 255), int(r, 1, 254)].join('.');
  if (kind === '192') return [192, 168, int(r, 0, 255), int(r, 1, 254)].join('.');
  return [int(r, 1, 223), int(r, 0, 255), int(r, 0, 255), int(r, 1, 254)].join('.').replace(/^127\./, '128.');
}
const octName = ['first', 'second', 'third', 'fourth'];
// the worked steps for a subnet: the mask, the interesting octet, network, broadcast and host range
function explainNet(ip, len) {
  const m = lenToMask(len);
  const mo = m.split('.').map(Number);
  const io = mo.findIndex((x) => x !== 255);
  const L = [`Mask: /${len} = ${m}.`];
  if (io < 0) { L.push('A /32 is a single host address.'); return L; }
  const block = 256 - mo[io];
  const val = +ip.split('.')[io];
  const start = Math.floor(val / block) * block;
  L.push(`The interesting octet is the ${octName[io]} (mask value ${mo[io]}). Block size (magic number) = 256 − ${mo[io]} = ${block}.`);
  L.push(`Multiples of ${block} around ${val}: ${start} and ${start + block}. So the subnet starts at ${start} in that octet.`);
  const n = n2ip(netN(ip2n(ip), len)), b = n2ip(bcastN(ip2n(ip), len));
  L.push(`Network = ${n}; broadcast = one less than the next subnet = ${b}.`);
  const hosts = len >= 31 ? (len === 31 ? 2 : 1) : 2 ** (32 - len) - 2;
  L.push(`Usable hosts = 2^${32 - len} − 2 = ${hosts}${len === 31 ? ' (a /31 uses both addresses, RFC 3021)' : ''}.`);
  return L;
}
export const KINDS = {
  network: {
    title: 'Network, broadcast and host range',
    make(r) {
      const len = int(r, 17, 30);
      const ip = randomIp(r);
      const n = netN(ip2n(ip), len), b = bcastN(ip2n(ip), len);
      return {
        prompt: `Host ${ip}/${len}`,
        fields: [
          { key: 'net', label: 'Network address', answer: n2ip(n) },
          { key: 'bc', label: 'Broadcast address', answer: n2ip(b) },
          { key: 'first', label: 'First usable host', answer: n2ip(n + 1) },
          { key: 'last', label: 'Last usable host', answer: n2ip(b - 1) },
          { key: 'hosts', label: 'Usable hosts', answer: String(2 ** (32 - len) - 2) },
        ],
        explain: explainNet(ip, len),
      };
    },
  },
  mask: {
    title: 'Prefix, mask and wildcard',
    make(r) {
      const len = int(r, 8, 30);
      const mode = pick(r, ['prefix', 'mask', 'wild']);
      const mask = lenToMask(len);
      const wild = n2ip((~lenToMaskN(len)) >>> 0);
      const f = [
        { key: 'prefix', label: 'Prefix length (/n)', answer: '/' + len, alt: [String(len)] },
        { key: 'mask', label: 'Subnet mask', answer: mask },
        { key: 'wild', label: 'Wildcard mask', answer: wild },
      ];
      const given = f.find((x) => x.key === mode);
      return {
        prompt: `Given ${given.label.toLowerCase()} ${given.answer}`,
        fields: f.filter((x) => x.key !== mode),
        explain: [`/${len} means ${len} network bits: ${mask}.`, `The wildcard is the mask subtracted from 255.255.255.255: ${wild}.`],
      };
    },
  },
  hosts: {
    title: 'Size a subnet for N hosts',
    make(r) {
      const need = pick(r, [2, 5, 10, 12, 20, 25, 30, 45, 50, 60, 62, 70, 100, 120, 126, 150, 200, 250, 254, 300, 500, 1000, 2000]);
      let h = 0;
      while (2 ** h - 2 < need) h++;
      const len = 32 - h;
      return {
        prompt: `Smallest subnet that fits ${need} hosts`,
        fields: [
          { key: 'prefix', label: 'Longest prefix (/n)', answer: '/' + len, alt: [String(len)] },
          { key: 'mask', label: 'Subnet mask', answer: lenToMask(len) },
          { key: 'usable', label: 'Usable hosts in it', answer: String(2 ** h - 2) },
        ],
        explain: [`Find the smallest h with 2^h − 2 ≥ ${need}: h = ${h} (2^${h} − 2 = ${2 ** h - 2}).`, `Prefix = 32 − ${h} = /${len}, mask ${lenToMask(len)}.`],
      };
    },
  },
  subnets: {
    title: 'Borrow bits for N subnets',
    make(r) {
      const base = pick(r, [8, 16, 16, 24, 24, 24, 20, 22]);
      const need = pick(r, [2, 3, 5, 6, 8, 10, 12, 16, 20, 30, 50, 60, 100]);
      let s = 0;
      while (2 ** s < need) s++;
      if (base + s > 30) return KINDS.subnets.make(r);
      const len = base + s;
      return {
        prompt: `Split a /${base} into at least ${need} equal subnets`,
        fields: [
          { key: 'bits', label: 'Bits borrowed', answer: String(s) },
          { key: 'prefix', label: 'New prefix (/n)', answer: '/' + len, alt: [String(len)] },
          { key: 'each', label: 'Usable hosts per subnet', answer: String(2 ** (32 - len) - 2) },
        ],
        explain: [`Borrow s bits so that 2^s ≥ ${need}: s = ${s} (2^${s} = ${2 ** s}).`, `New prefix = ${base} + ${s} = /${len}; hosts per subnet = 2^${32 - len} − 2 = ${2 ** (32 - len) - 2}.`],
      };
    },
  },
  nth: {
    title: 'Find the Nth subnet',
    make(r) {
      const base = pick(r, ['10.0.0.0/16', '172.16.0.0/16', '192.168.0.0/16', '10.20.0.0/22', '172.31.64.0/18']);
      const [bn, bl] = base.split('/');
      const len = int(r, +bl + 2, Math.min(30, +bl + 8));
      const count = 2 ** (len - +bl);
      const k = int(r, 1, Math.min(count - 1, 12));
      const size = 2 ** (32 - len);
      const n = ip2n(bn) + k * size;
      return {
        prompt: `${base} is cut into /${len} subnets. Counting the first one as subnet 0, what is subnet ${k}?`,
        fields: [{ key: 'net', label: `Subnet ${k} network address`, answer: n2ip(n) }, { key: 'bc', label: 'Its broadcast address', answer: n2ip(n + size - 1) }],
        explain: [`Each /${len} holds ${size} addresses.`, `Subnet ${k} starts ${k} × ${size} = ${k * size} addresses after ${bn}: ${n2ip(n)}.`, `Its broadcast is ${size - 1} addresses later: ${n2ip(n + size - 1)}.`],
      };
    },
  },
  same: {
    title: 'Same subnet?',
    make(r) {
      const len = int(r, 18, 29);
      const a = randomIp(r);
      const size = 2 ** (32 - len);
      const delta = pick(r, [1, 2, Math.floor(size / 2), size - 1, size, size + 3, Math.floor(size * 1.5)]);
      const bN = (ip2n(a) + (r() < 0.5 ? delta : -delta)) >>> 0;
      const b = n2ip(bN);
      const same = netN(ip2n(a), len) === netN(bN, len);
      return {
        prompt: `Are ${a}/${len} and ${b}/${len} in the same subnet?`,
        fields: [{ key: 'yn', label: 'Same subnet? (yes/no)', answer: same ? 'yes' : 'no', alt: same ? ['y', 'true'] : ['n', 'false'] }, { key: 'netA', label: `Network of ${a}`, answer: n2ip(netN(ip2n(a), len)) }],
        explain: [...explainNet(a, len).slice(0, 4), `${b} falls in ${n2ip(netN(bN, len))}/${len}, so the answer is ${same ? 'yes' : 'no'}.`],
      };
    },
  },
  summary: {
    title: 'Summary route',
    make(r) {
      const len = pick(r, [24, 24, 24, 23, 25, 26]);
      const k = pick(r, [2, 4, 4, 8]);
      const sumLen = len - Math.log2(k);
      const base = netN(ip2n(randomIp(r)), sumLen);
      const nets = [];
      for (let i = 0; i < k; i++) nets.push(`${n2ip(base + i * 2 ** (32 - len))}/${len}`);
      return {
        prompt: `Smallest single summary for: ${nets.join(', ')}`,
        fields: [{ key: 'sum', label: 'Summary (network/prefix)', answer: `${n2ip(base)}/${sumLen}` }],
        explain: [`${k} contiguous /${len} networks need log2(${k}) = ${Math.log2(k)} fewer bits: /${sumLen}.`, `The first network ${n2ip(base)} is a multiple of the /${sumLen} block size, so it is the summary address.`, 'Check: the summary must not start in the middle of a block.'],
      };
    },
  },
  wildcard: {
    title: 'ACL wildcard for a range',
    make(r) {
      const len = int(r, 16, 30);
      const n = netN(ip2n(randomIp(r)), len);
      const wc = n2ip((~lenToMaskN(len)) >>> 0);
      return {
        prompt: `Match exactly ${n2ip(n)} through ${n2ip(bcastN(n, len))} in an ACL entry`,
        fields: [{ key: 'addr', label: 'Address', answer: n2ip(n) }, { key: 'wc', label: 'Wildcard mask', answer: wc }],
        explain: [`The range is ${2 ** (32 - len)} addresses = a /${len}.`, `Wildcard = 255.255.255.255 − ${lenToMask(len)} = ${wc}.`],
      };
    },
  },
  vlsm: {
    title: 'VLSM design',
    make(r) {
      const base = pick(r, ['192.168.10.0/24', '10.1.4.0/22', '172.16.32.0/23']);
      const [bn, bl] = base.split('/');
      const counts = [];
      const nreq = int(r, 3, 4);
      const space = 2 ** (32 - +bl);
      let total = 0;
      for (let i = 0; i < nreq; i++) {
        const want = pick(r, [2, 6, 10, 14, 20, 28, 30, 45, 50, 60, 100, 120]);
        let h = 0;
        while (2 ** h - 2 < want) h++;
        if (total + 2 ** h > space) break;
        total += 2 ** h;
        counts.push(want);
      }
      counts.sort((a, b) => b - a);
      const fields = [];
      let cur = ip2n(bn);
      const ex = [`Sort requirements from largest to smallest and allocate each block at the next free address that is a multiple of its size.`];
      counts.forEach((want, i) => {
        let h = 0;
        while (2 ** h - 2 < want) h++;
        const size = 2 ** h;
        cur = Math.ceil(cur / size) * size;
        fields.push({ key: 'n' + i, label: `LAN ${String.fromCharCode(65 + i)} (${want} hosts)`, answer: `${n2ip(cur)}/${32 - h}` });
        ex.push(`${want} hosts → /${32 - h} (${size} addresses): ${n2ip(cur)}/${32 - h}.`);
        cur += size;
      });
      return { prompt: `Allocate from ${base}, largest first, packing from the start of the block`, fields, explain: ex };
    },
  },
  ipv6: {
    title: 'IPv6 shortening and prefixes',
    make(r) {
      const g = [0x2001, 0x0db8, int(r, 0, 3) * 0x10, int(r, 0, 1) ? 0 : int(r, 1, 0xff), 0, 0, int(r, 0, 1) ? 0 : int(r, 1, 0xff), int(r, 1, 0xffff)];
      const full = v6full(g);
      const mode = pick(r, ['short', 'prefix', 'eui']);
      if (mode === 'short') return { prompt: `Shorten ${full.toUpperCase()}`, fields: [{ key: 'short', label: 'Shortest form', answer: v6str(g), ci: true }], explain: ['Remove leading zeros in every group.', 'Replace the longest run of all-zero groups (two or more) with :: — only once.', `Result: ${v6str(g)}.`] };
      if (mode === 'prefix') {
        const len = pick(r, [48, 56, 64]);
        return { prompt: `Prefix of ${v6str(g)}/${len}`, fields: [{ key: 'pfx', label: 'Prefix (address/len)', answer: `${v6str(v6net(g, len))}/${len}`, ci: true }], explain: [`Keep the first ${len} bits (${len / 4} hex digits) and zero the rest.`, `Result: ${v6str(v6net(g, len))}/${len}.`] };
      }
      const mac = Array.from({ length: 3 }, () => int(r, 0, 0xffff).toString(16).padStart(4, '0')).join('.');
      const id = eui64(mac);
      const addr = [0x2001, 0x0db8, 0xacad, int(r, 1, 9), ...id];
      return { prompt: `EUI-64 address for prefix 2001:DB8:ACAD:${addr[3].toString(16).toUpperCase()}::/64 and MAC ${mac}`, fields: [{ key: 'addr', label: 'Full address (shortened)', answer: v6str(addr), ci: true }], explain: [`Split the MAC: ${mac.replace(/\./g, '').slice(0, 6)} | ${mac.replace(/\./g, '').slice(6)}; insert FFFE in the middle.`, `Flip the 7th bit of the first byte: ${mac.slice(0, 2)} → ${((parseInt(mac.slice(0, 2), 16) ^ 2).toString(16)).padStart(2, '0')}.`, `Interface ID: ${id.map((x) => x.toString(16).toUpperCase()).join(':')}; address ${v6str(addr)}.`] };
    },
  },
};
// a subnetting problem of a kind; the same seed gives the same problem
export function makeProblem(kind, seed) { const r = rng(seed >>> 0); const p = KINDS[kind].make(r); return { kind, seed, ...p }; }
// whether a typed answer field is right (IPv6 addresses are compared by value)
export function checkField(f, typed) {
  const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, '');
  const t = norm(typed);
  if (!t) return false;
  if (f.ci || f.key === 'short' || f.key === 'pfx' || f.key === 'addr') {
    // compare IPv6 by value where possible
    const strip = (s) => s.replace(/\/\d+$/, '');
    const ta = v6parse(strip(t)), aa = v6parse(strip(norm(f.answer)));
    if (ta && aa && f.key !== 'short') return ta.every((x, i) => x === aa[i]) && (t.match(/\/\d+$/) || [''])[0] === (norm(f.answer).match(/\/\d+$/) || [''])[0];
    return t === norm(f.answer);
  }
  return [f.answer, ...(f.alt || [])].map(norm).includes(t);
}
