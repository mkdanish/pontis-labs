// Drive whole labs through the UI using the solution panel, then count completed tasks.
const { chromium } = require('playwright');
const ids = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('http://localhost:8765/#labs');
  await page.evaluate(() => localStorage.clear());
  for (const id of ids) {
    await page.goto('http://localhost:8765/#lab-' + id);
    await page.waitForTimeout(400);
    await page.click('.solution summary');
    const steps = page.locator('.solution .step');
    const n = await steps.count();
    for (let i = 0; i < n; i++) {
      const st = steps.nth(i);
      const btn = st.locator('button.btn:not(.ghost)');
      let txt = await st.innerText();
      const ti = await st.getAttribute('data-task');
      if (ti != null && await btn.count()) { await btn.first().click(); await page.waitForTimeout(100); txt = await st.innerText(); }
      if (ti != null) {
        const li = page.locator(`.task[data-i="${ti}"]`);
        const ans = (await st.locator('code, strong').last().innerText()).trim();
        if (await li.locator('.ask-in').count()) { await li.locator('.ask-in').fill(ans); await li.locator('form.ask button').click(); }
        else await li.locator('.opt', { hasText: ans }).first().click();
        await page.waitForTimeout(200);
      } else if (await btn.count()) {
        await btn.first().click();
        // wait until the active console stops typing
        await page.waitForTimeout(300);
        await page.waitForFunction(() => !document.querySelector('.term.busy, .term.typing'), null, { timeout: 60000 });
        await page.waitForTimeout(400);
      } else if (/^Press /.test(txt)) {
        const label = txt.replace(/^Press /, '').replace(/\.$/, '').trim();
        await page.click(`.acts button:has-text("${label}")`);
        await page.waitForTimeout(300);
      } else {
        const m = /^Task (\d+): (.*)$/s.exec(txt.trim());
        if (m) {
          const li = page.locator('.task').nth(+m[1] - 1);
          if (await li.locator('.ask-in').count()) { await li.locator('.ask-in').fill(m[2].trim()); await li.locator('form.ask button').click(); }
          else await li.locator('.opt', { hasText: m[2].trim() }).first().click();
          await page.waitForTimeout(200);
        }
      }
    }
    await page.waitForTimeout(900);
    const count = await page.locator('.prog .count').innerText();
    const missing = await page.$$eval('.task:not(.ok):not(.info) .tbody > p:first-child', (els) => els.map((e) => e.textContent.slice(0, 80)));
    console.log(`${id.padEnd(16)} ${count}${missing.length ? '\n   missing: ' + missing.join('\n   missing: ') : ''}`);
    await page.screenshot({ path: `shots/50-${id}.png` });
  }
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  process.exitCode = errors.length ? 1 : 0;
})();
