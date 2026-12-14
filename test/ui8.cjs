// Expert labs: listed, open without errors, and "Type it" logs in with the lab's credentials after hardening.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const fails = [];
  const expect = (ok, what) => { if (!ok) fails.push(what); };
  await page.goto('http://localhost:8765/#labs');
  await page.evaluate(() => localStorage.clear());
  await page.goto('http://localhost:8765/#labs');
  await page.waitForTimeout(400);
  const names = await page.locator('.unit strong').allTextContents();
  for (const t of ['Expert lab: fundamentals from the wire up', 'Expert lab: the campus access layer', 'Expert lab: every routing decision', 'Expert lab: the services that make it work', 'Expert lab: lock down the office', 'Mega lab: the whole blueprint']) expect(names.includes(t), 'listed: ' + t);
  const megaNames = await page.locator('.rack-group').first().locator('.unit strong').allTextContents();
  expect(megaNames[megaNames.length - 1] === 'Mega lab: the whole blueprint', 'all-domains lab listed last among mega labs');
  for (const id of ['x-fundamentals', 'x-access', 'x-routing', 'x-services', 'x-security', 'mega-all']) {
    await page.goto('http://localhost:8765/#lab-' + id);
    await page.waitForTimeout(500);
    const n = await page.locator('.tasks > li').count();
    expect(n >= 30, `${id}: ${n} tasks shown`);
  }
  // credentials: harden R1, log out, then let a later step log back in by itself
  await page.goto('http://localhost:8765/#lab-x-security');
  await page.waitForTimeout(500);
  await page.click('.solution summary');
  const btns = page.locator('.solution .step button:has-text("Type it on R1")');
  await btns.nth(0).click();
  await page.waitForTimeout(9000);
  const t = page.locator('.con-pane:not([hidden]) .term-in');
  await t.fill('end'); await t.press('Enter');
  await t.fill('exit'); await t.press('Enter');
  await page.waitForTimeout(400);
  await btns.nth(1).click();
  await page.waitForTimeout(12000);
  const out = await page.locator('.con-pane:not([hidden]) .term-out').innerText();
  expect(/User Access Verification/.test(out), 'console asked for a login after exit');
  expect(/R1\(config-line\)#/.test(out) && !/% (Invalid|Bad|Login invalid)/.test(out.split('User Access Verification').pop()), 'Type it logged in and configured the VTY lines');
  await page.screenshot({ path: 'shots/31-expert-security.png' });
  console.log(fails.length ? 'FAILED: ' + fails.join(' | ') : 'all checks pass');
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  process.exitCode = fails.length || errors.length ? 1 : 0;
})();
