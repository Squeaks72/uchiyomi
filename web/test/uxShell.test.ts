// The app-wide shell of the 2026-12-02 UX pass: no motion, updates that wait to be asked for, a 12 px text floor and
// readable faint greys, and an installed app that turns and continues reading. Every guard names the edit it catches.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import vm from 'vm';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
/** Source with its comments removed: several comments here quote the code they forbid. */
const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

test('framer-motion is stopped at the root, for every component under it', () => {
  const p = code(read('app/providers.tsx'));
  // Drop any one of these and some motion comes back: reducedMotion alone still fades opacity; a MotionConfig
  // transition is only a default a component can override; skipAnimations is what makes every value jump.
  assert.match(p, /MotionGlobalConfig\.skipAnimations = true;/, 'the global skip is gone');
  assert.match(p, /<MotionConfig reducedMotion="always" skipAnimations transition=\{NO_MOTION\}>/, 'the root MotionConfig is gone');
  assert.match(p, /const NO_MOTION = \{ duration: 0 \} as const;/);
  // The whole tree, the notices included, sits inside it.
  assert.ok(p.indexOf('<MotionConfig') < p.indexOf('<QueryClientProvider') && p.indexOf('</QueryClientProvider>') < p.indexOf('</MotionConfig>'));
});

test('CSS transitions and keyframe animations are off under the (always-on) reduce-effects class', () => {
  const css = read('app/globals.css');
  assert.match(css, /html\.reduce-effects \*,\s*html\.reduce-effects \*::before,\s*html\.reduce-effects \*::after \{ transition: none !important; animation: none !important; \}/,
    'a hover, a sheet or a spinner moves again');
  assert.match(read('app/layout.tsx'), /className=\{`reduce-effects /, 'the class is not on <html> from the first byte');
});

test('Wrapped shows its numbers at once', () => {
  const w = code(read('app/wrapped/page.tsx'));
  assert.doesNotMatch(w, /requestAnimationFrame/, 'the count-up is back');
  assert.match(w, /function CountUp\(\{ to \}: \{ to: number \}\) \{\s*return <>\{to\}<\/>;/);
});

test('a new service worker waits: no skipWaiting at install, only when the page asks', async () => {
  const src = read('public/sw.js');
  const handlers: Record<string, Function> = {};
  let skipped = 0;
  const self: any = {
    addEventListener: (t: string, h: Function) => { handlers[t] = h; },
    skipWaiting: () => { skipped++; return Promise.resolve(); },
    clients: { claim: async () => {} },
    registration: {},
  };
  const cache = { put: async () => {}, match: async () => undefined, delete: async () => true, keys: async () => [] };
  const ctx: any = {
    self, console, URL, Response, Request, Math, JSON, Promise, Date, TypeError, setTimeout, clearTimeout,
    caches: { open: async () => cache, delete: async () => true, keys: async () => [] },
    location: { origin: 'https://yomi.test' },
    fetch: async () => new Response('x', { status: 200 }),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const waits: Promise<unknown>[] = [];
  handlers.install({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(skipped, 0, 'install skips waiting again: every open tab is replaced under its reader');
  handlers.message({ data: { type: 'yomi-skip-waiting' }, waitUntil: () => {} });
  assert.equal(skipped, 1, 'the page\'s Reload no longer reaches the worker');
});

test('the page reloads only after it asked for the update, and the card stays out of the reader', () => {
  const u = code(read('components/UpdateReady.tsx'));
  assert.match(u, /if \(asked\.current\) \{ window\.location\.reload\(\); return; \}/, 'a controllerchange reloads unasked again');
  assert.match(u, /export const SKIP_WAITING = 'yomi-skip-waiting';/);
  assert.match(u, /if \(!waiting \|\| hidden \|\| inReader\(path\) \|\| layers\.dialog > 0\) return null;/, 'the card shows in the reader or over a dialog');
  assert.match(u, /if \(!w \|\| !sw\.controller\) return;/, 'a first install is offered as an update');
  assert.match(u, /const cold = !touched && performance\.now\(\) - loadedAt < COLD_MS && !inReader\(pathRef\.current\);/,
    'a cold start applies the update after something was touched, or in the reader');
  assert.match(u, /if \(usesNativeCache\(\) \|\| !\('serviceWorker' in navigator\)\) return;/, 'the native shells register a worker');
  const p = code(read('app/providers.tsx'));
  assert.doesNotMatch(p, /location\.reload|controllerchange|serviceWorker\.register/, 'providers.tsx registers or reloads on its own again');
  assert.match(p, /<UpdateReady \/>/);
});

test('text-2xs and text-3xs are 12 px: the app\'s text floor', () => {
  const css = read('app/globals.css');
  assert.match(css, /--text-2xs: 0\.75rem;/);
  assert.match(css, /--text-3xs: 0\.75rem;/);
});

test('the faint greys step apart: fog-400 > fog-500 > fog-600, clearly', () => {
  const css = read('app/globals.css');
  const grey = (n: string) => parseInt(css.match(new RegExp(`--color-fog-${n}:\\s*#([0-9a-fA-F]{2})`))![1], 16);
  assert.ok(grey('400') - grey('500') >= 10, 'fog-400 and fog-500 are one grey again');
  assert.ok(grey('500') - grey('600') >= 10, 'fog-500 and fog-600 are one grey again');
});

test('the installed app turns with the device, and Continue reading opens the reader', () => {
  const m = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(m.orientation, undefined, 'the portrait lock is back: two-page spreads need landscape');
  const cont = m.shortcuts.find((s: { name: string }) => s.name === 'Continue reading');
  assert.equal(cont.url, '/continue/');
  const page = code(read('app/continue/page.tsx'));
  assert.match(page, /queryKey: \['home'\]/, 'not the Home rail\'s own query');
  assert.match(page, /`\/reader\/\?book=\$\{encodeURIComponent\(next\.id\)\}`/);
  assert.match(page, /if \(isError\) router\.replace\('\/'\);/, 'a failed ask leaves the shortcut on a blank page');
});
