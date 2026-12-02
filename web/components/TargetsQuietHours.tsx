'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { RowGroup, SelectRow, SwitchRow } from '@/components/settings';

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }));

/**
 * Quiet hours for the notification targets (2026-12-02, bff routes/notifyPrefs.ts): webhooks, ntfy, Discord, Home Assistant and
 * email targets hold their messages during these hours and get one catch-up when they end. Off by default. Each person's own
 * push and email have their own quiet hours in Profile -> Notifications.
 */
export function TargetsQuietHours() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['admin-notify-quiet'],
    queryFn: () => api<{ on: boolean; from: number; to: number; timezone: string }>('/api/admin/notify-quiet'),
  });
  if (!data) return null;
  const save = async (next: Partial<{ on: boolean; from: number; to: number }>) => {
    await api('/api/admin/notify-quiet', { method: 'PUT', json: { on: data.on, from: data.from, to: data.to, ...next } });
    await qc.invalidateQueries({ queryKey: ['admin-notify-quiet'] });
  };
  return (
    <RowGroup id="targets-quiet-hours" title={tr('Quiet hours for targets')}>
      <SwitchRow id="targets-quiet-on" label={tr('Quiet hours for targets')}
        help={tr('Webhook, ntfy, Discord, Home Assistant and email targets send nothing during these hours; what arrives meanwhile goes out together when they end. Times are the server’s ({tz}).', { tz: data.timezone })}
        on={data.on} onChange={(on) => save({ on })} />
      {data.on && (
        <>
          <SelectRow id="targets-quiet-from" label={tr('From')} value={String(data.from)} options={HOURS} onChange={(v) => save({ from: Number(v) })} />
          <SelectRow id="targets-quiet-to" label={tr('Until')} value={String(data.to)} options={HOURS} onChange={(v) => save({ to: Number(v) })} />
        </>
      )}
    </RowGroup>
  );
}
