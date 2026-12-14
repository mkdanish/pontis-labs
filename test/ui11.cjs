// The phone version: an iPhone gets the study pages only (no labs, no exam simulation) with a tab bar at the bottom,
// nothing scrolls sideways or zooms on focus, each answer box asks for the right keyboard, and what matters next is
// brought on screen (screenshots in shots/).
//   needs the built app served on http://localhost:8765 (cd dist && python3 -m http.server 8765)
const { chromium, devices } = require('playwright');
// what a page gets to draw in: a zoomed display, an iPhone SE, an iPhone 13 and a Pro Max under Safari's bars, and a phone held sideways
const SIZES = [[320, 450], [375, 548], [390, 664], [430, 739], [844, 390]];
const PAGES = ['drills', 'deck-ad', 'review', 'speed', 'subnetting', 'exam', 'topics', 'progress'];
(async () => {
  const browser = await chromium.launch();
  const errors = [], fails = [];
  const expect = (ok, what) => { if (!ok) fails.push(what); };
  const phone = async (w, hgt, more) => {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: w, height: hgt }, screen: { width: w, height: hgt }, ...more });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    p.go = async (r) => { await p.goto('http://localhost:8765/' + (r ? '#' + r : '')); await p.waitForTimeout(300); };
    return p;
  };
  // true when the element is on screen, clear of the header side and of the tab bar
  const inView = (p, sel) => p.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect(), bar = document.querySelector('.tabs').getBoundingClientRect();
    return r.height > 0 && r.top >= 0 && r.bottom <= bar.top;
  }, sel);

  // ---- every size: the start page, the tab bar, no sideways scroll, no text box under 16 px (iOS zooms in on those)
  for (const [w, hgt] of SIZES) {
    const p = await phone(w, hgt);
    for (const r of ['', 'labs', 'lab-vlans']) {
      await p.go(r);
      expect((await p.locator('h1').first().textContent()) === 'Drills', `${w}: "#${r}" opens the drills`);
    }
    const tabs = await p.evaluate(() => [...document.querySelectorAll('.tabs a')].filter((a) => a.getBoundingClientRect().width > 0).map((a) => a.textContent.trim()));
    expect(tabs.join() === 'Drills,Subnetting,Exam,Topics,Progress', `${w}: five tabs without Labs (got ${tabs})`);
    const bar = await p.evaluate(() => { const t = document.querySelector('.tabs'), r = t.getBoundingClientRect(); return { pos: getComputedStyle(t).position, bottom: r.bottom, vh: innerHeight, current: document.querySelector('.tabs [aria-current]').textContent.trim() }; });
    expect(bar.pos === 'fixed' && Math.abs(bar.bottom - bar.vh) < 1 && bar.current === 'Drills', `${w}: the tab bar is fixed at the bottom with Drills current`);
    await p.go('progress');
    await p.locator('.tog', { hasText: 'Type answers' }).locator('input').check();
    for (const r of PAGES) {
      await p.go(r);
      if (r === 'deck-ad') await p.getByRole('tab', { name: 'Fill the table' }).click();
      const m = await p.evaluate(() => ({
        sw: document.body.scrollWidth, cw: document.documentElement.clientWidth,
        small: [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]), select, textarea')].filter((e) => e.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.className || e.tagName),
        boxes: document.querySelectorAll('input[type=text], select').length,
      }));
      expect(m.sw <= m.cw, `${w}: nothing on #${r} is wider than the screen (${m.sw} > ${m.cw})`);
      expect(!m.small.length, `${w}: #${r} has no text box under 16 px (${m.small})`);
      if (/deck-ad|subnetting|exam/.test(r)) expect(m.boxes > 0, `${w}: #${r} shows its answer boxes`);
    }
    // a flashcard opens with its button on screen, and the grades follow the answer on screen
    await p.go('progress');
    await p.locator('.tog', { hasText: 'Type answers' }).locator('input').uncheck();
    await p.go('deck-models');
    if (hgt >= 548) expect(await inView(p, '.card-box .btn'), `${w}: "Show answer" is on screen when a deck opens`);
    await p.getByRole('button', { name: 'Show answer' }).click();
    await p.waitForTimeout(150);
    expect(await inView(p, '.grades'), `${w}: the four grades are on screen after the answer`);
    if (w === 390) await p.screenshot({ path: 'shots/70-phone-card.png' });
    // the trainer opens on its problem (a problem with five boxes is taller than a small screen, so only its top is asked for)
    await p.go('subnetting');
    expect(await inView(p, '.sn-prompt'), `${w}: the problem is on screen when the trainer opens`);
    await p.context().close();
  }

  const p = await phone(390, 664);
  // ---- the pages say nothing of labs or the simulation
  await p.go('drills');
  await p.screenshot({ path: 'shots/71-phone-drills.png' });
  await p.go('exam');
  expect(await p.getByRole('button', { name: 'Start 20 questions' }).count() === 1 && await p.getByRole('button', { name: 'Start the simulation' }).count() === 0, 'the exam page offers practice sets but no simulation');
  await p.screenshot({ path: 'shots/72-phone-exam.png' });
  await p.go('topics');
  expect(await p.locator('.t-k', { hasText: 'Labs' }).count() === 0 && await p.locator('.t-k', { hasText: 'Decks' }).count() > 50, 'the topic list has decks and questions, no labs column');
  const basics = await p.evaluate(() => { const n = [...document.querySelectorAll('.t-num')].find((e) => e.textContent === 'Basics'), a = n.getBoundingClientRect(), b = n.nextElementSibling.getBoundingClientRect(); return a.right <= b.left; });
  expect(basics, 'the "Basics" label does not run into its title');
  await p.screenshot({ path: 'shots/73-phone-topics.png' });
  await p.go('progress');
  expect(/The labs are done on a computer/.test(await p.locator('.ready-chart figcaption').textContent()) && await p.locator('.tog', { hasText: '--More--' }).count() === 0, 'the progress page explains the labs and hides the console setting');
  await p.screenshot({ path: 'shots/74-phone-progress.png' });

  // ---- a quiz: the count stays on one line, the feedback comes on screen, the next question opens at its top
  await p.go('exam');
  await p.getByRole('button', { name: 'Start 20 questions' }).click();
  await p.waitForTimeout(200);
  expect((await p.locator('.exam-bar .count').boundingBox()).height < 30, '"Question 1 of 20" is on one line');
  for (let i = 0; i < 6; i++) {
    // an answer of the question's kind: a choice, one move in an ordering question, or every list of a matching one
    if (await p.locator('.choice input').count()) await p.locator('.choice input').first().check();
    else if (await p.locator('.orderq').count()) await p.locator('.orderq .ordb:not([disabled])').first().click();
    else { const s = p.locator('.matchq select'); for (let k = 0; k < await s.count(); k++) await s.nth(k).selectOption({ index: 1 }); }
    await p.getByRole('button', { name: 'Submit answer' }).click();
    await p.waitForTimeout(150);
    expect(await inView(p, '.q-btns'), `question ${i + 1}: the Next button is on screen after the answer`);
    if (i === 0) await p.screenshot({ path: 'shots/75-phone-question.png' });
    await p.locator('.q-btns .btn').first().click();
    await p.waitForTimeout(150);
    expect(await p.evaluate(() => scrollY) === 0, `question ${i + 2} opens at the top of the page`);
  }
  // the Exam tab keeps a running set, and leads from its results back to the exam page
  await p.locator('.tabs a[data-tab=exam]').click();
  await p.waitForTimeout(200);
  expect(await p.locator('.exam-run').count() === 1, 'the Exam tab keeps a running set on screen');
  await p.getByRole('button', { name: 'Quit' }).click();
  await p.locator('.confirm .btn.danger').click();
  // a short topic quiz started on the exam page: its results are still at the address #exam
  await p.getByRole('button', { name: 'Start the quiz' }).last().click();
  for (let i = 0; i < 16 && await p.getByRole('button', { name: 'Submit answer' }).count(); i++) {
    if (await p.locator('.choice input').count()) await p.locator('.choice input').first().check();
    else if (await p.locator('.orderq').count()) await p.locator('.orderq .ordb:not([disabled])').first().click();
    else { const s = p.locator('.matchq select'); for (let k = 0; k < await s.count(); k++) await s.nth(k).selectOption({ index: 1 }); }
    await p.getByRole('button', { name: 'Submit answer' }).click();
    await p.locator('.q-btns .btn').first().click();
  }
  expect(await p.locator('.result-head').count() === 1 && await p.evaluate(() => location.hash) === '#exam', 'a finished topic quiz shows its results');
  await p.screenshot({ path: 'shots/77-phone-results.png' });
  await p.locator('.tabs a[data-tab=exam]').click();
  await p.waitForTimeout(200);
  expect(await p.getByRole('button', { name: 'Start 20 questions' }).count() === 1, 'the Exam tab leads from the results back to the exam page');

  // ---- subnetting: the number pad only where the answer is digits and dots; a comma from that pad counts as a dot
  await p.go('subnetting');
  const kinds = await p.locator('.chips .chip-btn').allTextContents();
  for (const kind of kinds.slice(1)) {
    await p.locator('.chips .chip-btn', { hasText: kind }).first().click();
    for (let n = 0; n < 5; n++) {
      const modes = await p.locator('.sn-form input').evaluateAll((els) => els.map((e) => e.getAttribute('inputmode')));
      await p.getByRole('button', { name: 'Show answer' }).click();
      const answers = await p.locator('.sn-form .fb').allTextContents();
      answers.forEach((a, i) => {
        // "/26" may be typed as 26, so a prefix length counts as a number
        const digits = /^[\d.]+$/.test(a) || /^\/\d+$/.test(a);
        expect((modes[i] === 'decimal') === digits, `${kind}: answer "${a}" asks for the ${digits ? 'number pad' : 'full keyboard'} (got ${modes[i]})`);
      });
      await p.getByRole('button', { name: 'Next problem' }).click();
    }
  }
  await p.locator('.chips .chip-btn', { hasText: 'Prefix, mask and wildcard' }).click();
  const prompt = await p.locator('.sn-prompt').textContent();
  const given = prompt.split(' ').pop();
  const ones = (ip) => ip.split('.').reduce((n, o) => n + (+o).toString(2).replace(/0/g, '').length, 0);
  const len = given.startsWith('/') ? +given.slice(1) : /wildcard/.test(prompt) ? 32 - ones(given) : ones(given);
  const mask = [0, 1, 2, 3].map((o) => 256 - 2 ** (8 - Math.max(0, Math.min(8, len - o * 8))));
  const typed = { prefix: String(len), mask: mask.join(','), wild: mask.map((o) => 255 - o).join(',') };
  for (const inp of await p.locator('.sn-form input').all()) await inp.fill(typed[await inp.getAttribute('data-k')]);
  await p.getByRole('button', { name: 'Check' }).click();
  expect(/^All right/.test(await p.locator('.verdict').textContent()), `commas for dots are accepted (${prompt}: ${JSON.stringify(typed)})`);
  await p.screenshot({ path: 'shots/76-phone-subnet.png' });

  // ---- typed flashcards: the keyboard must not capitalise or correct an answer
  await p.go('progress');
  await p.locator('.tog', { hasText: 'Type answers' }).locator('input').check();
  await p.go('deck-ports'); // every card of this deck takes a typed answer
  await p.getByRole('tab', { name: 'Flashcards' }).click();
  const box = await p.locator('.card-in').evaluate((e) => ['autocapitalize', 'autocorrect', 'autocomplete', 'spellcheck'].map((a) => e.getAttribute(a)).join());
  expect(box === 'off,off,off,false', `a typed answer box turns the keyboard helpers off (${box})`);

  // ---- a simulation left unfinished in this browser is not opened on a phone, and stays stored
  const desk = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const d = await desk.newPage();
  await d.goto('http://localhost:8765/#exam');
  await d.getByRole('button', { name: 'Start the simulation' }).click();
  await d.waitForTimeout(1900);
  const p2 = await phone(390, 664, { storageState: await desk.storageState() });
  await p2.go('exam');
  expect((await p2.locator('h1').first().textContent()) === 'Practice exams' && await p2.locator('.exam-run').count() === 0, 'a stored simulation is not opened on a phone');
  expect(/"mode":"sim"/.test(await p2.evaluate(() => localStorage.getItem('rackside:exam-live') || '')), 'the stored simulation is still there');

  console.log(fails.length ? 'FAILED:\n  ' + fails.join('\n  ') : 'phone version ok');
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  if (fails.length || errors.length) process.exit(1);
})();
