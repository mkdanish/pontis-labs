// Saving a lab: configure a router, reload the page, and the configuration is still there (prints the output and
// the storage keys).
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  await page.goto('http://localhost:8765/#lab-router-ifaces');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(300);
  let t = page.locator('.con-pane:not([hidden]) .term-in');
  await t.click();
  for (const l of ['', 'en', 'conf t', 'hostname EDGE7', 'int g0/0', 'ip add 10.9.9.1 255.255.255.0', 'no shut', 'end']) { await t.fill(l); await t.press('Enter'); await page.waitForTimeout(120); }
  await page.waitForTimeout(2000);
  await page.reload();
  await page.waitForTimeout(500);
  t = page.locator('.con-pane:not([hidden]) .term-in');
  await t.click();
  for (const l of ['', 'show ip int brief | include 10.9']) { await t.fill(l); await t.press('Enter'); await page.waitForTimeout(150); }
  const out = await page.$$eval('.con-pane:not([hidden]) .tl', (els) => els.slice(-12).map((e) => e.textContent).join('\n'));
  console.log(out);
  const keys = await page.evaluate(() => Object.keys(localStorage));
  console.log(keys);
  await browser.close();
})();
