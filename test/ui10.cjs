// The exam simulation holds three labs from the bank: they open in place, show no hints or marks, keep their work
// across a reload, and are graded with the rest of the exam.
//   needs the built app served on http://localhost:8765 (cd dist && python3 -m http.server 8765)
const { chromium } = require('playwright');
(async () => {
  const { EXAM_LABS } = await import('../src/labs/index.js');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const fails = [];
  const expect = (ok, what) => { if (!ok) fails.push(what); };
  await page.goto('http://localhost:8765/#exam');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: 'Start the simulation' }).click();
  await page.waitForTimeout(300);
  const items = await page.locator('.navbox .qn').count();
  const labs = await page.locator('.navbox .qn.lab').count();
  expect(items === 103 && labs === 3, `103 items with 3 labs (got ${items} items, ${labs} labs)`);
  // open the first lab
  await page.locator('.navbox .qn.lab').first().click();
  await page.waitForTimeout(500);
  const title = (await page.locator('.lab-bar h2').textContent()).trim();
  const lab = EXAM_LABS.find((l) => l.title === title);
  expect(!!lab, `the lab shown is in the bank (${title})`);
  expect(await page.locator('.exam-lab .hint-btn, .exam-lab .solution, .exam-lab .coach, .exam-lab .done-box').count() === 0, 'no hints, solution or coach in an exam lab');
  expect(/Lab 1 of 3/.test(await page.locator('.exam-bar .count').textContent()), 'the bar says Lab 1 of 3');
  await page.screenshot({ path: 'shots/exam-lab.png' });
  // type the lab's solution on each device
  for (const step of lab.solution.filter((s) => s.dev)) {
    await page.locator(`.exam-lab .dev-tabs [data-dev="${step.dev}"]`).click();
    const term = page.locator('.exam-lab .con-pane:not([hidden]) .term-in');
    for (const line of step.cli.split('\n')) {
      await term.fill(line);
      await term.press('Enter');
      await page.waitForTimeout(60);
      // answer "[confirm]" style questions with Enter
      if (/crypto key generate|copy run|write/.test(line)) { await page.waitForTimeout(300); await term.press('Enter'); }
    }
  }
  expect(await page.locator('.exam-lab .task.ok, .exam-lab .task.now').count() === 0, 'no task marks while the exam runs');
  await page.waitForTimeout(1600); // the lab saves its work after a short pause
  // the work survives moving to another item and reloading the page
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.waitForTimeout(300);
  expect(await page.locator('.exam-lab').count() === 0, 'moving on closes the lab');
  await page.waitForTimeout(1700);
  await page.reload();
  await page.waitForTimeout(600);
  const done = await page.locator('.navbox .qn.lab.ans').count();
  expect(done === 1, `the worked lab counts as answered after a reload (${done})`);
  // submit and read the lab's grade
  await page.getByRole('button', { name: 'Review and submit' }).first().click();
  await page.getByRole('button', { name: 'Submit the exam' }).click();
  await page.waitForTimeout(800);
  const head = await page.locator('.result-head').textContent();
  const graded = lab.tasks.length;
  expect(new RegExp(`Labs: ${graded} of \\d+ tasks done`).test(head), `results count the solved lab's ${graded} tasks: ${head.replace(/\s+/g, ' ').slice(0, 160)}`);
  await page.getByRole('tab', { name: 'All items' }).click();
  const summary = await page.locator('.rq', { hasText: `Lab: ${title}` }).locator('summary').textContent();
  expect(summary.includes(`${graded} of ${graded}`), `the solved lab shows ${graded} of ${graded}: ${summary}`);
  await page.locator('.rq', { hasText: `Lab: ${title}` }).locator('summary').click();
  expect(await page.locator('.rq', { hasText: `Lab: ${title}` }).locator('.lab-marks li.right').count() === graded, 'every task of the solved lab is marked done');
  await page.screenshot({ path: 'shots/exam-results.png', fullPage: false });
  console.log(fails.length ? 'FAIL\n  ' + fails.join('\n  ') : `ok: exam labs (${title})`);
  console.log(errors.length ? 'errors:\n  ' + errors.join('\n  ') : 'no page errors');
  await browser.close();
  process.exitCode = fails.length || errors.length ? 1 : 0;
})();
