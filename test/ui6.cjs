// Study features after the v1.1 rebuild: deck filter, table/grid/order drills, typed flashcards, speed round,
// topic map links, topic quiz feedback and the weakest-topics list.
const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const fails = [];
  const ok = (cond, msg) => { if (!cond) fails.push(msg); };
  const watch = (p) => { p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); };
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  watch(page);
  const go = async (h) => { await page.goto('http://localhost:8765/#' + h); await page.waitForTimeout(300); };
  await go('drills');
  await page.evaluate(() => { localStorage.clear(); });
  await go('drills');
  const all = await page.locator('.decks li').count();
  ok(all >= 60, `deck rows ${all}`);
  await page.fill('.deck-find', '2.5');
  await page.waitForTimeout(100);
  const shown = await page.locator('.decks li:not([hidden])').count();
  ok(shown >= 3 && shown < all, `filter 2.5 shows ${shown}`);
  // table drill: typed numbers and picked descriptions
  await go('deck-ad');
  await page.click('text=Fill the table');
  const vals = ['0', '1', '20', '90', '110', '115', '120', '170', '200', '255'];
  const cells = page.locator('.cell-in');
  for (let i = 0; i < vals.length; i++) await cells.nth(i).fill(vals[i]);
  await page.click('text=Check answers');
  ok((await page.locator('.score').first().textContent()).startsWith('10 of 10'), 'AD table all correct');
  await go('deck-stp');
  await page.click('text=Fill the tables');
  const states = page.locator('.tdrill').nth(1);
  const sel = states.locator('select');
  const want = [['No', 'No', 'Receives only'], ['No', 'No', 'Sends and receives'], ['No', 'Yes', 'Sends and receives'], ['Yes', 'Yes', 'Sends and receives'], ['No', 'No', 'None']];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) await sel.nth(r * 3 + c).selectOption(want[r][c]);
  await states.locator('text=Check answers').click();
  ok((await states.locator('.score').textContent()).startsWith('15 of 15'), 'STP states table all correct');
  // grid and order drills
  await go('deck-etherchannel');
  await page.click('text=Fill the grid');
  await page.locator('.matrix select').first().selectOption('Yes');
  await page.click('text=Check answers');
  ok((await page.locator('.score').textContent()).includes('of 25'), 'grid scored');
  await go('deck-ospf-states');
  await page.click('text=Put in order');
  for (const s of ['Down', 'Init', '2-Way', 'ExStart', 'Exchange', 'Loading', 'Full']) await page.locator('.pool button', { hasText: new RegExp('^' + s + '$') }).click();
  ok((await page.locator('.odrill .muted').first().textContent()).includes('Perfect'), 'order completed');
  // typed flashcards on a deck with short answers
  await go('drills');
  await page.check('.tog input');
  await go('deck-ad');
  const q = await page.locator('.card-q').textContent();
  ok(q.length > 5, 'flashcard shows');
  if (await page.locator('.card-in').count()) {
    await page.fill('.card-in', 'zzz');
    await page.click('text=Check');
    ok(await page.locator('.card-a.bad').count() === 1, 'wrong typed answer marked');
    await page.keyboard.press('1');
  }
  // speed round: answer a few
  await go('speed');
  await page.click('text=Start the round');
  for (let i = 0; i < 4; i++) { await page.locator('.opt').first().click(); await page.waitForTimeout(950); }
  ok(await page.locator('.opt').count() >= 2, 'speed round shows options');
  // topic map: links to decks, labs and quiz
  await go('topics');
  ok(await page.locator('.topic').count() === 54, 'topics listed');
  await page.click('#topic-2\\.4 a[href="#deck-etherchannel"]');
  await page.waitForTimeout(250);
  ok(page.url().endsWith('#deck-etherchannel'), 'topic deck link');
  await go('topics-4.6');
  ok(await page.locator('#topic-4\\.6.focus').count() === 1, 'focused topic');
  await page.click('#topic-4\\.6 a.quiz');
  await page.waitForTimeout(300);
  ok((await page.locator('.exam-bar strong').textContent()).includes('Topic quiz 4.6'), 'topic quiz started');
  // answer every question wrong-or-right, check the topic line, finish
  for (let i = 0; i < 10; i++) {
    const choice = page.locator('.choice input').first();
    if (await choice.count()) await choice.check();
    else { const s = page.locator('.matchq select'); for (let k = 0; k < await s.count(); k++) await s.nth(k).selectOption({ index: 1 }); }
    await page.click('text=Submit answer');
    ok(await page.locator('.q-topic a[href="#topics-4.6"]').count() === 1, 'feedback names topic 4.6');
    if (await page.locator('text=See results').count()) { await page.click('text=See results'); break; }
    await page.click('text=Next question');
  }
  await page.waitForTimeout(200);
  ok(await page.locator('.result-head').count() === 1, 'results shown');
  await page.screenshot({ path: 'shots/70-topic-results.png' });
  // phone: topics and deck list
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const ph = await ctx.newPage();
  watch(ph);
  await ph.goto('http://localhost:8765/#topics-1.9');
  await ph.waitForTimeout(400);
  await ph.screenshot({ path: 'shots/71-phone-topics.png' });
  await ph.goto('http://localhost:8765/#drills');
  await ph.waitForTimeout(300);
  await ph.screenshot({ path: 'shots/72-phone-drills.png' });
  const w = await ph.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 391, `phone page width ${w}`);
  console.log(fails.length ? 'FAIL\n' + fails.join('\n') : 'all checks pass');
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  process.exitCode = fails.length || errors.length ? 1 : 0;
})();
