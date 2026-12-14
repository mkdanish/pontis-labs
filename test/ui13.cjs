// Backing up and moving progress: Export writes a file, Import reads it back, and where a browser or a viewer
// refuses downloads, "Show it as text" and "Use the pasted text" do the same job by hand.
//   needs the built app served on http://localhost:8765 (cd dist && python3 -m http.server 8765)
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [], fails = [];
  const expect = (ok, what) => { if (!ok) fails.push(what); };
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const cards = () => p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('rackside:srs') || '{"cards":{}}').cards).length);
  const go = async (r) => { await p.goto('http://localhost:8765/#' + r); await p.waitForTimeout(350); };

  // a little progress to back up
  await go('deck-ad');
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  await p.waitForTimeout(350);
  for (let i = 0; i < 3; i++) { await p.getByRole('button', { name: 'Show answer' }).click(); await p.locator('.grades .grade').nth(2).click(); }
  await go('progress');
  expect(await cards() === 3, 'three cards are saved in this browser');

  // ---- as text: copy it out, erase everything, paste it back
  await p.getByRole('button', { name: 'Show it as text' }).click();
  const text = await p.locator('.backup-box').inputValue();
  expect(JSON.parse(text).app === 'pontis-labs', 'the text is a Pontis Labs backup');
  await p.getByRole('button', { name: 'Erase all progress' }).click();
  await p.getByRole('button', { name: 'Erase everything' }).click();
  await p.waitForTimeout(300);
  expect(await cards() === 0, 'erasing clears the saved cards');
  await p.getByRole('button', { name: 'Show it as text' }).click();
  await p.locator('.backup-box').fill(text);
  await p.getByRole('button', { name: 'Use the pasted text' }).click();
  await p.waitForTimeout(400);
  expect(await cards() === 3, 'pasting the text back restores the cards');
  await p.screenshot({ path: 'shots/80-backup.png' });

  // text that is not a backup is refused, and changes nothing
  await p.getByRole('button', { name: 'Show it as text' }).click();
  await p.locator('.backup-box').fill('{"app":"something else","v":1,"data":{}}');
  await p.getByRole('button', { name: 'Use the pasted text' }).click();
  await p.waitForTimeout(250);
  expect(/not a Pontis Labs progress file/.test(await p.locator('h2:text("Your data") ~ div .muted').first().textContent()), 'other text is refused by name');
  expect(await cards() === 3, 'the refused text left the progress alone');

  // ---- as a file: Export downloads it, Import reads it back after another erase
  const wait = p.waitForEvent('download');
  await p.getByRole('button', { name: 'Export progress' }).click();
  const dl = await wait;
  const file = '/tmp/pontis-backup-test.json';
  await dl.saveAs(file);
  expect(/^pontis-labs-progress-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), `the file is named by date (${dl.suggestedFilename()})`);
  await p.getByRole('button', { name: 'Erase all progress' }).click();
  await p.getByRole('button', { name: 'Erase everything' }).click();
  await p.waitForTimeout(300);
  await p.locator('input[type=file]').setInputFiles(file);
  await p.waitForTimeout(500);
  expect(await cards() === 3, 'importing the file restores the cards');

  console.log(fails.length ? 'FAILED:\n  ' + fails.join('\n  ') : 'backup and restore ok');
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  if (fails.length || errors.length) process.exit(1);
})();
