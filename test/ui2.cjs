// Study pages on a desktop, and a lab in a narrow window: drills of each kind, subnetting, practice exams and progress
// (screenshots in shots/). The phone version has its own test, ui11.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => { p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); };
  // desktop study views
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  watch(page);
  const go = async (h) => { await page.goto('http://localhost:8765/#' + h); await page.waitForTimeout(350); };
  await go('lab-stp-roles');
  await page.screenshot({ path: 'shots/20-stp.png' });
  await go('lab-dhcp');
  await page.click('.dev-tabs button[data-dev="PC1"]');
  await page.click('.pc-tabs button[data-k="ip"]');
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'shots/21-pc-ip.png' });
  await go('deck-ad');
  await page.click('text=Fill the table');
  const cells = page.locator('.cell-in');
  const vals = ['0', '1', '20', '90', '110', '115', '120', '170', '200', '9'];
  for (let i = 0; i < vals.length; i++) await cells.nth(i).fill(vals[i]);
  await page.click('text=Check answers');
  await page.screenshot({ path: 'shots/22-fill.png' });
  await go('deck-dtp-vtp');
  await page.click('text=Fill the grid');
  await page.screenshot({ path: 'shots/23-matrix.png' });
  await go('deck-ospf');
  await page.click('text=Show answer');
  await page.screenshot({ path: 'shots/24-flash.png' });
  await page.keyboard.press('3');
  await go('deck-ospf-states');
  await page.click('text=Put in order');
  await page.screenshot({ path: 'shots/25-order.png' });
  await go('subnetting');
  await page.click('text=Show answer');
  await page.screenshot({ path: 'shots/26-subnet.png' });
  await go('exam');
  await page.screenshot({ path: 'shots/27-exam.png' });
  await page.click('text=Start 20 questions');
  await page.waitForTimeout(200);
  const first = page.locator('.choice input').first();
  if (await first.count()) await first.check(); else { const s = page.locator('.matchq select'); for (let i = 0; i < await s.count(); i++) await s.nth(i).selectOption({ index: 1 }); }
  await page.click('text=Submit answer');
  await page.screenshot({ path: 'shots/28-exam-q.png' });
  await page.click('text=Quit');
  await page.click('.confirm .btn.danger');
  await page.click('text=Start the simulation');
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'shots/29-sim.png' });
  await page.click('text=Quit');
  await page.click('.confirm .btn.danger');
  await go('progress');
  await page.screenshot({ path: 'shots/30-progress.png', fullPage: true });
  // a narrow window (a phone gets no labs, but a small window or a tablet held upright stacks the lab like this)
  const ctx = await browser.newContext({ viewport: { width: 390, height: 664 } });
  const ph = await ctx.newPage();
  watch(ph);
  await ph.goto('http://localhost:8765/#lab-vlans');
  await ph.waitForTimeout(500);
  await ph.screenshot({ path: 'shots/40-narrow-brief.png' });
  await ph.click('.pane-switch button[data-p="bench"]');
  await ph.waitForTimeout(300);
  const t = ph.locator('.con-pane:not([hidden]) .term-in');
  await t.click();
  for (const l of ['', 'en', 'show vlan brief']) { await t.fill(l); await t.press('Enter'); await ph.waitForTimeout(150); }
  await ph.screenshot({ path: 'shots/41-narrow-console.png' });
  await ph.goto('http://localhost:8765/#labs'); await ph.waitForTimeout(300);
  await ph.screenshot({ path: 'shots/42-narrow-labs.png' });
  await ph.goto('http://localhost:8765/#subnetting'); await ph.waitForTimeout(300);
  await ph.screenshot({ path: 'shots/43-narrow-subnet.png' });
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  process.exitCode = errors.length ? 1 : 0;
})();
