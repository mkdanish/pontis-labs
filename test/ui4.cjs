// Dark theme and narrow layout: a lab, a deck and the progress page in dark mode, and the console in a narrow window.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('http://localhost:8765/#lab-stp-roles');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.waitForTimeout(400);
  const t = page.locator('.con-pane:not([hidden]) .term-in');
  await t.click();
  for (const l of ['', 'en', 'show spanning-tree vlan 1']) { await t.fill(l); await t.press('Enter'); await page.waitForTimeout(150); }
  await page.screenshot({ path: 'shots/60-dark-lab.png' });
  await page.goto('http://localhost:8765/#deck-dtp-vtp');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.click('text=Cheat sheet');
  await page.screenshot({ path: 'shots/61-dark-deck.png' });
  await page.goto('http://localhost:8765/#progress');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'shots/62-dark-progress.png' });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 664 } });
  const ph = await ctx.newPage();
  await ph.goto('http://localhost:8765/#lab-vlans');
  await ph.waitForTimeout(300);
  await ph.click('.pane-switch button[data-p="bench"]');
  const pt = ph.locator('.con-pane:not([hidden]) .term-in');
  await pt.click();
  for (const l of ['', 'en', 'show vlan brief']) { await pt.fill(l); await pt.press('Enter'); await ph.waitForTimeout(150); }
  await ph.screenshot({ path: 'shots/63-narrow-console.png' });
  await ph.goto('http://localhost:8765/#subnetting');
  await ph.waitForTimeout(300);
  await ph.screenshot({ path: 'shots/64-narrow-subnet.png' });
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  process.exitCode = errors.length ? 1 : 0;
})();
