// Health's "Moving older series onto their main source" card (2026-12-21, bff lib/endorseBackfill.ts): the words, pure, so
// endorseBackfill.test.ts reads them without a page.
import { t as tr } from './i18n';

export const BACKFILL_KEY = ['endorse-backfill'];
export const BACKFILL_URL = '/api/admin/health/endorse-backfill';

export interface BackfillStatus {
  on: boolean;
  seeded: boolean;
  series: { done: number; total: number };
  chapters: { moved: number; kept: number; total: number };
  tonight: { night: string; moved: number; cap: number; sourceCap: number };
  window: { from: number; to: number; open: boolean; nextAt: string };
  state: 'idle' | 'running' | 'paused' | 'done' | 'off';
  why: string | null;
  waiting: Array<{ seriesId: string; title: string; source: string; why: string; retryAt: string | null }>;
  /** Series finished with chapters left as they were, and why (bff SKIP_WHYS). Absent from a server before 2026-12-23. */
  skipped?: Array<{ seriesId: string; title: string; source: string; why: string; kept: number }>;
  undone: number;
  nightsLeft: number;
  lastNight: { night: string; moved: number } | null;
}

const fmt = (n: number) => n.toLocaleString();

/** Whether the card shows at all: seeded, with something to move, and not long finished with nothing waiting. */
export const backfillShown = (s: BackfillStatus | null | undefined): s is BackfillStatus => !!s && s.seeded && s.series.total > 0;

/** "Moving older series onto their main source: 12 of 192 series, 840 of 10,712 chapters". */
export function backfillHeadline(s: BackfillStatus): string {
  return tr('Moving older series onto their main source: {done} of {total} series, {moved} of {chapters} chapters', {
    done: fmt(s.series.done), total: fmt(s.series.total), moved: fmt(s.chapters.moved), chapters: fmt(s.chapters.total),
  });
}

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** What it is doing now, in one line. */
export function backfillNowLine(s: BackfillStatus): string {
  if (s.state === 'off') return tr('Switched off on this server (ENDORSE_BACKFILL).');
  if (s.state === 'done') return tr('Done: every older series reads its main source’s copies where it has them.');
  const tonight = tr('Tonight: {n} of {cap} chapters', { n: fmt(s.tonight.moved), cap: fmt(s.tonight.cap) });
  if (s.state === 'running') return `${tr('Working now')} · ${tonight}`;
  if (s.state === 'paused') {
    const why = s.why === 'backup' ? tr('the backup is running')
      : s.why === 'repair' ? tr('a repair is running')
      : s.why === 'sweep' ? tr('a chapter sweep is running')
      : s.why === 'disk' ? tr('the download folder is nearly full')
      : tr('the server is busy');
    return `${tr('Waiting while {why}', { why })} · ${tonight}`;
  }
  if (s.window.open) {
    if (s.why === 'cap') return `${tr('Tonight’s share is done')} · ${tonight}`;
    if (s.why === 'waiting') return `${tr('Every series left is waiting for its source')} · ${tonight}`;
    if (s.why === 'resting') return `${tr('Sources resting between batches')} · ${tonight}`;
    return tonight;
  }
  return tr('Runs at night, {from} to {to}, at most {cap} chapters a night and {per} per source', {
    from: hour(s.window.from), to: hour(s.window.to), cap: fmt(s.tonight.cap), per: fmt(s.tonight.sourceCap),
  });
}

/** "About 18 nights left", "Last night: 600 chapters". */
export function backfillPaceLine(s: BackfillStatus): string {
  const parts: string[] = [];
  if (s.lastNight) parts.push(s.lastNight.moved === 1 ? tr('Last night: 1 chapter') : tr('Last night: {n} chapters', { n: fmt(s.lastNight.moved) }));
  if (s.state !== 'done' && s.nightsLeft > 0) parts.push(s.nightsLeft === 1 ? tr('About 1 night left') : tr('About {n} nights left', { n: s.nightsLeft }));
  if (s.chapters.kept > 0) parts.push(tr('{n} kept as they were (endorsed by hand, ignored, placeholders, or not on the main source)', { n: fmt(s.chapters.kept) }));
  if (s.undone > 0) parts.push(s.undone === 1 ? tr('1 series undone') : tr('{n} series undone', { n: s.undone }));
  return parts.join(' · ');
}

/** "3 chapters kept", for one series left as it was. */
export function backfillKeptText(n: number): string {
  return n === 1 ? tr('1 chapter kept') : tr('{n} chapters kept', { n: fmt(n) });
}

/** Why one series is waiting, or was left as it was. */
export function backfillWhyText(why: string): string {
  switch (why) {
    case 'source_failing': return tr('its main source is failing');
    case 'source_cooling': return tr('its main source asked for a break');
    case 'source_off': return tr('its main source is switched off');
    case 'source_not_loaded': return tr('its main source is not loaded');
    case 'failed': return tr('some chapters would not download; tried again tomorrow');
    case 'source_backoff': return tr('its main source had trouble; the backfill leaves it alone for a while');
    case 'busy': return tr('a download for it was running');
    case 'whole_issue': return tr('its main source fetches whole issues, not pages: the copies it has stay');
    case 'not_on_source': return tr('its main source no longer has it (HTTP 404): it needs another main source');
    case 'source_refuses': return tr('its main source refused the backfill two nights running: the copies it has stay');
    case 'failed_some': return tr('some chapters would not download after three tries: those stay as they were');
    case 'kept_some': return tr('some chapters its main source cannot give (external links, placeholders, missing): those stay as they were');
    default: return why;
  }
}
