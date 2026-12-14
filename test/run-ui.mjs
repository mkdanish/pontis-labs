// Runs every browser test: serves dist/ on port 8765, then runs the tests in turn and stops at the first failure.
//   node build.js --standalone && node test/run-ui.mjs        (npm run test:ui does both)
// Needs Playwright with Chromium: npm i -D playwright && npx playwright install chromium
import { createServer } from 'http';
import { spawn } from 'child_process';
import { readFile, readdir } from 'fs/promises';
import { existsSync } from 'fs';
import { extname, join, normalize } from 'path';
const PORT = 8765;
const ROOT = 'dist';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
for (const f of ['dist/index.html', 'dist-standalone/PontisLabs.html']) {
  if (!existsSync(f)) { console.error(`${f} is missing: run "node build.js --standalone" first.`); process.exit(1); }
}
// a static server for dist/, with no path escaping it
const server = createServer(async (req, res) => {
  const rel = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
  const file = join(ROOT, rel === '/' || rel === '\\' ? 'index.html' : rel);
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) { res.writeHead(404).end('not found'); }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use: stop whatever is on it and try again.` : e); process.exit(1); });
// 'localhost' so that the server and the browser agree on IPv4 or IPv6, whichever this machine prefers
await new Promise((done) => server.listen(PORT, 'localhost', done));
const only = process.argv.slice(2);
const tests = (await readdir('test')).filter((f) => /^ui\d*\.cjs$/.test(f)).sort((a, b) => (a.length - b.length) || a.localeCompare(b));
// an argument runs one test: node test/run-ui.mjs ui11
const run = [...tests, 'standalone.cjs'].filter((f) => !only.length || only.some((o) => f === o || f === o.replace(/^test\//, '').replace(/\.cjs$/, '') + '.cjs'));
let failed = 0;
for (const f of run) {
  process.stdout.write(`\n=== ${f}\n`);
  // spawn, not spawnSync: this process has to keep serving the page while the test runs
  const code = await new Promise((done) => spawn(process.execPath, [join('test', f)], { stdio: 'inherit' }).on('close', done));
  if (code !== 0) { console.error(`\n${f} FAILED (exit ${code})`); failed++; break; }
}
server.close();
console.log(failed ? '\nbrowser tests failed' : `\nall ${run.length} browser tests pass`);
process.exit(failed ? 1 : 0);
