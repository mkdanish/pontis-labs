// Ping tasks need a real ping; the first console command runs; floating routes take the right next hop.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const fails = [];
  const expect = (ok, what) => { if (!ok) fails.push(what); };
  await page.goto('http://localhost:8765/#labs');
  await page.evaluate(() => localStorage.clear());
  await page.goto('http://localhost:8765/#lab-floating-static');
  await page.waitForTimeout(500);
  const typeOn = async (dev, lines) => {
    await page.click(`.dev-tabs button[data-dev="${dev}"]`);
    await page.waitForTimeout(120);
    const pcTab = page.locator('.con-pane:not([hidden]) .pc-tabs button[data-k="cmd"]');
    if (await pcTab.count()) await pcTab.click();
    const t = page.locator('.con-pane:not([hidden]) .term-in');
    for (const l of lines) { await t.fill(l); await t.press('Enter'); await page.waitForTimeout(90); }
    await page.waitForTimeout(400);
  };
  const ok = async (i) => (await page.locator(`.tasks li[data-i="${i}"]`).getAttribute('class')).includes(' ok');
  // first typed line at "Press RETURN to get started" runs
  await typeOn('R1', ['enable']);
  const out = await page.locator('.con-pane:not([hidden]) .term-out').innerText();
  expect(/R1>enable\s*$/.test(out.trim()) || out.includes('R1>enable'), 'first command echoed as R1>enable');
  await typeOn('R1', ['configure terminal', 'ip route 192.168.2.0 255.255.255.0 10.0.12.2', 'ip route 192.168.2.0 255.255.255.0 GigabitEthernet0/2 10.0.12.2 5', 'end']);
  await typeOn('R2', ['', 'enable', 'configure terminal', 'ip route 192.168.1.0 255.255.255.0 10.0.12.1', 'ip route 192.168.1.0 255.255.255.0 10.0.21.1 5', 'end']);
  expect(await ok(0), 'primary routes task done');
  expect(!(await ok(1)), 'floating task NOT done with next hop 10.0.12.2 on R1');
  expect(!(await ok(2)), 'ping task not done before any ping');
  await typeOn('R1', ['configure terminal', 'no ip route 192.168.2.0 255.255.255.0 GigabitEthernet0/2 10.0.12.2 5', 'ip route 192.168.2.0 255.255.255.0 GigabitEthernet0/2 10.0.21.2 5', 'end']);
  expect(await ok(1), 'floating task done with Gi0/2 + 10.0.21.2');
  expect(!(await ok(2)), 'ping task still not done (no ping yet)');
  await typeOn('PC1', ['ping 192.168.2.10']);
  await page.waitForTimeout(6000);
  expect(await ok(2), 'ping task done after pinging from PC1');
  expect(!(await ok(3)), 'failover task not done yet');
  await typeOn('R1', ['configure terminal', 'interface g0/1', 'shutdown', 'end']);
  expect(!(await ok(3)), 'failover task not done until PC1 pings again');
  await typeOn('PC1', ['ping 192.168.2.10']);
  await page.waitForTimeout(6000);
  expect(await ok(3), 'failover task done after the new ping');
  await page.screenshot({ path: 'shots/30-ping-tasks.png' });
  console.log(fails.length ? 'FAILED: ' + fails.join(' | ') : 'all checks pass');
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  process.exitCode = fails.length || errors.length ? 1 : 0;
})();
