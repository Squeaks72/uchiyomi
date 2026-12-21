// "Mark previous as read" shows at once, without a reload (Tim, 2026-12-21; lib/liveUpdates.ts).
//
// Against any running instance -- an up.sh stack or a copy of a real server -- signed in as USER, on a series with at
// least CH chapters, none of the ones before CH read:
//   cd web && npm i --no-save playwright-core   (or PW=<path to playwright-core>)
//   BASE=http://127.0.0.1:18140 USER=admin PASS=... SERIES=<series id> CH=10 [CHROME=<chrome>] node test/e2e/markPreviousWalk.mjs
//
// Every progress write is held back for HOLD ms (default 3000) by the browser itself, so what the page shows before the
// server has answered anything is what the tap did on its own. The checks:
//   1. within a second of the tap, every chapter before CH reads as read -- darkened, or folded under "Show N read
//      chapters" -- and the header's "N unread" has dropped by as many;
//   2. the writes go out a few at a time (more than one in flight), not one after another;
//   3. once they land, the same state is what the server holds (a reload shows it too);
//   4. the Library's card for the series shows the new unread count without a reload (a client-side move to /library).
// Leaves the chapters it marked read: run it on a throwaway instance or a copy, not the server people read on.
import { setTimeout as sleep } from 'node:timers/promises';

const BASE = process.env.BASE || 'http://127.0.0.1:18140';
const USER = process.env.USER_NAME || process.env.USER || 'admin';
const PASS = process.env.PASS || '';
const SERIES = process.env.SERIES;
const CH = Number(process.env.CH || 10);
const HOLD = Number(process.env.HOLD || 3000);
if (!SERIES || !PASS) { console.error('SERIES and PASS are needed (see the header)'); process.exit(2); }

let pw;
try { pw = await import(process.env.PW || 'playwright-core'); } catch {
  try { pw = await import('playwright'); } catch { console.error('needs playwright-core (npm i --no-save playwright-core) or PW=<path>'); process.exit(2); }
}
const chromium = pw.chromium ?? pw.default?.chromium;

let failed = 0;
const check = (what, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? ` -- ${extra}` : ''}`); if (!ok) failed++; };

const browser = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  args: ['--no-sandbox', `--unsafely-treat-insecure-origin-as-secure=${BASE}`],
});
const ctx = await browser.newContext({ viewport: { width: Number(process.env.WIDTH || 1280), height: 900 } });
const page = await ctx.newPage();
await page.goto(`${BASE}/`);
const login = await page.request.post(`${BASE}/auth/login`, { data: { username: USER, password: PASS } });
if (login.status() !== 200) { console.error('login', login.status()); process.exit(2); }

// The progress writes, held back; and how many are in flight at once.
let inFlight = 0, peak = 0, sent = 0;
await page.route(/\/api\/books\/[^/]+\/progress$/, async (route) => {
  if (route.request().method() !== 'PUT') return route.continue();
  sent++; inFlight++; peak = Math.max(peak, inFlight);
  await sleep(HOLD);
  try { await route.continue(); } finally { inFlight--; }
});

const rowStates = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[id^="ch-"]')]
  .map((el) => [el.id.slice(3), el.querySelector('.opacity-45') ? 'read' : 'unread'])));
const unreadInHeader = () => page.evaluate(() => {
  const m = document.body.innerText.match(/(\d+)\s+unread/);
  return m ? Number(m[1]) : null;
});
const readFold = () => page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find((x) => /^Show \d+ read chapters?$/.test(x.textContent?.trim() ?? ''));
  return b ? Number(b.textContent.match(/\d+/)[0]) : 0;
});

await page.goto(`${BASE}/series/?id=${encodeURIComponent(SERIES)}&ch=${CH}`, { waitUntil: 'networkidle' });
await page.waitForSelector(`[id="ch-${CH}"]`, { timeout: 30_000 });
const before = await rowStates();
const unreadBefore = await unreadInHeader();
const foldBefore = await readFold();
const earlier = Object.keys(before).map(Number).filter((n) => n < CH);
const toMark = earlier.filter((n) => before[n] === 'unread');
console.log(`series ${SERIES}: ${toMark.length} unread chapters before ${CH}, header says ${unreadBefore} unread`);
check('there is something to mark', toMark.length > 0);

const row = page.locator(`[id="ch-${CH}"]`);
await row.scrollIntoViewIfNeeded();
await row.click({ button: 'right' });
await page.getByRole('menuitem', { name: 'Mark previous as read' }).click();
const tapped = Date.now();
await sleep(800);

// 1. On screen before any write has been answered.
const now = await rowStates();
const stillUnread = toMark.filter((n) => now[n] === 'unread');
check('every earlier chapter reads as read within a second, before the server answered', stillUnread.length === 0 && Date.now() - tapped < HOLD,
  stillUnread.length ? `still unread: ${stillUnread.slice(0, 10).join(', ')}` : '');
const unreadNow = await unreadInHeader();
if (unreadBefore != null) check('the header\'s unread count dropped at once', unreadNow === unreadBefore - toMark.length, `${unreadBefore} -> ${unreadNow}`);
const foldNow = await readFold();
if (foldBefore || foldNow) check('the read fold counts them at once', foldNow >= foldBefore + toMark.length, `${foldBefore} -> ${foldNow}`);

// 2. A few at a time.
check('the writes go out several at a time', peak > 1, `peak in flight ${peak}, sent ${sent}`);

// 3. Landed: the server holds the same.
await page.waitForFunction(() => !document.body.innerText.includes('Marking'), null, { timeout: HOLD * (toMark.length + 2) });
await sleep(1500);
await page.unroute(/\/api\/books\/[^/]+\/progress$/);
await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('[id^="ch-"]', { timeout: 30_000 });
const after = await rowStates();
const back = toMark.filter((n) => after[n] === 'unread');
check('after a reload the server holds the same', back.length === 0, back.length ? `unread again: ${back.slice(0, 10).join(', ')}` : '');

// 4. The Library card, reached without a reload.
const unreadSeries = await unreadInHeader();
await page.evaluate(() => { const a = document.createElement('a'); a.href = '/library/'; document.body.appendChild(a); a.click(); });
await page.waitForURL(/\/library\/?/, { timeout: 15_000 });
await sleep(2500);
const badge = await page.evaluate((id) => {
  const card = document.querySelector(`a[href*="${id}"]`)?.closest('article, li, div');
  return card ? card.textContent : null;
}, SERIES);
if (badge != null && unreadSeries != null) check('the Library card agrees with the series page', badge.includes(String(unreadSeries)) || unreadSeries === 0, `card: ${badge.slice(0, 80)}`);

await browser.close();
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
