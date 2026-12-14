'use client';
// Health, attention first (2026-12-02): how each card that needs a look leads, the folded rows of OK and snoozed cards,
// the Snooze keys, and "Last night". The rules are lib/healthTriage.ts; app/admin/page.tsx's Health() draws these
// around the cards it always drew.
//
// Phone first: every line wraps (nothing is cut or scrolled sideways at 390 px), text is never under 12 px, keys are
// 40 px tall under a finger (globals.css), and nothing moves -- no transitions, no spinners.
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { msgOf } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { IcChevronRight } from '@/components/icons';
import { useRepairRun } from '@/lib/useRepairRun';
import { CARD_STEP, cardBody, stepFindings } from '@/lib/repairRun';
import { recordLine, repairGate } from '@/lib/healthCopy';
import { autofixHeadline, autofixOfRecord, doneLines, needsYouLines } from '@/lib/autofix';
import {
  SNOOZE_DAYS, backupGated, findingCount, historyLine, impactLine, lastNight, nightMissed, nightWhenText, rootCauseOf,
  sinceText, snoozeLabel, snoozedUntilText, trendChip, isSnoozed, ownStatus,
} from '@/lib/healthTriage';
import type { HealthCheck, HealthHistoryRow, HealthReport } from '@/lib/types';
import { stripProposals } from '@/lib/proposals';
import { Proposals, useProposals } from '@/components/HealthProposals';
import { UndoRunButton } from '@/components/UndoRun';

/** Whether the server keeps Health's history (2026-12-02): a card carries `since` or `snoozedUntil`, null or not. */
export const hasHistory = (checks: readonly HealthCheck[]): boolean => checks.some((c) => 'since' in c || 'snoozedUntil' in c);

/** 30 days of every card's counts, once per page; nothing from an older server (404), and the page says nothing about it. */
export function useHealthHistory(enabled: boolean) {
  return useQuery({
    queryKey: ['admin-health-history'],
    queryFn: () => api<{ content: HealthHistoryRow[] }>('/api/admin/health/history?days=30').then((r) => r.content ?? []).catch(() => [] as HealthHistoryRow[]),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/**
 * The top of a card that needs a look, under its title: what it means, since when and which way it goes, whether
 * tonight's repair takes care of it, the card it is really about, and its one main key -- then the snooze keys.
 */
export function HealthCardLead({ check, checks, history, modern, onOpen, onShow }: {
  check: HealthCheck;
  checks: readonly HealthCheck[];
  history?: readonly HealthHistoryRow[];
  /** The server keeps history and snoozes: the snooze keys are offered. */
  modern: boolean;
  /** Open this card's details. */
  onOpen: () => void;
  /** Go to another card (a root cause). */
  onShow: (id: string) => void;
}) {
  const snoozed = isSnoozed(check);
  if (check.status === 'ok' && !snoozed) return null;
  // A card snoozed whole reads `ok` from the server: it leads with what it had.
  const own = { ...check, status: ownStatus(check) };
  const impact = impactLine(own);
  const since = sinceText(own);
  const trend = trendChip(own);
  const cause = rootCauseOf(check, checks);
  const past = historyLine(history, check.id, findingCount(check));
  const facts = [since, past].filter(Boolean) as string[];
  return (
    <div data-health-lead={check.id} className="space-y-2 px-4 pb-3.5">
      {impact && <p dir="auto" data-health-impact className="text-sm leading-snug text-fog-200">{impact}</p>}
      {(facts.length > 0 || trend || check.nightlyFixes || snoozed) && (
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-fog-400">
          {/* "Will be fixed" against "needs you": the tag says it in words, so nobody reads colour alone. */}
          {check.nightlyFixes
            ? <span data-health-nightly className="rounded-md border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-emerald-200">{tr('Tonight’s repair will fix this')}</span>
            : modern && !snoozed && <span data-health-needs-you className="rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-amber-100">{tr('Needs you')}</span>}
          {snoozed && <span data-health-snoozed-until>{snoozedUntilText(check.snoozedUntil)}</span>}
          {trend && (
            <span data-health-trend={check.trend} className={trend.tone === 'problem' ? 'text-red-200' : 'text-emerald-200'}>
              <span aria-hidden>{trend.arrow}{'\u00a0'}</span>{trend.text}
            </span>
          )}
          {facts.map((f) => <span key={f}>{f}</span>)}
        </p>
      )}
      {cause && (
        <p dir="auto" data-health-root-cause={cause.check} className="text-xs text-fog-300">
          {tr('Caused by {card}', { card: cause.title })}
          {cause.text ? <> · <span>{cause.text}</span></> : null}
          {' · '}
          <button type="button" onClick={() => onShow(cause.check)} className="inline-flex min-h-6 items-center text-accent hover:underline pointer-coarse:min-h-10">
            {tr('See it')}{'\u00a0'}›
          </button>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!snoozed && <PrimaryKey check={check} onOpen={onOpen} />}
        {modern && <SnoozeKeys check={check} />}
      </div>
    </div>
  );
}

/**
 * A card's one main key. Its Fix all where the card has one (the same run, slot and status as the Fix all in its body,
 * lib/repairRun.ts CARD_STEP -- never a merge or a delete), Sources' own page for Source health, else "Show what to fix",
 * which opens the card on its rows and their keys.
 */
function PrimaryKey({ check, onOpen }: { check: HealthCheck; onOpen: () => void }) {
  const rr = useRepairRun();
  if (check.id === 'sources') {
    return <Link href="/admin/?tab=Sources" data-health-primary="sources" className="btn-key btn-key-primary">{tr('Open Sources')}</Link>;
  }
  const step = CARD_STEP[check.id];
  const n = step ? stepFindings(check, step).length : 0;
  if (step && n) {
    const key = step === 'solver' ? 'solver_reset' : `fixall:${step}`;
    const slotKey = `card:${check.id}`;
    const slot = rr.slots[slotKey];
    const busy = !!slot && (slot.phase === 'starting' || slot.phase === 'awaiting' || slot.phase === 'settling');
    const gate = repairGate(rr.blocked, rr.status?.run, busy);
    return (
      <button type="button" data-health-primary="fix-all" disabled={busy || gate.disabled} title={gate.disabledWhy}
        onClick={() => { void rr.start(slotKey, key, cardBody(step)); }} className="btn-key btn-key-primary">
        {busy ? tr('Working…') : step === 'solver' ? tr('Reset') : tr('Fix all')}
      </button>
    );
  }
  return <button type="button" data-health-primary="open" onClick={onOpen} className="btn-key btn-key-primary">{tr('Show what to fix')}</button>;
}

/**
 * Snooze for 1, 7 or 30 days, or Unsnooze: no question asked (it is undone with one tap), and the card moves at once --
 * the stored report is changed in place, then read again. A server without snoozes says so and nothing moves.
 */
export function SnoozeKeys({ check }: { check: HealthCheck }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const snoozed = isSnoozed(check);
  const put = (until: string | null) => qc.setQueryData<HealthReport>(['admin-health'], (r) => (r
    ? { ...r, checks: r.checks.map((c) => (c.id === check.id ? { ...c, snoozedUntil: until } : c)) } : r));
  const act = async (days: number | null) => {
    const before = check.snoozedUntil ?? null;
    setBusy(true);
    put(days ? new Date(Date.now() + days * 86_400_000).toISOString() : null);
    try {
      const path = `/api/admin/health/${encodeURIComponent(check.id)}/snooze`;
      const r = days
        ? await api<{ snoozedUntil?: string | null }>(path, { method: 'POST', json: { days } })
        : await api<{ snoozedUntil?: string | null }>(path, { method: 'DELETE' });
      // The server's own time wins where it sends one.
      if (r && typeof r === 'object' && 'snoozedUntil' in r) put(r.snoozedUntil ?? null);
      void qc.invalidateQueries({ queryKey: ['health-summary'] });
    } catch (e) {
      put(before);
      toast(msgOf(e, days ? tr('Could not snooze this check') : tr('Could not unsnooze this check')), 'error');
    } finally { setBusy(false); }
  };
  if (snoozed) {
    return (
      <button type="button" data-health-unsnooze={check.id} disabled={busy} onClick={() => void act(null)} className="btn-key">{tr('Unsnooze')}</button>
    );
  }
  return (
    <span role="group" aria-label={tr('Snooze this check')} data-health-snooze={check.id} className="inline-flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-fog-400">{tr('Snooze')}</span>
      {SNOOZE_DAYS.map((d) => (
        <button key={d} type="button" disabled={busy} onClick={() => void act(d)} data-snooze-days={d} className="btn-key">{snoozeLabel(d)}</button>
      ))}
    </span>
  );
}

/** "17 checks OK" / "2 checks snoozed": a whole-width row that opens the folded cards under it. */
export function FoldRow({ kind, label, open, onToggle, children }: {
  kind: 'ok' | 'snoozed';
  label: string;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  return (
    <div data-health-fold={kind} className="card grad-border full overflow-hidden">
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-3 px-4 py-3.5 text-start">
        <span aria-hidden className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${kind === 'ok' ? 'bg-emerald-400' : 'bg-fog-500'}`} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-fog-100">{label}</span>
          {children && <span className="block text-xs text-fog-400">{children}</span>}
        </span>
        <span className="sr-only">{open ? tr('Hide') : tr('Show')}</span>
        <span aria-hidden className="inline-grid shrink-0 text-fog-400 rtl:-scale-x-100">
          <IcChevronRight width={16} height={16} className={open ? 'rotate-90' : ''} />
        </span>
      </button>
    </div>
  );
}

/**
 * "Last night", at the top of Health: when the nightly ran and how long it took, what it did (real changes, counted),
 * what it left for you, and the full log -- Recent repairs, at the foot of the page. Plainly when it ran Safe repair
 * because the newest backup was too old for Fix everything, and when it has not run for over a day. Since 2026-12-08 the
 * changes it would not make on its own wait here for an OK (Proposals), even when there is no run to show.
 */
export function LastNightStrip({ onShow }: { onShow: (id: string) => void }) {
  const rr = useRepairRun();
  const { data: proposals } = useProposals();
  const night = lastNight(rr.runs);
  const strip = stripProposals(proposals);
  const anyProposals = strip.pending.length + strip.decided.length > 0;
  if (!night && !anyProposals) return null;
  const missed = night ? nightMissed(night) : false;
  const gated = night ? backupGated(night) : false;
  const fix = night?.find((r) => r.kind === 'autofix');
  const fixRun = fix ? autofixOfRecord(fix) : null;
  const did = fixRun ? doneLines(fixRun.summary).shown.slice(0, 4).map((d) => d.text) : [];
  // The proposals have their own block below, with their keys: not a line here too.
  const left = fixRun ? needsYouLines(fixRun.summary).filter((n) => n.check !== 'proposals') : [];
  // The plain repair's own line, where it changed something; "Done" alone says nothing.
  const plain = (night ?? []).filter((r) => r.kind !== 'autofix').map((r) => recordLine(r)).filter((l) => l && l !== tr('Done'));
  const failed = night?.find((r) => r.status === 'failed' || r.status === 'interrupted');
  const headline = fixRun ? autofixHeadline(fixRun) : null;
  return (
    <section data-last-night className="card grad-border full px-4 py-3.5" aria-labelledby="last-night-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="last-night-title" className="text-sm font-semibold text-fog-100">{tr('Last night')}</h2>
        {night && <a href="#repairs" data-last-night-log className="inline-flex min-h-6 items-center text-xs text-accent hover:underline pointer-coarse:min-h-10">{tr('Full run log')}{'\u00a0'}›</a>}
      </div>
      {night && <p className="mt-0.5 text-xs text-fog-400">{nightWhenText(night)}</p>}
      {missed && <p data-last-night-missed className="mt-2 text-sm text-amber-100">{tr('The nightly has not run for over a day.')}</p>}
      {gated && (
        <p data-last-night-gated className="mt-2 text-sm text-amber-100">
          {tr('It ran Safe repair instead of Fix everything: the newest backup was too old to risk merges and deletes.')}
        </p>
      )}
      {failed && <p className="mt-2 text-sm text-red-200">{failed.status === 'failed' ? tr('The run failed. The server log has the details.') : tr('Interrupted by a restart')}</p>}
      {night && ((did.length > 0 || plain.length > 0) ? (
        <ul className="mt-2 space-y-0.5 text-sm text-fog-200" data-last-night-did>
          {did.map((t) => <li key={t} dir="auto">{t}</li>)}
          {plain.map((t, i) => <li key={`p${i}`} dir="auto">{t}</li>)}
        </ul>
      ) : !failed && <p className="mt-2 text-sm text-fog-300">{tr('It changed nothing.')}</p>)}
      {fix && fix.status !== 'running' && (fix.undo?.done || fix.undo?.undone) ? (
        <div className="mt-2" data-last-night-undo><UndoRunButton runId={fix.id} undo={fix.undo} /></div>
      ) : null}
      <Proposals />
      {left.length > 0 && (
        <div className="mt-2" data-last-night-left>
          <p className="text-xs font-semibold text-amber-100">{headline?.text ?? tr('Left for you')}</p>
          <ul className="mt-0.5 space-y-0.5 text-sm text-fog-200">
            {left.map((n, i) => { const k = n.key; return (
              <li key={i} dir="auto">
                {n.text}
                {k?.kind === 'card' && (
                  <> · <button type="button" onClick={() => onShow(k.check)} className="inline-flex min-h-6 items-center text-accent hover:underline pointer-coarse:min-h-10">{tr('Show the card')}{'\u00a0'}›</button></>
                )}
                {k?.kind === 'link' && (
                  <> · <a href={k.href} className="inline-flex min-h-6 items-center text-accent hover:underline pointer-coarse:min-h-10"
                    {...(k.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{k.label}{'\u00a0'}›</a></>
                )}
              </li>
            ); })}
          </ul>
        </div>
      )}
    </section>
  );
}
