// First UI check: a lab opens, the console takes commands and pages long output, tasks turn green, and every
// main page loads without errors (screenshots in shots/).
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'shots/01-lab-start.png' });
  // open R1 console and type
  const term = page.locator('.con-pane:not([hidden]) .term-in');
  await term.click();
  const type = async (s) => { await term.fill(s); await term.press('Enter'); await page.waitForTimeout(120); };
  await type('');
  await type('enable');
  await type('show version');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'shots/02-more.png' });
  await term.press('q');
  await type('sh ip int br');
  await type('conf t');
  await type('hostname R1');
  await type('no ip domain-lookup');
  await type('line con 0');
  await type('logging synchronous');
  await type('exit');
  await type('int g0/0');
  await type('description Link to SW1');
  await type('no shut');
  await page.waitForTimeout(1500);
  await term.fill('ip addr');
  await term.press('?');
  await page.waitForTimeout(200);
  await term.fill('');
  await type('end');
  await type('copy run start');
  await type('');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'shots/03-lab-working.png' });
  const tasks = await page.$$eval('.task', (els) => els.map((e) => (e.classList.contains('ok') ? 'OK ' : '-- ') + e.textContent.slice(0, 60)));
  console.log(tasks.join('\n'));
  const out = await page.$$eval('.con-pane:not([hidden]) .tl', (els) => els.slice(-40).map((e) => e.textContent).join('\n'));
  console.log(out);
  for (const r of ['labs', 'drills', 'deck-ad', 'deck-dtp-vtp', 'topics', 'topics-2.5', 'subnetting', 'exam', 'progress']) {
    await page.goto('http://localhost:8765/#' + r);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `shots/10-${r}.png`, fullPage: false });
  }
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  process.exitCode = errors.length ? 1 : 0;
})();
