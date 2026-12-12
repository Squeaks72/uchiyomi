'use client';
// Admin → Maintenance → Tasks: the nightly backup's runs on a server install (GET /api/admin/backups), read-only, with how
// to restore one by hand (2026-12-02). Uchiyomi Desktop has its own Open folder / Restore keys (app/admin/page.tsx
// DesktopBackups); a server has no restore button on purpose -- restoring replaces the database under a running server,
// which is a job for a shell with the container stopped.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { bytes, relativeTime } from '@/lib/format';
import { t as tr } from '@/lib/i18n';

/** The restore's shell commands: shown as the code they are, never translated. */
const RESTORE_DB = 'gunzip -c db.sql.gz | psql "$DATABASE_URL"';
const RESTORE_CONFIG = 'tar -xzf config.tar.gz -C "$CONFIG_DIR"';

interface BackupRun { name: string; at: string; bytes: number | null; files: Array<{ name: string; bytes: number | null }> }

export function ServerBackups() {
  const { data, isError } = useQuery({
    queryKey: ['admin-backups'], queryFn: () => api<{ dir: string; runs: BackupRun[] }>('/api/admin/backups'), staleTime: 60_000,
  });
  const [howTo, setHowTo] = useState(false);
  const [all, setAll] = useState(false);
  if (isError) return null;
  const runs = data?.runs ?? [];
  const shown = all ? runs : runs.slice(0, 5);
  return (
    <section id="backup-list" className="card grad-border full scroll-mt-4 p-4 lg:scroll-mt-20" aria-labelledby="backup-list-title" data-backup-list>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 id="backup-list-title" className="text-sm font-semibold text-fog-100">{tr('Backups on this server')}</h4>
        {data && <span dir="ltr" className="min-w-0 break-all font-mono text-xs text-fog-500">{data.dir}</span>}
      </div>
      {!data ? (
        <p className="mt-2 text-xs text-fog-500">{tr('Loading…')}</p>
      ) : runs.length === 0 ? (
        <p className="mt-2 text-xs text-fog-500">{tr('No backups yet. Run now on “Backup database & config” makes one.')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-ink-800/70">
          {shown.map((r) => (
            <li key={r.name} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2" data-backup-run={r.name}>
              <span className="text-sm text-fog-100">{new Date(r.at).toLocaleString()}</span>
              <span className="text-xs text-fog-500">{relativeTime(r.at)}</span>
              <span className="ms-auto text-xs tabular-nums text-fog-400">{r.bytes === null ? '—' : bytes(r.bytes)}</span>
              <span dir="ltr" className="basis-full break-all font-mono text-xs text-fog-500">
                {r.name}/{r.files.length ? ` ${r.files.map((f) => f.name).join(', ')}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {runs.length > 5 && (
          <button type="button" className="btn-key" onClick={() => setAll(!all)}>
            {all ? tr('Show fewer') : tr('Show all {n}', { n: runs.length })}
          </button>
        )}
        <button type="button" className="btn-key" aria-expanded={howTo} onClick={() => setHowTo(!howTo)} data-backup-howto>
          {tr('How to restore')}
        </button>
      </div>
      {howTo && (
        <div className="mt-3 max-w-prose space-y-2 text-xs leading-relaxed text-fog-400">
          <p>{tr('Restoring is done by hand, with Uchiyomi stopped. Everything changed since that backup (reading progress, new series, settings) is lost; manga files are not touched.')}</p>
          <ol className="list-decimal space-y-1 ps-5">
            <li>{tr('Stop the Uchiyomi container (keep the database running).')}</li>
            <li>{tr('Load the database dump; it replaces the tables that are there:')}
              <pre dir="ltr" className="mt-1 overflow-x-auto rounded-lg bg-ink-950/70 p-2 font-mono text-xs text-fog-300">{RESTORE_DB}</pre>
            </li>
            <li>{tr('Unpack the config archive over the config folder:')}
              <pre dir="ltr" className="mt-1 overflow-x-auto rounded-lg bg-ink-950/70 p-2 font-mono text-xs text-fog-300">{RESTORE_CONFIG}</pre>
            </li>
            <li>{tr('Start Uchiyomi again.')}</li>
          </ol>
        </div>
      )}
    </section>
  );
}
