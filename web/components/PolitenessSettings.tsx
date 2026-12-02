'use client';
// Admin -> Settings -> Downloads -> Downloads & politeness: what keeps the server gentle with sites, in one place. The numbers
// that can only be set by environment variables, shown read-only with the value this server is running on (GET /api/admin/limits,
// which returns nothing but those numbers); and every source that is blocked right now, with the one control that lifts it.
//
// The blocked list is the Sources tab's own overview, so it lists a source the moment the Sources tab would. Unblock lives in ONE
// place, the source's own sheet (2026-12-02): each blocked source here opens it (`?tab=Sources&source=<id>`). A summary row that
// opens a sheet, like its neighbours (v0.86.0's settings layout).
//
// Backups to keep is not among the limits (2026-12-02): Maintenance → Backups to keep is the number that wins, and the variable
// shown here read-only disagreed with it.
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { EditorSheet, Row, SummaryRow, useEditor } from '@/components/settings';
import { IcChevronRight } from '@/components/icons';
import { t as tr } from '@/lib/i18n';
import { OVERVIEW_KEY, OVERVIEW_URL, isBlocked, sourceSays, type SourcesOverview } from '@/lib/sourcesPanel';
import { limitParts, type Limit } from '@/lib/politeness';

/**
 * Each environment knob in plain words (2026-12-02): a human label, and the variable's name as small secondary text, because that
 * is what is typed in the compose file. An unknown key (a newer server) is shown by its name alone.
 */
const LIMIT_LABEL: Record<string, () => string> = {
  SUWAYOMI_PAGE_CONCURRENCY: () => tr('Pages fetched at once'),
  SOURCE_LATEST_TIMEOUT_MS: () => tr('Time for a new-chapters check'),
  SOURCE_TEST_TIMEOUT_MS: () => tr('Time for a source test'),
  SCAN_CONCURRENCY: () => tr('Folders scanned at once'),
  CACHE_MAX_BYTES: () => tr('Image cache size cap'),
};
const LIMIT_HELP: Record<string, () => string> = {
  SUWAYOMI_PAGE_CONCURRENCY: () => tr('Pages of one chapter fetched at the same time.'),
  SOURCE_LATEST_TIMEOUT_MS: () => tr('How long a source gets to answer the latest-chapters check.'),
  SOURCE_TEST_TIMEOUT_MS: () => tr('How long a source gets to answer a test.'),
  SCAN_CONCURRENCY: () => tr('Library folders scanned at the same time.'),
  CACHE_MAX_BYTES: () => tr('Size cap for the image cache; 0 means no cap.'),
};
/** Older servers still list BACKUP_KEEP: it is a Maintenance setting now, so it is left out here whatever the server sends. */
const NOT_HERE = new Set(['BACKUP_KEEP']);

/** A limit in the reader's words: seconds and gigabytes instead of milliseconds and bytes. */
function limitText(l: Limit): string {
  const { kind, n } = limitParts(l);
  if (kind === 's') return n === '1' ? tr('1 second') : tr('{n} seconds', { n });
  if (kind === 'gb') return l.value === 0 ? tr('No cap') : tr('{n} GB', { n });
  return n;
}

export function PolitenessRow() {
  const editor = useEditor('politeness');
  const { data: lim } = useQuery({
    queryKey: ['admin-limits'], queryFn: () => api<{ limits: Limit[]; note: string }>('/api/admin/limits'), staleTime: 60_000,
  });
  const { data: overview } = useQuery({
    queryKey: OVERVIEW_KEY, queryFn: () => api<SourcesOverview>(OVERVIEW_URL), staleTime: 30_000,
  });
  const blocked = (overview?.sources ?? []).filter(isBlocked);
  return (
    <>
      <SummaryRow id="politeness" ref={editor.row} label={tr('Downloads & politeness')} onClick={editor.show}
        value={blocked.length ? (blocked.length === 1 ? tr('1 source blocked') : tr('{n} sources blocked', { n: blocked.length })) : tr('Nothing blocked')} />
      <EditorSheet title={tr('Downloads & politeness')} open={editor.open} onClose={editor.close}>
        <p className="max-w-prose py-3 text-[12px] leading-relaxed text-fog-400 first:pt-1">
          {tr('How hard this server leans on sites, and which sources are being left alone right now.')}
        </p>
        <div className="py-3 first:pt-1">
          <h3 className="text-sm font-semibold text-fog-100">{tr('Limits set by the server')}</h3>
          <p className="mt-0.5 max-w-prose text-xs leading-relaxed text-fog-500">
            {tr('Set by environment variables. You can see them here but not change them.')}
          </p>
        </div>
        {(lim?.limits ?? []).filter((l) => !NOT_HERE.has(l.key)).map((l) => (
          <Row key={l.key} label={LIMIT_LABEL[l.key] ? (
            <>{LIMIT_LABEL[l.key]()}<span className="ms-2 font-mono text-xs text-fog-500" data-limit-env>{l.key}</span></>
          ) : <span className="font-mono">{l.key}</span>} help={LIMIT_HELP[l.key]?.()}>
            <span className="text-sm tabular-nums text-fog-200">{limitText(l)}</span>
          </Row>
        ))}
        <div className="py-3 last:pb-0" id="blocked-sources">
          <h3 className="text-sm font-semibold text-fog-100">{tr('Blocked sources')}</h3>
          <p className="mt-0.5 max-w-prose text-xs leading-relaxed text-fog-500">
            {tr('A source that refuses requests is paused for a while. Open one to unblock it from its sheet in Sources.')}
          </p>
          {overview && blocked.length === 0 && (
            <p className="mt-2 text-sm text-fog-400">{tr('No sources are blocked right now.')}</p>
          )}
          <ul className="mt-2 divide-y divide-ink-800/80">
            {blocked.map((x) => (
              <li key={x.id} data-blocked-source={x.id}>
                <Link href={`/admin/?tab=Sources&source=${encodeURIComponent(x.id)}`} onClick={editor.close}
                  className="group flex items-center gap-x-3 py-2 hover:text-fog-50">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-fog-100" title={x.id}>{x.name}</span>
                    <span className="block text-xs text-fog-500">{sourceSays(x).reason}</span>
                  </span>
                  <span className="shrink-0 text-xs text-accent">{tr('Open in Sources')}</span>
                  <IcChevronRight aria-hidden width={14} height={14} className="shrink-0 text-fog-500 rtl:-scale-x-100" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </EditorSheet>
    </>
  );
}
