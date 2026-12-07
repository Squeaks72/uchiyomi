'use client';
// Profile → Connections → BookOrbit (2026-12-02): link YOUR BookOrbit account so your reading place and finished chapters stay
// the same in both apps. The server's BookOrbit (its address, database and folder) is set up once by an admin in Admin →
// Settings → BookOrbit sync; here each person only gives their own BookOrbit login (bff routes/bookorbitMe.ts). The password is
// written here and never shown again.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { relativeTime } from '@/lib/format';
import { t as tr } from '@/lib/i18n';
import { useToast } from '@/components/Toast';
import { msgOf } from '@/components/ConfirmDialog';
import { Section } from '@/components/settings';

interface View {
  available: boolean; url: string; isServerLink: boolean; linked: boolean; enabled: boolean; username: string; hasPassword: boolean;
  lastRun: string | null; lastError: string | null;
  lastResult: { pushed: number; pulled: number } | null;
}
const KEY = ['me-bookorbit'];
const field = 'w-full rounded border border-ink-700 bg-transparent px-2 py-1.5 text-sm text-fog-100';

/** Why a request failed, in the server's words when it gave some. */
function said(e: any, fallback: string): string {
  try { const b = JSON.parse(e?.body || '{}'); if (b.message) return b.message; } catch { /* not JSON */ }
  return msgOf(e, fallback);
}

export function ProfileBookOrbit() {
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api<View>('/api/me/bookorbit'), refetchInterval: 30_000 });
  const [form, setForm] = useState<{ username?: string; password?: string }>({});
  const [busy, setBusy] = useState<string | null>(null);
  if (!data) return null;
  const isAdmin = user?.role === 'admin';

  const act = async (what: string, fn: () => Promise<void>, fail: string) => {
    setBusy(what);
    try { await fn(); } catch (e: any) { toast(said(e, fail), 'error'); }
    setBusy(null);
  };
  const put = (body: Record<string, unknown>, ok?: string) => act('save', async () => {
    await api('/api/me/bookorbit', { method: 'PUT', json: body });
    setForm({});
    await qc.invalidateQueries({ queryKey: KEY });
    if (ok) toast(ok, 'success');
  }, tr('Could not save'));
  const test = () => act('test', async () => {
    const r = await api<{ ok: boolean; message: string }>('/api/me/bookorbit/test', { method: 'POST', json: {} });
    toast(r.message, r.ok ? 'success' : 'error');
  }, tr('Could not test the connection'));
  const unlink = () => act('unlink', async () => {
    await api('/api/me/bookorbit', { method: 'DELETE' });
    setForm({});
    await qc.invalidateQueries({ queryKey: KEY });
    toast(tr('BookOrbit unlinked'), 'success');
  }, tr('Could not unlink'));

  const username = form.username ?? data.username;
  const dirty = form.username !== undefined || !!form.password;
  const canLink = !!username && (data.hasPassword || !!form.password);

  return (
    <Section id="bookorbit" title={tr('BookOrbit')}
      description={tr('Keep your reading place and finished chapters the same in Uchiyomi and BookOrbit, both ways. Only series BookOrbit also holds are synced; the newest change wins, and a finished chapter is never marked unread.')}>
      {!data.available ? (
        <p className="text-sm text-fog-400">
          {tr('BookOrbit sync is not set up on this server yet.')}{' '}
          {isAdmin
            ? <Link className="text-accent underline" href="/admin/?tab=server&section=bookorbit-sync">{tr('Set it up in Admin → Settings')}</Link>
            : tr('Ask whoever runs this server to set it up.')}
        </p>
      ) : data.isServerLink ? (
        <div className="space-y-2 text-sm text-fog-300">
          <p>{data.enabled ? tr('Linked as {name}. This is the server\'s own BookOrbit link.', { name: data.username }) : tr('This is the server\'s own BookOrbit link, switched off.')}</p>
          <Link className="text-accent underline" href="/admin/?tab=server&section=bookorbit-sync">{tr('Change it in Admin → Settings')}</Link>
          <Status data={data} />
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-fog-500">{tr('BookOrbit at {url}', { url: data.url })}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-fog-500">{tr('Your BookOrbit username')}
              <input className={field} value={username} autoComplete="off" onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} />
            </label>
            <label className="text-xs text-fog-500">{tr('Your BookOrbit password')}
              <input className={field} type="password" autoComplete="new-password" value={form.password ?? ''}
                placeholder={data.hasPassword ? tr('Saved. Type to replace it.') : ''} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data.enabled ? (
              <>
                <button className="chip text-xs disabled:opacity-50" disabled={!dirty || !!busy} onClick={() => put(form, tr('Saved'))}>{busy === 'save' ? tr('Saving…') : tr('Save')}</button>
                <button className="chip text-xs disabled:opacity-50" disabled={dirty || !!busy} onClick={test}>{busy === 'test' ? tr('Testing…') : tr('Test connection')}</button>
                <button className="chip text-xs disabled:opacity-50" disabled={!!busy} onClick={() => put({ enabled: false }, tr('BookOrbit sync paused'))}>{tr('Pause sync')}</button>
              </>
            ) : (
              <button className="btn-accent px-4 py-2 text-sm disabled:opacity-50" disabled={!canLink || !!busy}
                onClick={() => put({ ...form, enabled: true }, tr('Linked. Your first sync runs within a minute.'))}>
                {busy === 'save' ? tr('Linking…') : data.linked ? tr('Resume sync') : tr('Link BookOrbit')}
              </button>
            )}
            {data.linked && (
              <button className="chip text-xs text-rose-300 disabled:opacity-50" disabled={!!busy} onClick={unlink}>{tr('Unlink')}</button>
            )}
          </div>
          {data.enabled && <Status data={data} />}
          <p className="text-xs text-fog-500">{tr('The first sync after linking catches up quietly: it fills in where you are without adding a burst of reading to your history.')}</p>
        </div>
      )}
    </Section>
  );
}

function Status({ data }: { data: View }) {
  return (
    <p className={`text-xs ${data.lastError ? 'text-amber-300' : 'text-fog-500'}`}>
      {data.lastError
        ? tr('Last attempt failed: {error}', { error: data.lastError })
        : data.lastRun
          ? tr('Last checked {when}. Sent to BookOrbit: {a} · Received: {b}', { when: relativeTime(data.lastRun), a: data.lastResult?.pushed ?? 0, b: data.lastResult?.pulled ?? 0 })
          : tr('Waiting for the first check.')}
    </p>
  );
}
