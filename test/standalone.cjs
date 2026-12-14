// The one-file build: offline, saving, export and import.
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true });
  await ctx.route(/^https?:/, (r) => r.abort()); // no network at all
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const url = 'file://' + path.resolve('dist-standalone/PontisLabs.html');
  await page.goto(url + '#lab-cli-basics');
  await page.waitForTimeout(500);
  console.log('fonts:', await page.evaluate(async () => { await document.fonts.ready; return ['IBM Plex Sans', 'IBM Plex Mono', 'IBM Plex Sans Condensed'].map((f) => f + '=' + document.fonts.check(`600 16px "${f}"`)).join(' '); }));
  let t = page.locator('.con-pane:not([hidden]) .term-in');
  await t.click();
  for (const l of ['', 'en', 'conf t', 'hostname CORE9', 'end']) { await t.fill(l); await t.press('Enter'); await page.waitForTimeout(120); }
  await page.waitForTimeout(1800);
  await page.reload();
  await page.waitForTimeout(500);
  t = page.locator('.con-pane:not([hidden]) .term-in');
  await t.click();
  await t.fill(''); await t.press('Enter'); await page.waitForTimeout(200);
  const prompt = await page.locator('.con-pane:not([hidden]) .term-prompt').innerText();
  console.log('prompt after reload:', prompt);
  await page.screenshot({ path: 'shots/70-standalone-lab.png' });
  // export
  await page.goto(url + '#progress');
  await page.waitForTimeout(300);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Export progress')]);
  const file = path.resolve('shots/backup.json');
  await dl.saveAs(file);
  const backup = JSON.parse(require('fs').readFileSync(file, 'utf8'));
  console.log('export:', dl.suggestedFilename(), Object.keys(backup.data).join(','), 'labs:', Object.keys(backup.labs).join(','));
  await page.screenshot({ path: 'shots/71-standalone-progress.png', fullPage: true });
  // wipe and import
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(300);
  const before = await page.locator('.figs .fig-n').first().innerText();
  await page.setInputFiles('input[type=file]', file);
  await page.waitForTimeout(400);
  const after = await page.locator('.figs').first().innerText();
  console.log('labs tile before import:', before, '| after import:', after.replace(/\s+/g, ' ').slice(0, 120));
  await page.goto(url + '#lab-cli-basics');
  await page.waitForTimeout(400);
  t = page.locator('.con-pane:not([hidden]) .term-in');
  await t.click(); await t.fill(''); await t.press('Enter'); await page.waitForTimeout(200);
  console.log('prompt after import:', await page.locator('.con-pane:not([hidden]) .term-prompt').innerText(), '| tasks:', await page.locator('.prog .count').innerText());
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  process.exitCode = errors.length ? 1 : 0;
})();
