'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { IcRefresh } from './icons';
import { triggerRefresh } from '@/lib/refresh';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useToast } from './Toast';
import { t as tr } from '@/lib/i18n';

/**
 * The key on Updates (2026-12-02). It was "Check for new chapters" for everyone and rescanned the disk, while the series
 * page's key of that name asks the sources. Now:
 *  - an admin's is "Check for new chapters" and does ask the sources: POST /api/updates/check starts the updater's sweep
 *    over followed series (the favourites sweep Admin runs: one source at a time, the sweep's own politeness), whose
 *    progress and Cancel are on its card in Library -> Server downloads. The answer is at once; the sweep goes on.
 *  - a member may not make the server ask sources, so theirs says what it does: "Rescan library" picks up chapters already
 *    downloaded (POST /api/refresh), as the old key did.
 */
export function CheckForNew() {
  const qc = useQueryClient();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const [busy, setBusy] = useState(false);

  const after = () => {
    qc.invalidateQueries({ queryKey: ['home'] });
    qc.invalidateQueries({ queryKey: ['library'] });
    qc.invalidateQueries({ queryKey: ['updates'] });
  };

  const checkSources = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api('/api/updates/check', { method: 'POST' });
      toast(tr('Checking the sources for followed series. Library → Server downloads shows how it goes.'), 'info', { key: 'check-followed' });
    } catch (e) {
      toast(e instanceof ApiError && e.status === 409 ? tr('A check is already running. Library → Server downloads shows how it goes.')
        : tr('Could not start a check'), 'error', { key: 'check-followed' });
    } finally { setBusy(false); }
  };

  const rescan = async () => {
    if (busy) return;
    setBusy(true);
    // One card: "Library rescanned" takes the place of the busy one (the same key).
    toast(tr('Rescanning the library…'), 'info', { busy: true, key: 'refresh' });
    await triggerRefresh();
    setTimeout(() => {
      after();
      toast(tr('Library rescanned'), 'success', { key: 'refresh' });
      setBusy(false);
    }, 1800);
  };

  return isAdmin ? (
    <button type="button" onClick={() => void checkSources()} disabled={busy} data-check-for-new="sources" className="btn-key"
      title={tr('Ask the sources for new chapters of every followed series')}>
      <IcRefresh width={14} height={14} className={busy ? 'animate-spin' : undefined} />
      {tr('Check for new chapters')}
    </button>
  ) : (
    <button type="button" onClick={() => void rescan()} disabled={busy} data-check-for-new="rescan" className="btn-key"
      title={tr('Pick up chapters already downloaded to the server')}>
      <IcRefresh width={14} height={14} className={busy ? 'animate-spin' : undefined} />
      {tr('Rescan library')}
    </button>
  );
}
