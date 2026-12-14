// Host desktop: command prompt, IP configuration, web browser and (servers) services.
import { h } from './dom.js';
import { isIp, isMask, isV6, macColon } from '../core/util.js';
import { dhcpRequest, hostAddr, webGet } from '../net/fwd.js';
// A PC's window: Command Prompt, IP Configuration and Web Browser tabs, and a server's services
export class PcPanel {
  constructor({ net, dev, term, onChange }) {
    this.net = net;
    this.dev = dev;
    this.term = term;
    this.onChange = onChange || (() => {});
    this.tab = 'cmd';
    this.el = h('div', { class: 'pc' });
    this.build();
  }
  // creates the tabs
  build() {
    const tabs = [['cmd', 'Command Prompt'], ['ip', 'IP Configuration'], ['web', 'Web Browser']];
    if (this.dev.kind === 'server') tabs.push(['svc', 'Services']);
    this.tabsEl = h('div', { class: 'seg pc-tabs', role: 'tablist', 'aria-label': this.dev.id + ' desktop' },
      tabs.map(([k, t]) => h('button', { type: 'button', role: 'tab', 'data-k': k, onclick: () => this.show(k) }, t)));
    this.cmdEl = h('div', { class: 'pc-pane pc-cmd' }, this.term.el, this.term.keybar());
    this.ipEl = h('div', { class: 'pc-pane pc-ip' });
    this.webEl = h('div', { class: 'pc-pane pc-web' });
    this.svcEl = h('div', { class: 'pc-pane pc-svc' });
    this.el.append(this.tabsEl, this.cmdEl, this.ipEl, this.webEl, this.svcEl);
    this.buildWeb();
    this.show('cmd');
  }
  // switches to a tab
  show(k) {
    this.tab = k;
    for (const b of this.tabsEl.children) b.setAttribute('aria-selected', String(b.dataset.k === k));
    this.cmdEl.hidden = k !== 'cmd';
    this.ipEl.hidden = k !== 'ip';
    this.webEl.hidden = k !== 'web';
    this.svcEl.hidden = k !== 'svc';
    if (k === 'ip') this.renderIp();
    if (k === 'svc') this.renderSvc();
    if (k === 'cmd') this.term.focus();
  }
  // updates the tabs after the network changed
  refresh() { if (this.tab === 'ip' && !this.ipEl.contains(document.activeElement)) this.renderIp(); if (this.tab === 'svc' && !this.svcEl.contains(document.activeElement)) this.renderSvc(); }
  // ---------------- IP configuration
  renderIp(msg) {
    const d = this.dev, c = d.cfg;
    const a = hostAddr(d) || {};
    const lease = c.dhcp ? d.rt.lease || {} : null;
    const field = (label, key, val, ph, ro) => h('label', { class: 'fld' }, h('span', {}, label),
      h('input', { type: 'text', value: val || '', placeholder: ph || '', readonly: ro ? true : null, 'data-k': key, spellcheck: 'false', autocapitalize: 'off', inputmode: key.startsWith('v6') ? 'text' : 'decimal' }));
    const radio = (name, val, cur, label) => h('label', { class: 'rad' }, h('input', { type: 'radio', name, value: val, checked: cur === val ? true : null }), h('span', {}, label));
    const uid = 'm' + d.id;
    const v4 = h('fieldset', { class: 'grp' }, h('legend', {}, 'IPv4'),
      h('div', { class: 'rads' }, radio(uid + 'v4', 'dhcp', c.dhcp ? 'dhcp' : 'static', 'DHCP'), radio(uid + 'v4', 'static', c.dhcp ? 'dhcp' : 'static', 'Static')),
      field('IPv4 address', 'ip', c.dhcp ? lease.ip : c.ip, '192.168.1.10', c.dhcp),
      field('Subnet mask', 'mask', c.dhcp ? lease.mask : c.mask, '255.255.255.0', c.dhcp),
      field('Default gateway', 'gw', c.dhcp ? lease.gw : c.gw, '192.168.1.1', c.dhcp),
      field('DNS server', 'dns', c.dhcp ? lease.dns : c.dns, '', c.dhcp));
    const v6m = c.v6mode === 'auto' ? 'auto' : 'static';
    const v6 = h('fieldset', { class: 'grp' }, h('legend', {}, 'IPv6'),
      h('div', { class: 'rads' }, radio(uid + 'v6', 'auto', v6m, 'Automatic (SLAAC)'), radio(uid + 'v6', 'static', v6m, 'Static')),
      field('IPv6 address', 'v6', v6m === 'static' ? c.v6 : '', '2001:db8:acad:1::10', v6m !== 'static'),
      field('Prefix length', 'v6len', v6m === 'static' ? String(c.v6len || 64) : '', '64', v6m !== 'static'),
      field('IPv6 gateway', 'v6gw', v6m === 'static' ? c.v6gw : '', 'fe80::1', v6m !== 'static'));
    const status = h('p', { class: 'pc-msg' + (msg && msg.err ? ' bad' : '') }, msg ? msg.text : c.dhcp ? (lease.apipa ? 'DHCP failed: APIPA address in use.' : lease.ip ? 'Address leased by DHCP.' : 'Waiting for a DHCP offer…') : a.ip ? 'Static address in use.' : 'No IPv4 address yet.');
    const mac = h('p', { class: 'pc-mac' }, 'MAC address ', h('code', {}, macColon ? macColon(d.macOf('FastEthernet0')) : d.macOf('FastEthernet0')));
    const form = h('form', { class: 'ipform', novalidate: true }, v4, v6, h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn' }, 'Apply'), status), mac);
    form.addEventListener('submit', (e) => { e.preventDefault(); this.applyIp(form); });
    form.addEventListener('change', (e) => { if (e.target.type === 'radio') this.applyIp(form, e.target); });
    this.ipEl.replaceChildren(form);
  }
  // applies the IP Configuration form: static or DHCP, IPv4 and IPv6
  applyIp(form, changed) {
    const d = this.dev, c = d.cfg;
    const val = (k) => (form.querySelector(`[data-k="${k}"]`).value || '').trim();
    const v4mode = form.querySelector(`input[name="m${d.id}v4"]:checked`).value;
    const v6mode = form.querySelector(`input[name="m${d.id}v6"]:checked`).value;
    let msg = null;
    if (!changed || changed.name.endsWith('v4')) {
      if (v4mode === 'dhcp') {
        c.dhcp = true;
        c.ip = c.mask = c.gw = c.dns = null;
        this.net.bump();
        this.net.compute();
        const r = dhcpRequest(this.net, d.id);
        msg = r.ok ? { text: 'DHCP request successful.' } : { text: 'DHCP request failed. APIPA is being used.', err: true };
      } else if (changed) { if (c.dhcp) { c.dhcp = false; d.rt.lease = null; } msg = { text: 'Static: enter the address and choose Apply.' }; } else {
        const ip = val('ip'), mask = val('mask'), gw = val('gw'), dns = val('dns');
        const bad = (ip && !isIp(ip)) ? 'IPv4 address' : (mask && !isMask(mask)) ? 'Subnet mask' : (gw && !isIp(gw)) ? 'Default gateway' : (dns && !isIp(dns)) ? 'DNS server' : (ip && !mask) ? 'Subnet mask' : null;
        if (bad) { this.renderIp({ text: `${bad}: check the value.`, err: true }); return; }
        c.dhcp = false;
        d.rt.lease = null;
        Object.assign(c, { ip: ip || null, mask: mask || null, gw: gw || null, dns: dns || null });
        msg = { text: 'Saved.' };
      }
    }
    if (!changed || changed.name.endsWith('v6')) {
      if (v6mode === 'auto') c.v6mode = 'auto';
      else if (changed) c.v6mode = 'static';
      else {
        const v6 = val('v6'), len = val('v6len'), gw = val('v6gw');
        const bad = (v6 && !isV6(v6)) ? 'IPv6 address' : (len && !(+len >= 1 && +len <= 128)) ? 'Prefix length' : (gw && !isV6(gw)) ? 'IPv6 gateway' : null;
        if (bad) { this.renderIp({ text: `${bad}: check the value.`, err: true }); return; }
        Object.assign(c, { v6mode: 'static', v6: v6 || null, v6len: +len || 64, v6gw: gw || null });
        msg = msg || { text: 'Saved.' };
      }
    }
    this.net.bump();
    this.net.compute();
    this.onChange();
    this.renderIp(msg);
  }
  // ---------------- web browser
  buildWeb() {
    const url = h('input', { type: 'text', class: 'url', value: 'http://', 'aria-label': 'Address', spellcheck: 'false', autocapitalize: 'off' });
    this.urlEl = url;
    this.page = h('div', { class: 'page' }, h('p', { class: 'muted' }, 'Enter an address or a name, for example http://192.168.1.100'));
    const form = h('form', { class: 'urlbar' }, url, h('button', { type: 'submit', class: 'btn' }, 'Go'));
    form.addEventListener('submit', (e) => { e.preventDefault(); this.browse(url.value); });
    this.webEl.append(form, this.page);
  }
  // open an address as if typed in the bar (the solution's "Open it")
  go(raw) { if (this.urlEl) this.urlEl.value = raw; this.browse(raw); }
  // opens an address in the Web Browser tab
  browse(raw) {
    const r = webGet(this.net, this.dev, raw);
    this.page.replaceChildren(h('h3', { class: r.ok ? 'ok' : 'bad' }, r.title), h('p', {}, r.text));
    this.onChange();
  }
  // ---------------- server services
  renderSvc() {
    const s = this.dev.cfg.svc;
    if (!s) return;
    const tog = (k, label) => h('label', { class: 'tog' }, h('input', { type: 'checkbox', checked: s[k] ? true : null, onchange: (e) => { s[k] = e.target.checked; this.net.compute(); this.onChange(); } }), h('span', {}, label));
    const list = [tog('http', 'HTTP (TCP 80)'), tog('https', 'HTTPS (TCP 443)'), tog('dns', 'DNS (UDP 53)'), tog('syslog', 'Syslog (UDP 514)'), tog('ntp', 'NTP (UDP 123)'), tog('tftp', 'TFTP (UDP 69)')];
    if (s.dhcp) list.push(h('label', { class: 'tog' }, h('input', { type: 'checkbox', checked: s.dhcp.on ? true : null, onchange: (e) => { s.dhcp.on = e.target.checked; this.net.compute(); this.onChange(); } }), h('span', {}, 'DHCP server')));
    const recs = h('table', { class: 'mini' }, h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Address'), h('th', {}, ''))),
      h('tbody', {}, (s.dnsRecs || []).map((r, i) => h('tr', {}, h('td', {}, r.name), h('td', { class: 'mono' }, r.ip),
        h('td', {}, h('button', { type: 'button', class: 'btn-x', 'aria-label': 'Remove ' + r.name, onclick: () => { s.dnsRecs.splice(i, 1); this.onChange(); this.renderSvc(); } }, 'Remove'))))));
    const nm = h('input', { type: 'text', placeholder: 'www.example.lab', 'aria-label': 'Record name', spellcheck: 'false', autocapitalize: 'off' });
    const ad = h('input', { type: 'text', placeholder: '192.168.1.100', 'aria-label': 'Record address', inputmode: 'decimal' });
    const msg = h('span', { class: 'pc-msg' });
    const add = h('form', { class: 'addrec' }, nm, ad, h('button', { type: 'submit', class: 'btn' }, 'Add record'), msg);
    add.addEventListener('submit', (e) => {
      e.preventDefault();
      const n = nm.value.trim(), a = ad.value.trim();
      if (n.length > 253 || !/^[a-z0-9][a-z0-9.-]*$/i.test(n) || !isIp(a)) { msg.textContent = 'Enter a host name and an IPv4 address.'; msg.className = 'pc-msg bad'; return; }
      s.dnsRecs = (s.dnsRecs || []).filter((r) => r.name.toLowerCase() !== n.toLowerCase()).concat([{ name: n, ip: a }]);
      this.onChange();
      this.renderSvc();
    });
    const rx = (this.dev.rt.syslogRx || []).slice(-40).reverse();
    const logs = h('div', { class: 'syslog' }, rx.length ? rx.map((m) => h('div', { class: 'mono' }, `${m.from}  ${m.msg}`)) : h('p', { class: 'muted' }, 'No syslog messages received yet.'));
    this.svcEl.replaceChildren(
      h('div', { class: 'svc-grid' }, list),
      h('h4', {}, 'DNS records'), recs, add,
      h('h4', {}, 'Syslog messages received'), logs);
  }
}
