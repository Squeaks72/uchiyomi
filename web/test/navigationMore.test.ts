// The phone's More sheet and the keyboard chords: who is offered what.
import test from 'node:test';
import assert from 'node:assert/strict';
import { moreEntries, moreMatch } from '../lib/moreMenu';

test('More lists the pages the tabs cannot reach; Admin and Server downloads follow the account', () => {
  // 2026-12-02: Lists is a tab, so More has Following first and Offline (this device's copies) beside Server downloads.
  const keys = (o: { admin: boolean; mayDownload: boolean; desktop?: boolean }) => moreEntries(o).map((e) => e.key);
  assert.deepEqual(keys({ admin: false, mayDownload: false }), ['favorites', 'updates', 'moments', 'history', 'wrapped', 'offline', 'profile']);
  assert.ok(keys({ admin: true, mayDownload: true }).includes('admin'));
  assert.ok(keys({ admin: false, mayDownload: true }).includes('downloads'));
  assert.ok(!keys({ admin: false, mayDownload: true, desktop: true }).includes('offline'), 'Offline in Uchiyomi Desktop');
  const byKey = (k: string) => moreEntries({ admin: false, mayDownload: true }).find((e) => e.key === k);
  assert.equal(byKey('favorites')?.href, '/collection/?id=favorites');
  assert.equal(byKey('favorites')?.label, 'Following');
  assert.equal(byKey('offline')?.label, 'Offline');
  assert.equal(byKey('downloads')?.label, 'Server downloads');
  assert.ok(moreMatch('/downloads/') && moreMatch('/profile/') && !moreMatch('/library/') && !moreMatch('/collections/'));
});
