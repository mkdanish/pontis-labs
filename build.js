// Build the app.
//   node build.js               -> dist/ (index.html, app.js, app.css) to serve from any static web server
//   node build.js --standalone  -> dist-standalone/PontisLabs.html, one file that runs offline in any browser
import { build } from 'esbuild';
import { mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'fs';
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
// the address plan printed over the lab cables comes from the lab solutions: rebuild it when a lab has changed
const plan = 'src/labs/segplan.js';
const newest = Math.max(...readdirSync('src/labs').filter((f) => f !== 'segplan.js').map((f) => statSync('src/labs/' + f).mtimeMs));
if (!existsSync(plan) || statSync(plan).mtimeMs < newest) execFileSync(process.execPath, ['tools/segplan.mjs'], { stdio: 'inherit' });
// A browser from before mid-2024 (an iPhone on iOS 17.4 or older) does not know light-dark(), which sets every colour
// variable in app.css. For those the same colours are added the long way: the light set, then the dark set where the
// system, or a data-theme attribute, asks for dark.
function oldBrowserColours(css) {
  const pairs = [...css.matchAll(/(--[\w-]+):light-dark\(((?:[^(),]|\([^()]*\))+),((?:[^(),]|\([^()]*\))+)\)/g)];
  if (pairs.length !== css.split('light-dark(').length - 1) throw new Error('app.css uses light-dark() outside a colour variable');
  const set = (i) => pairs.map((m) => `${m[1]}:${m[i]}`).join(';');
  return `${css}@supports not (color:light-dark(#000,#fff)){:root{${set(2)}}@media (prefers-color-scheme:dark){:root:not([data-theme=light]){${set(3)}}}:root[data-theme=dark]{${set(3)}}}\n`;
}
mkdirSync('dist', { recursive: true });
await build({ entryPoints: ['src/ui/app.js'], bundle: true, format: 'iife', minify: true, target: 'es2020', outfile: 'dist/app.js', legalComments: 'none', logLevel: 'error' });
await build({ entryPoints: ['src/ui/app.css'], bundle: true, minify: true, outfile: 'dist/app.css', legalComments: 'none', logLevel: 'error' });
writeFileSync('dist/app.css', oldBrowserColours(readFileSync('dist/app.css', 'utf8')));
copyFileSync('web/index.html', 'dist/index.html');
console.log('built dist/');
if (process.argv.includes('--standalone')) {
  const FONTS = [
    ['IBM Plex Sans', 400, 'ibm-plex-sans'], ['IBM Plex Sans', 500, 'ibm-plex-sans'], ['IBM Plex Sans', 600, 'ibm-plex-sans'],
    ['IBM Plex Sans Condensed', 600, 'ibm-plex-sans-condensed'],
    ['IBM Plex Mono', 400, 'ibm-plex-mono'], ['IBM Plex Mono', 500, 'ibm-plex-mono'], ['IBM Plex Mono', 600, 'ibm-plex-mono'],
  ];
  const faces = FONTS.map(([fam, w, pkg]) => {
    const b64 = readFileSync(`node_modules/@fontsource/${pkg}/files/${pkg}-latin-${w}-normal.woff2`).toString('base64');
    return `@font-face{font-family:'${fam}';font-style:normal;font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${b64}) format('woff2')}`;
  }).join('\n');
  // The licence travels with the fonts: this file is handed out on its own, so it carries IBM's notice and the full
  // SIL Open Font Licence as a header comment, which is one of the ways that licence says a bundled copy may carry it.
  const notice = ['IBM Plex Sans', 'ibm-plex-sans', 'IBM Plex Sans Condensed', 'ibm-plex-sans-condensed', 'IBM Plex Mono', 'ibm-plex-mono'];
  const lic = readFileSync('node_modules/@fontsource/ibm-plex-sans/LICENSE', 'utf8');
  const ofl = lic.slice(lic.indexOf('-'.repeat(59))).trim();
  const fontNotice = [
    'The fonts embedded in this file are the work of IBM, used unchanged under the SIL Open Font Licence 1.1:',
    ...notice.filter((_, i) => i % 2 === 0).map((fam, i) => `  ${fam}: Copyright ${i === 2 ? 2017 : 2019} IBM Corp. All rights reserved.`),
    'Font source: https://github.com/IBM/plex', '', ofl, '',
    'Everything else in this file is Pontis Labs: the program under the MIT licence, the study content under',
    'CC BY-SA 4.0. Source and the full notices: https://github.com/mkdanish/pontis-labs',
  ].join('\n');
  if (fontNotice.includes('--' + '>')) throw new Error('the licence notice would close its own HTML comment');
  const css = readFileSync('dist/app.css', 'utf8');
  const js = readFileSync('dist/app.js', 'utf8').replace(/<\/script/gi, '<\\/script');
  if (/<!--/.test(js)) throw new Error('the bundle contains "<!--", which would break an inline script');
  let html = readFileSync('web/index.html', 'utf8');
  html = html
    .replace(/<link rel="preconnect"[^>]*>\n/g, '')
    .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>\n/, '')
    .replace('<link rel="stylesheet" href="app.css">', () => `<style>\n${faces}\n${css}</style>`)
    .replace('<script src="app.js"></script>', () => `<script>\n${js}\n</script>`);
  // the offline file runs from disk with no server: a strict policy that allows only its own script (by hash),
  // its inline styles and embedded fonts, and no network at all
  const script = `\n${js}\n`;
  const hash = createHash('sha256').update(script).digest('base64');
  const csp = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'`;
  html = html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${csp}">`);
  html = html.replace('<!DOCTYPE html>', `<!DOCTYPE html>\n<!--\n${fontNotice}\n-->`);
  mkdirSync('dist-standalone', { recursive: true });
  writeFileSync('dist-standalone/PontisLabs.html', html);
  console.log(`built dist-standalone/PontisLabs.html (${Math.round(html.length / 1024)} KB)`);
}
