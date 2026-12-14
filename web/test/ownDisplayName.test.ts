// Your own display name in Profile -> Account (fork d2525f1e, 2026-10-08; lost in the 10-19 squash onto v0.86.0's settings
// layout, restored 2026-12-14 -- FORK-LOSS-AUDIT row 6). The server always took it (PUT /api/settings { displayName });
// nothing in the web sent it, so only an admin or a profile's manager could name an account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanDisplayName, DISPLAY_NAME_MAX } from '../components/ProfileAccount';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

test('a name is stored as the server keeps it: trimmed, at most 40 characters', () => {
  assert.equal(DISPLAY_NAME_MAX, 40);
  assert.equal(cleanDisplayName('  Tim  '), 'Tim');
  assert.equal(cleanDisplayName('   '), '', 'blank is no name (the server ignores it)');
  assert.equal(cleanDisplayName('x'.repeat(50)), 'x'.repeat(40));
  // The server's own rule, so the screen and the users row agree.
  const bff = read('../bff/src/routes/personal.ts');
  assert.match(bff, /if \(typeof data\.displayName === 'string'\) \{\s*const name = data\.displayName\.trim\(\)\.slice\(0, 40\);/);
});

test('Signed in as has a Your name field that saves to the account and updates the greeting', () => {
  const src = read('components/ProfileAccount.tsx');
  const identity = src.slice(src.indexOf('function IdentitySection'), src.indexOf('Two-factor authentication ====='));
  assert.match(identity, /<Row stacked label=\{tr\('Your name'\)\} status=\{nameSave\.status\}>/, 'no Your name row');
  assert.match(identity, /api\('\/api\/settings', \{ method: 'PUT', json: \{ displayName: nameNext \} \}\)/, 'the name is not sent');
  assert.match(identity, /if \(ok\) \{ setDisplayName\(nameNext\); setName\(nameNext\); \}/, 'Home keeps greeting the old name until a reload');
  assert.match(identity, /maxLength=\{DISPLAY_NAME_MAX\}/);
  assert.match(identity, /disabled=\{!nameChanged \|\| nameSave\.status\.kind === 'saving'\}/, 'Save is open with nothing changed');
});
