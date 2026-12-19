/**
 * Headless-Chrome smoke check of the Lab comparison page at Level 5: loads
 * /lab/compare (inner-square, Level 5), runs one seed and waits for the run.
 * Needs the lab dev server (npm run dev:lab) and Google Chrome.
 * Run: node research/inner-square-expanded/level5/browser-check.mjs [length] [timeoutMinutes]
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const length = Number(process.argv[2] ?? 2); const timeoutMinutes = Number(process.argv[3] ?? 40);
const profile = mkdtempSync(join(tmpdir(), 'menger-l5-chrome-'));
const port = 9333;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
if (!target) throw new Error('Chrome did not start');
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const log = [];
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.consoleAPICalled') { const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '); if (/level5|solver:|error/i.test(text)) { log.push(text); console.log(`[console] ${text.slice(0, 200)}`); } }
  if (msg.method === 'Runtime.exceptionThrown') { const text = msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text; log.push(`EXCEPTION ${text}`); console.log(`[exception] ${String(text).slice(0, 300)}`); }
});
const send = (method, params = {}, sessionId) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
await send('Runtime.enable');
// The Lab runs Level 3+ only on desktop: a fine pointer and a viewport of at least 1024px.
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
// Worker console output arrives through auto-attached targets.
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
ws.addEventListener('message', (event) => { const msg = JSON.parse(event.data); if (msg.method === 'Target.attachedToTarget') send('Runtime.enable', {}, msg.params.sessionId); });
await send('Page.navigate', { url: `http://localhost:5175/lab/compare?system=inner-square&level=5&length=${length}` });
await sleep(4000);
const header = await evaluate(`document.querySelector('[role=status]')?.textContent`);
console.log(`status before run: ${header}`);
console.log(`desktop media query: ${await evaluate(`matchMedia('(pointer: fine) and (min-width: 1024px)').matches`)}`);
// One seed: set the controlled input through React's value setter.
await evaluate(`(() => { const input = [...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith('Seeds'))?.querySelector('input');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, '1'); input.dispatchEvent(new Event('input', { bubbles: true })); return input.value; })()`);
await sleep(300);
const clicked = await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Compare/.test(x.textContent)); b?.click(); return b?.textContent; })()`);
console.log(`clicked: ${clicked}`);
const started = Date.now(); let status = '';
while (Date.now() - started < timeoutMinutes * 60000) {
  await sleep(15000);
  status = await evaluate(`document.querySelector('[role=status]')?.textContent ?? ''`);
  const progress = await evaluate(`document.querySelector('[data-testid=compare-progress]')?.textContent ?? ''`);
  if (progress) log.push(progress);
  const alert = await evaluate(`document.querySelector('[role=alert]')?.textContent ?? ''`);
  const memory = await evaluate(`performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : -1`);
  console.log(`${Math.round((Date.now() - started) / 1000)} s · ${(status.match(/\d+\/\d+ solvers[^.]*/) ?? [''])[0]} · ${progress} · main heap ${memory} MB ${alert ? `· ALERT ${alert}` : ''}`);
  // The comparison page reports "N/N solvers", with " · running" until the run ends.
  if (alert || (/\d+\/\d+ solvers/.test(status) && !/running/.test(status))) break;
}
const chart = await evaluate(`document.body.innerText`);
writeFileSync('research/inner-square-expanded/out/L5/browser-check.json', JSON.stringify({ length, status, seconds: Math.round((Date.now() - started) / 1000), log, page: chart.slice(0, 4000) }, null, 1) + '\n');
console.log(chart.slice(0, 2500));
ws.close(); chrome.kill(); await sleep(500); rmSync(profile, { recursive: true, force: true });
