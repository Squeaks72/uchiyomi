// PRIVATE_LIBRARIES (lib/contentScope.ts): upstream's operator switch for private copies. The fork forces them on.
// Pure; no database.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';
process.env.CONFIG_DIR ||= '/tmp/uchiyomi-test-config';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { privateBackendSupported } = require('../src/lib/contentScope') as typeof import('../src/lib/contentScope');

const withEnv = (priv: string | undefined, backend: string | undefined, fn: () => void) => {
  const saved = [process.env.PRIVATE_LIBRARIES, process.env.LIBRARY_BACKEND];
  if (priv === undefined) delete process.env.PRIVATE_LIBRARIES; else process.env.PRIVATE_LIBRARIES = priv;
  if (backend === undefined) delete process.env.LIBRARY_BACKEND; else process.env.LIBRARY_BACKEND = backend;
  try { fn(); } finally {
    if (saved[0] === undefined) delete process.env.PRIVATE_LIBRARIES; else process.env.PRIVATE_LIBRARIES = saved[0];
    if (saved[1] === undefined) delete process.env.LIBRARY_BACKEND; else process.env.LIBRARY_BACKEND = saved[1];
  }
};

// Tim, 2026-12-21 (v0.114 sync): private libraries stay always on here. Upstream's PRIVATE_LIBRARIES switch and its
// Komga-backend refusal are not read: privateBackendSupported() is true whatever the environment says.
test('private libraries are always on, whatever PRIVATE_LIBRARIES or LIBRARY_BACKEND say', () => {
  for (const priv of [undefined, 'off', '0', 'false', 'no', 'on', 'typo'])
    for (const backend of [undefined, 'owned', 'komga']) withEnv(priv, backend, () => assert.equal(privateBackendSupported(), true));
});
