/**
 * Headless-Chrome check of the Moves vs. compute page: runs one comparison
 * end to end in a real browser (fresh workers, timers, UI) and saves the
 * stored report plus the ranking text.
 *
 *   npm run dev:lab   # in another terminal
 *   node apps/lab/scripts/compare-browser-check.mjs <system> <level> <length> <seeds> [timeoutMinutes] [out.json]
 *
 * Uses a throwaway Chrome profile and a 1440x900 desktop viewport (the page
 * runs Level 3+ only on desktop).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [system = 'standard', level = '2', length = '8', seeds = '3', timeoutMinutes = '30', out] = process.argv.slice(2);
const chromePath = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = mkdtempSync(join(tmpdir(), 'menger-compare-chrome-'));
const port = 9300 + Math.floor(Math.random() * 300);
const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
if (!target) throw new Error('Chrome did not start');
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const exceptions = [];
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
});
const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://localhost:5175/lab/compare?system=${system}&level=${level}&length=${length}` });
await sleep(4000);
await evaluate(`(() => { const input = [...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith('Seeds'))?.querySelector('input');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, '${seeds}'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await sleep(300);
const clicked = await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Compare/.test(x.textContent)); b?.click(); return b?.textContent; })()`);
console.log(`clicked: ${clicked}`);
const started = Date.now(); let status = ''; let frozen = 0;
while (Date.now() - started < Number(timeoutMinutes) * 60000) {
  await sleep(5000);
  // The page must stay responsive: a slow evaluate means the main thread is blocked.
  const t0 = Date.now(); status = await evaluate(`document.querySelector('[role=status]')?.textContent ?? ''`); const lag = Date.now() - t0;
  if (lag > 1000) frozen++;
  const progress = await evaluate(`document.querySelector('[data-testid=compare-progress]')?.textContent ?? ''`);
  const alert = await evaluate(`document.querySelector('[role=alert]')?.textContent ?? ''`);
  console.log(`${Math.round((Date.now() - started) / 1000)} s · ${progress} · main-thread reply ${lag} ms${alert ? ` · ALERT ${alert}` : ''}`);
  if (alert || (!/running/.test(status) && /solvers/.test(status))) break;
}
const ranking = await evaluate(`document.querySelector('section[aria-label="Overall ranking"]')?.innerText ?? ''`);
// The moves × time chart: per-seed dots (r = 4) and per-solver medians (r = 7).
const chart = await evaluate(`(() => { const svg = document.querySelector('svg[role=img]'); return svg ? { seedDots: svg.querySelectorAll('circle[r="4"]').length, medians: svg.querySelectorAll('circle[r="7"]').length } : null; })()`);
const report = await evaluate(`localStorage.getItem('menger.lab.performance.v1:${system}:${level}')`);
console.log(ranking);
if (out) writeFileSync(out, JSON.stringify({ system, level: Number(level), length: Number(length), seeds: Number(seeds), seconds: Math.round((Date.now() - started) / 1000), status, frozenSamples: frozen, exceptions, chart, ranking, report: report ? JSON.parse(report) : null }, null, 1) + '\n');
console.log(`status: ${status}\nchart: ${JSON.stringify(chart)}\nexceptions: ${exceptions.length} · main thread blocked >1 s in ${frozen} sample(s)`);
ws.close(); chrome.kill(); await sleep(500); rmSync(profile, { recursive: true, force: true });
