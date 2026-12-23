'use client';
/**
 * Health: "Moving older series onto their main source" (2026-12-21, bff lib/endorseBackfill.ts). The paced backfill's progress,
 * tonight's count, and the series waiting and why. Each series it moved is a run under Recent repairs, with its own Undo. Refreshed
 * by the live-update map (lib/liveUpdates.ts HEALTH) and every half minute while a batch runs.
 */
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { relativeTime } from '@/lib/format';
import {
  BACKFILL_KEY, BACKFILL_URL, backfillHeadline, backfillKeptText, backfillNowLine, backfillPaceLine, backfillShown, backfillWhyText,
  type BackfillStatus,
} from '@/lib/endorseBackfill';

export function EndorseBackfillCard() {
  const { data: s } = useQuery({
    queryKey: BACKFILL_KEY,
    queryFn: () => api<BackfillStatus>(BACKFILL_URL),
    refetchInterval: (qy) => (qy.state.data?.state === 'running' ? 30_000 : 10 * 60_000),
  });
  if (!backfillShown(s)) return null;
  const pct = s.chapters.total ? Math.min(100, Math.round((s.chapters.moved + s.chapters.kept) / s.chapters.total * 100)) : 0;
  const pace = backfillPaceLine(s);
  return (
    <section data-endorse-backfill={s.state} className="card full px-4 py-3.5" aria-labelledby="endorse-backfill-title">
      <h2 id="endorse-backfill-title" className="text-sm font-semibold text-fog-100">{backfillHeadline(s)}</h2>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-800" aria-hidden>
        <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-sm text-fog-200" aria-live="polite">{backfillNowLine(s)}</p>
      {pace && <p className="mt-0.5 text-xs text-fog-400">{pace}</p>}
      {s.waiting.length > 0 && (
        <details className="mt-2 text-xs text-fog-400">
          <summary className="cursor-pointer text-fog-300">
            {s.waiting.length === 1 ? tr('1 series waiting') : tr('{n} series waiting', { n: s.waiting.length })}
          </summary>
          <ul className="mt-1 space-y-0.5">
            {s.waiting.map((w) => (
              <li key={w.seriesId} dir="auto">
                <Link href={`/series/?id=${encodeURIComponent(w.seriesId)}`} className="text-fog-200 hover:underline">{w.title}</Link>
                {' · '}{w.source} — {backfillWhyText(w.why)}
                {w.retryAt ? <> · {tr('again {when}', { when: relativeTime(w.retryAt) })}</> : null}
              </li>
            ))}
          </ul>
        </details>
      )}
      {(s.skipped?.length ?? 0) > 0 && (
        <details className="mt-2 text-xs text-fog-400">
          <summary className="cursor-pointer text-fog-300">
            {s.skipped!.length === 1 ? tr('1 series left as it was') : tr('{n} series left as they were', { n: s.skipped!.length })}
          </summary>
          <ul className="mt-1 space-y-0.5">
            {s.skipped!.map((k) => (
              <li key={k.seriesId} dir="auto">
                <Link href={`/series/?id=${encodeURIComponent(k.seriesId)}`} className="text-fog-200 hover:underline">{k.title}</Link>
                {' · '}{k.source} · {backfillKeptText(k.kept)} — {backfillWhyText(k.why)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="mt-2 text-xs text-fog-500">
        {tr('Each series is a run under Recent repairs: its Undo puts the copies it had back.')}{' '}
        <a href="#repairs" className="text-accent hover:underline">{tr('Recent repairs')}{' '}›</a>
      </p>
    </section>
  );
}
