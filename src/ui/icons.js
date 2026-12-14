// Small drawn symbols shared by the study screens, in the same style as the topology's devices.
const arrow = (x1, y1, x2, y2, k) => {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const p = (s) => `${(x2 - k * Math.cos(a + s)).toFixed(1)} ${(y2 - k * Math.sin(a + s)).toFixed(1)}`;
  return `M${x1} ${y1}L${x2} ${y2}M${p(-0.5)}L${x2} ${y2}L${p(0.5)}`;
};
// 48x48 symbols; `body` and `sym` classes pick up the theme colours
const SYM = {
  router: `<circle class="i-body" cx="24" cy="24" r="20"/><ellipse class="i-rim" cx="24" cy="24" rx="20" ry="6.5"/><path class="i-sym" d="${arrow(21, 21, 12, 12, 5)}${arrow(27, 27, 36, 36, 5)}${arrow(36, 12, 27, 21, 5)}${arrow(12, 36, 21, 27, 5)}"/>`,
  switch: `<rect class="i-body" x="3" y="12" width="42" height="24" rx="4"/><path class="i-sym" d="${arrow(12, 20, 36, 20, 5)}${arrow(36, 28, 12, 28, 5)}"/>`,
  server: `<rect class="i-body" x="13" y="4" width="22" height="40" rx="3"/><path class="i-sym" d="M17 12h14M17 19h14M17 26h14"/><circle class="i-led" cx="24" cy="36" r="2.4"/>`,
  lock: `<path class="i-line" d="M15 21v-6a9 9 0 0 1 18 0v6"/><rect class="i-body" x="9" y="21" width="30" height="23" rx="4"/><path class="i-sym" d="M24 29v7"/><circle class="i-dot" cx="24" cy="29" r="3"/>`,
  cable: `<path class="i-line" d="M24 44V34"/><rect class="i-body" x="13" y="12" width="22" height="22" rx="3"/><rect class="i-hole" x="17" y="4" width="14" height="10" rx="1.5"/><path class="i-sym" d="M18 24h12M18 29h12"/>`,
  code: `<rect class="i-body" x="3" y="7" width="42" height="34" rx="4"/><path class="i-sym" d="M19 17l-7 7 7 7M29 17l7 7-7 7"/>`,
  pc: `<rect class="i-body" x="5" y="8" width="38" height="26" rx="3"/><rect class="i-hole" x="9" y="12" width="30" height="18" rx="1.5"/><path class="i-line" d="M24 34v6M15 42h18"/>`,
};
// the device or object each exam domain is about
export const DOMAIN_ICON = { 1: 'cable', 2: 'switch', 3: 'router', 4: 'server', 5: 'lock', 6: 'code' };
export function icon(name, size = 48, cls = '') {
  return `<svg class="icon ${cls}" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true">${SYM[name] || ''}</svg>`;
}
// port-light shapes, so a state never depends on colour alone
export function ledShape(state, r = 5) {
  const k = r * 0.62;
  if (state === 'fwd') return `<circle class="led led-fwd" r="${r}"/>`;
  if (state === 'blk') return `<circle class="led led-blk" r="${r}"/><path class="led-mark dk" d="M${-k} 0H${k}"/>`;
  if (state === 'err') return `<circle class="led led-err" r="${r}"/><path class="led-mark" d="M${-k * 0.8} ${-k * 0.8}L${k * 0.8} ${k * 0.8}M${k * 0.8} ${-k * 0.8}L${-k * 0.8} ${k * 0.8}"/>`;
  return `<circle class="led led-down" r="${r - 0.8}"/>`;
}
export function ledIcon(state, size = 14) {
  return `<svg class="ledi" viewBox="-8 -8 16 16" width="${size}" height="${size}" aria-hidden="true">${ledShape(state, 6)}</svg>`;
}
