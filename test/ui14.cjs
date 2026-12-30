// Only the visible flashcard can receive a keyboard grade in the offline build.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true });
    const graded = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('rackside:srs') || '{"cards":{}}').cards).length);
    await page.goto(pathToFileURL('dist-standalone/PontisLabs.html').href + '#deck-ad');
    await page.getByRole('button', { name: 'Show answer' }).click();
    const sheet = page.getByRole('tab', { name: 'Cheat sheet' });
    await sheet.click();
    await page.keyboard.press('3');
    assert.equal(await graded(), 0, 'leaving a card ungraded must preserve progress');
    assert.equal(await sheet.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('.card-box').count(), 0, 'the cheat sheet stays open');

    await page.getByRole('tab', { name: 'Flashcards' }).click();
    await page.getByRole('button', { name: 'Show answer' }).click();
    await page.keyboard.press('3');
    await page.reload();
    assert.equal(await graded(), 1, 'a visible card gets one saved grade');
  } finally {
    await browser.close();
  }
})();
