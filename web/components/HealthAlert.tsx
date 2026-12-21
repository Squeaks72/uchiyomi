'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { t as tr } from '@/lib/i18n';
import { alertTone, bannerWanted, headlineText, isCritical, prunedSeen, readSeen, readStaleSeen, seenValue, staleWanted, writeSeen, writeStaleSeen, type HealthSummary } from '@/lib/healthAlert';
import { relativeTime } from '@/lib/format';
import { staleText } from '@/lib/healthTriage';
import { IcAlert, IcX } from './icons';

// lib/healthAlert.ts says what this is for and why it never runs the checks itself (#101).

export const HEALTH_HREF = '/admin/?tab=Health';

/** The stored summary, for admins only. `enabled`, not a conditional hook: the order of hooks must not change. */
export function useHealthSummary() {
  const { isAdmin, status } = useAuth();
  return useQuery({
    queryKey: ['health-summary'],
    queryFn: () => api<{ summary: HealthSummary | null }>('/api/admin/health/summary').then((r) => r.summary),
    enabled: isAdmin && status === 'authed',
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
}

/** Whether the last report holds anything critical: the red dot on the phone's routes to Admin (More, Profile). */
export function useCriticalHealth(): boolean {
  return isCritical(useHealthSummary().data);
}

/** The red dot itself, positioned by its parent (`relative`). */
export function CriticalDot({ className = '' }: { className?: string }) {
  return <span aria-hidden data-health-dot className={`absolute h-2.5 w-2.5 rounded-full bg-red-400 ${className}`} />;
}

const countLine = (n: number) => (n === 1 ? tr('1 check found something') : tr('{n} checks found something', { n }));

/** Once per finding set, on any page but the admin console, at every screen size (the header is desktop-only). */
export function HealthBanner() {
  const { data } = useHealthSummary();
  const path = usePathname();
  const qc = useQueryClient();
  // Read after mount: storage is not there during the static export's render.
  const [seen, setSeen] = useState<string | null | undefined>(undefined);
  const [staleSeen, setStaleSeen] = useState<string | null | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  useEffect(() => { setSeen(readSeen()); setStaleSeen(readStaleSeen()); }, []);
  // Review #13 (2026-12-21): on a phone the banner took about a sixth of EVERY page (three wrapped lines and a key on a fourth),
  // over the series page's cover and the reader's way in. On a phone it now shows on Home only, as one line; the red dot on
  // More / Profile still says Health has something wherever you are. Desktop is as it was.
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 639px)');
    if (!mq) return;
    const read = () => setPhone(mq.matches);
    read();
    mq.addEventListener?.('change', read);
    return () => mq.removeEventListener?.('change', read);
  }, []);
  const wanted = seen !== undefined && !!data && bannerWanted(data, seen, path);
  // 2026-12-02: the report itself is old (the summary job stopped) -- said whether or not anything was found.
  const stale = staleSeen !== undefined && !!data && staleWanted(data, staleSeen ?? null, path);
  // While it stays away, the dismissal follows the checks down (never up): one that went quiet leaves it.
  useEffect(() => {
    if (seen === undefined || wanted) return;
    const next = prunedSeen(data, seen);
    if (next) { writeSeen(next); setSeen(next); }
  }, [data, seen, wanted]);
  if ((!wanted && !stale) || !data) return null;
  if (phone && path !== '/') return null;
  const tone = wanted ? alertTone(data)! : 'warn';
  const dismiss = () => {
    if (wanted) { const v = seenValue(data); writeSeen(v); setSeen(v); }
    if (stale) { writeStaleSeen(data.at); setStaleSeen(data.at); }
  };
  // Re-check from the banner: the checks take about a second, and the new summary decides whether the banner stays.
  const recheck = async () => {
    setChecking(true);
    try { await api('/api/admin/health?run=1'); } catch { /* the stored summary stays */ } finally { setChecking(false); }
    await Promise.all([qc.invalidateQueries({ queryKey: ['health-summary'] }), qc.invalidateQueries({ queryKey: ['admin-health'] })]);
  };
  const keyClass = 'inline-flex min-h-6 items-center pointer-coarse:min-h-10 pointer-coarse:px-1.5';
  if (phone) return (
    <div role="status" data-health-banner data-health-banner-phone data-health-stale={stale ? '' : undefined}
      className={`safe-top relative z-[1] flex items-center gap-2 px-3 text-xs ${tone === 'problem' ? 'bg-red-500/10 text-red-200' : 'bg-amber-400/10 text-amber-100'}`}>
      <IcAlert width={14} height={14} className="shrink-0" />
      <span dir="auto" className="min-w-0 flex-1 truncate">
        {wanted ? (headlineText(data) ?? countLine(data.count)) : staleText(data.at)}
      </span>
      {stale && !wanted
        ? <button type="button" onClick={() => void recheck()} disabled={checking} data-health-banner-recheck className={`${keyClass} shrink-0 font-semibold`}>{checking ? tr('Checking…') : tr('Re-check')}</button>
        : <Link href={HEALTH_HREF} onClick={dismiss} className={`${keyClass} shrink-0 font-semibold`}>{tr('Look')}</Link>}
      <button type="button" onClick={dismiss} aria-label={tr('Not now')} className={`${keyClass} shrink-0 text-fog-300`}><IcX width={14} height={14} /></button>
    </div>
  );
  return (
    <div role="status" data-health-banner data-health-stale={stale ? '' : undefined}
      // safe-top: on a phone the banner is the first thing on the page, under an installed app's status bar.
      // z-[1], the same layer as <main> (AppShell), which comes after it: every dialog is a `fixed inset-0`
      // inside main, so it covers the banner the way it covers the rest of the page. At z-[2] (v0.48.0) the
      // banner painted over every dialog, on a phone over a tall one's title and close button.
      className={`safe-top relative z-[1] flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 pb-2 text-xs lg:ps-[calc(var(--rail-w)+1rem)] lg:pt-2 ${tone === 'problem' ? 'bg-red-500/10 text-red-200' : 'bg-amber-400/10 text-amber-100'}`}>
      <IcAlert width={14} height={14} className="shrink-0" />
      {wanted && <span dir="auto" className="min-w-0">{headlineText(data) ?? countLine(data.count)}</span>}
      {wanted && data.count > 1 && <span className="text-fog-300">{countLine(data.count)}</span>}
      {/* How old the report is: a stale one says so in words, with the key that fixes it. */}
      {stale
        ? <span data-health-age className="min-w-0">{staleText(data.at)}</span>
        : <span data-health-age className="text-fog-300">{tr('checked {when}', { when: relativeTime(data.at) })}</span>}
      {stale && (
        <button type="button" onClick={() => void recheck()} disabled={checking} data-health-banner-recheck className={`${keyClass} font-semibold underline-offset-2 hover:underline`}>
          {checking ? tr('Checking…') : tr('Re-check')}
        </button>
      )}
      {wanted && <Link href={HEALTH_HREF} onClick={dismiss} className={`${keyClass} font-semibold underline-offset-2 hover:underline`}>{tr('Take a look')}</Link>}
      <button type="button" onClick={dismiss} className={`${keyClass} text-fog-300 hover:text-fog-100`}>{tr('Not now')}</button>
    </div>
  );
}
