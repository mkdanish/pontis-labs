// A browser without light-dark() (an iPhone on iOS 17.4 or older) takes its colours from the block that build.js adds
// to app.css. This test serves app.css with light-dark() renamed to a function no browser knows, so that the block
// applies, and checks that every colour variable resolves to the same colour as before: with the system set to light
// and to dark, and under either data-theme attribute.
//   needs the built app served on http://localhost:8765 (cd dist && python3 -m http.server 8765)
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const fails = [];
  // the colour each variable resolves to; names: which variables to read (default: the ones set with light-dark())
  const read = async (old, scheme, theme, names) => {
    const ctx = await browser.newContext({ colorScheme: scheme });
    const page = await ctx.newPage();
    if (old) await page.route('**/app.css', async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, body: (await r.text()).split('light-dark(').join('no-such-function(') }); });
    await page.goto('http://localhost:8765/#exam');
    const out = await page.evaluate(([theme, names]) => {
      if (theme) document.documentElement.setAttribute('data-theme', theme);
      const root = getComputedStyle(document.documentElement);
      names = names || [...root].filter((n) => n.startsWith('--') && root.getPropertyValue(n).includes('light-dark('));
      const probe = document.body.appendChild(document.createElement('i'));
      return Object.fromEntries(names.map((n) => { probe.style.color = `var(${n})`; return [n, getComputedStyle(probe).color]; }));
    }, [theme, names]);
    if (old && scheme === 'dark' && !theme) await page.screenshot({ path: 'shots/80-old-browser-dark.png' });
    await ctx.close();
    return out;
  };
  let checked = 0;
  for (const scheme of ['light', 'dark']) {
    for (const theme of ['', 'light', 'dark']) {
      const now = await read(false, scheme, theme);
      const names = Object.keys(now);
      const before = await read(true, scheme, theme, names);
      if (names.length < 20 || new Set(Object.values(now)).size < 15) fails.push(`${scheme}/${theme || 'no attribute'}: expected the colour variables, got ${names.length}`);
      for (const n of names) { checked++; if (now[n] !== before[n]) fails.push(`${scheme}/${theme || 'no attribute'}: ${n} is ${before[n]} without light-dark(), ${now[n]} with it`); }
    }
  }
  console.log(fails.length ? 'FAILED:\n  ' + fails.join('\n  ') : `colours without light-dark() ok (${checked} checked)`);
  await browser.close();
  if (fails.length) process.exit(1);
})();
