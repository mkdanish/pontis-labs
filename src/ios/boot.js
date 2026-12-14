// Abbreviated boot messages shown when a device starts or reloads.
import { MODELS } from './ifnames.js';
// the boot messages of a device's model, ending at the "Press RETURN" prompt
export function renderBoot(dev) {
  const m = MODELS[dev.model];
  const L = [];
  if (dev.kind === 'router') {
    L.push('System Bootstrap, Version 15.0(1r)M16, RELEASE SOFTWARE (fc1)', '', 'Total memory size = 512 MB - On-board = 512 MB, DIMM0 = 0 MB', 'CISCO2911/K9 platform with 524288 Kbytes of main memory', 'Main memory is configured to 72/-1(On-board/DIMM0) bit mode with ECC disabled', '', 'Readonly ROMMON initialized', '', `program load complete, entry point: 0x80803000, size: 0x1b340`, `IOS Image Load Test `, '___________________', 'Digitally Signed Release Software', `program load complete, entry point: 0x81000000, size: 0x6a5c27c`, `Self decompressing the image : ################################################################## [OK]`);
  } else {
    L.push('Boot Sector Filesystem (bs:) installed, fsid: 2', 'Base ethernet MAC Address: ' + dev.bridgeMac.replace(/\./g, '').match(/../g).join(':'), 'Xmodem file system is available.', 'The password-recovery mechanism is enabled.', 'Initializing Flash...', 'flashfs[0]: 600 files, 19 directories', 'flashfs[0]: 0 orphaned files, 0 orphaned directories', 'flashfs[0]: Total bytes: 64016384', 'flashfs[0]: Bytes used: 14824960', 'flashfs[0]: Bytes available: 49191424', 'flashfs[0]: flashfs fsck took 2 seconds.', '...done Initializing Flash.', '', `Loading "${m.image}"...@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@`, 'File "' + m.image + '" uncompressed and installed, entry point: 0x3000', 'executing...');
  }
  L.push('', 'Cisco IOS Software, ' + m.ios, 'Compiled ' + (dev.kind === 'router' ? 'Fri 30-Aug-19 09:02 by prod_rel_team' : 'Wed 14-Jul-21 17:21 by prod_rel_team'), '');
  L.push(`${m.platform} (${dev.kind === 'router' ? 'revision 1.0' : 'PowerPC405'}) processor with ${dev.kind === 'router' ? '483328K/40960K' : '65536K'} bytes of memory.`);
  L.push(`${m.ports.filter((p) => p.startsWith('Fast')).length ? m.ports.filter((p) => p.startsWith('Fast')).length + ' FastEthernet interfaces' : ''}`.trim() || `${m.ports.length} Gigabit Ethernet interfaces`);
  L.push('', '', '', 'Press RETURN to get started!', '');
  return L.filter((x, i) => !(x === '' && L[i - 1] === '' && L[i - 2] === '' && L[i - 3] === ''));
}
