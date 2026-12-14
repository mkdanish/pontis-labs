// Screenshots of every main view: node test/shots.cjs <prefix> [dark] [phone]
const { chromium, devices } = require('playwright');
const pre = process.argv[2] || 'v';
const dark = process.argv.includes('dark'), phone = process.argv.includes('phone');
(async () => {
  const browser = await chromium.launch();
  const ctx = phone ? await browser.newContext({ ...devices['iPhone 13'], colorScheme: dark ? 'dark' : 'light' }) : await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: dark ? 'dark' : 'light' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const go = async (h, wait = 350) => { await page.goto('http://localhost:8765/#' + h); await page.waitForTimeout(wait); };
  // seed some progress so the pages show data
  await go('labs');
  await page.evaluate(() => {
    localStorage.clear();
    const now = Date.now(), day = 864e5;
    const days = []; for (let i = 0; i < 40; i++) if (i % 3 !== 1) { const d = new Date(now - i * day); days.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); }
    localStorage.setItem('rackside:progress', JSON.stringify({ v: 1, labs: { 'cli-basics': { done: [true, true, true, true, true, true, true, true, true], answers: { 8: 3 }, completed: true, t: now }, 'vlans': { done: [false, true, true, true], answers: {}, completed: false, t: now - 5000 } }, lastLab: 'vlans', subnet: { network: { n: 12, ok: 9, best: 5 }, mask: { n: 6, ok: 6, best: 6 } }, drills: { speedBest: 14 }, settings: { paging: true, typed: false }, days }));
    const cards = {}; ['ad:t0:1', 'ad:t1:1', 'ad:t2:1', 'ad:t3:1', 'stp-cost:t0:1', 'stp-cost:t1:1', 'ospf:c0', 'ospf:c1', 'ports:t0:2'].forEach((id, i) => { cards[id] = { s: 3 + (i % 3), n: 4, lapse: 0, due: now + day * (i + 1), at: now }; });
    cards['ad:t4:1'] = { s: 1, n: 1, lapse: 0, due: now - 1000, at: now - day };
    localStorage.setItem('rackside:srs', JSON.stringify({ v: 1, cards }));
    localStorage.setItem('rackside:exams', JSON.stringify({ v: 1, q: { f01: { n: 1, ok: 1, last: true, at: now }, f02: { n: 1, ok: 0, last: false, at: now }, c05: { n: 1, ok: 1, last: true, at: now } }, list: [{ t: now - 3 * day, mode: 'practice', n: 20, ok: 14, secs: 900, dom: { 1: [3, 4], 2: [4, 4], 3: [3, 5], 4: [2, 2], 5: [1, 3], 6: [1, 2] }, wrong: ['f02'] }] }));
  });
  await page.reload();
  await page.waitForTimeout(300);
  const shot = async (name) => { await page.screenshot({ path: `shots/${pre}-${name}.png` }); };
  await go('lab-vlans', 600); await shot('lab');
  if (phone) { await page.click('.pane-switch button[data-p="bench"]'); await page.waitForTimeout(300); await shot('lab-bench'); }
  await go('lab-mega-campus', 600); await shot('mega');
  await go('labs'); await shot('labs');
  await go('drills'); await shot('drills');
  await go('deck-ospf'); await page.click('text=Show answer'); await page.waitForTimeout(150); await shot('flash');
  await go('deck-ad'); await page.click('text=Fill the table'); await shot('fill');
  await go('subnetting'); await page.click('text=Show answer'); await page.waitForTimeout(150); await shot('subnet');
  await go('exam'); await shot('exam');
  await page.click('text=Start 20 questions'); await page.waitForTimeout(200); await shot('question');
  await page.click('text=Quit'); await page.click('.confirm .btn.danger');
  await go('progress'); await shot('progress');
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
})();
