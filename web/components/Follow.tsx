'use client';
// Follow (2026-12-02): one control where the series page had two -- Favourite (the heart: Updates, Home's rail, offline
// sync) and Subscribe (the bell: push and the digest). Following = a favourite + a subscription (unless Profile's
// "Notify me about followed series" is off); unfollowing removes both (bff lib/follow.ts). The server does both halves
// behind POST/DELETE /api/favorites, so every heart in the app follows too.
//
// Three shapes, as Subscribe had:
//  - FollowKey: the series' key row (and the phone's bar) -- the heart, filled once following;
//  - FollowButton: the big button where the reading button was, once the reader is caught up on an ongoing series --
//    "Follow for new chapters", or "Following · waiting for Ch. N" (unfollowing asks first);
//  - FollowButton `inline`: the small key on the "Not out yet" row.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { applyFavorite } from '@/lib/favoriteCache';
import { t as tr } from '@/lib/i18n';
import { requestFailure } from '@/lib/refusals';
import { useToast } from './Toast';
import { ConfirmDialog } from './ConfirmDialog';
import { SeriesKey } from './SeriesKeys';
import { IcCheck, IcHeart } from './icons';

interface FollowState { subscribed: boolean; devices: number; favorite?: boolean; following?: boolean; notify?: boolean }

/** Whether this account follows the series, and the way to change it. `favorite` is the series payload's, until the server's answer is in. */
export function useFollow(seriesId: string, favorite?: boolean) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['subscription', seriesId];
  const { data } = useQuery({
    queryKey: key, enabled: !!seriesId, staleTime: 30_000,
    queryFn: () => api<FollowState>(`/api/series/${encodeURIComponent(seriesId)}/subscription`),
  });
  const [mine, setMine] = useState<boolean | null>(null);
  useEffect(() => { setMine(null); }, [seriesId]);
  const [busy, setBusy] = useState(false);
  // An older server says only `subscribed`: followed is then the favourite.
  const server = data ? (data.following ?? (!!favorite || data.subscribed)) : !!favorite;
  const on = mine ?? server;
  const set = async (next: boolean) => {
    setBusy(true);
    setMine(next);
    try {
      if (next) await api('/api/favorites', { json: { seriesId } });
      else await api(`/api/favorites/${encodeURIComponent(seriesId)}`, { method: 'DELETE' });
      applyFavorite(qc, seriesId, next);
      // The shared answer, so every Follow control on the page (the key row, the phone's bar, the caught-up button) agrees.
      qc.setQueryData<FollowState>(key, (old) => ({ ...(old ?? { devices: 0 }), following: next, favorite: next, subscribed: next && old?.notify !== false }));
      setMine(null);
      for (const k of [['home'], ['library'], ['updates'], ['favorites']]) void qc.invalidateQueries({ queryKey: k });
      toast(!next ? tr('Unfollowed')
        : data?.notify === false ? tr('Following. New chapters show in Updates.')
        : data && data.devices === 0 ? tr('Following. Turn on notifications in your profile to be told about new chapters.')
        : tr('Following: new chapters show in Updates and you’ll be notified'), next && data?.devices === 0 && data?.notify !== false ? 'info' : 'success');
    } catch (error) {
      setMine(null);
      toast(requestFailure(error) ?? (next ? tr('Could not follow this series.') : tr('Could not unfollow this series.')), 'error');
    } finally { setBusy(false); }
  };
  return { on, busy, set };
}

/** The key row's Follow: the heart, filled and pink once following. */
export function FollowKey({ seriesId, favorite, compact }: { seriesId: string; favorite?: boolean; compact?: boolean }) {
  const f = useFollow(seriesId, favorite);
  const tone = f.on ? 'border-pink-400/45 bg-pink-500/10 text-pink-200 hover:border-pink-300/70 hover:text-pink-100' : '';
  return (
    <SeriesKey icon={<IcHeart width={20} height={20} fill={f.on ? 'currentColor' : 'none'} aria-hidden className={f.on ? 'text-pink-400' : ''} />}
      label={f.on ? tr('Following') : tr('Follow')} onClick={() => void f.set(!f.on)} compact={compact} className={tone}
      attrs={{ 'aria-pressed': f.on, 'data-follow': f.on ? 'on' : 'off', disabled: f.busy }} />
  );
}

/** The big button once caught up, or (`inline`) the small key on the "Not out yet" row. */
export function FollowButton({ seriesId, favorite, waitingFor, compact, inline }: {
  seriesId: string;
  favorite?: boolean;
  /** The chapter not out yet, for "waiting for Ch. N". */
  waitingFor?: number;
  compact?: boolean;
  inline?: boolean;
}) {
  const f = useFollow(seriesId, favorite);
  const [asking, setAsking] = useState(false);
  const on = f.on;
  if (inline) {
    return (
      <button type="button" onClick={() => void f.set(!on)} disabled={f.busy} aria-pressed={on} data-follow-inline={on ? 'on' : 'off'}
        className={`btn-key shrink-0 whitespace-nowrap ${on ? 'btn-key-accent' : ''}`}>
        {on ? <IcCheck width={14} height={14} aria-hidden /> : <IcHeart width={14} height={14} aria-hidden />}
        {on ? tr('Following') : tr('Follow')}
      </button>
    );
  }
  const size = compact ? 16 : 18;
  return (
    <>
      <button type="button" onClick={() => (on ? setAsking(true) : void f.set(true))} disabled={f.busy} aria-pressed={on} data-follow-big={on ? 'on' : 'off'}
        className={`${on ? 'btn-ghost border border-accent/60 text-accent' : 'btn-accent cta-glow'} min-w-0 disabled:opacity-60 ${compact ? 'h-11 flex-1 px-4 py-0 text-sm' : 'w-full'}`}>
        {on ? <IcCheck width={size} height={size} aria-hidden className="shrink-0" /> : <IcHeart width={size} height={size} aria-hidden className="shrink-0" />}
        <span className="min-w-0 truncate">
          {on ? (waitingFor != null ? tr('Following · waiting for Ch. {chapter}', { chapter: waitingFor }) : tr('Following'))
            : tr('Follow for new chapters')}
        </span>
      </button>
      {asking && (
        <ConfirmDialog title={tr('Unfollow?')} confirmLabel={tr('Unfollow')} busy={f.busy}
          body={<p>{tr('It leaves Updates and Following, and you won’t be notified about its new chapters.')}</p>}
          onConfirm={async () => { await f.set(false); setAsking(false); }} onClose={() => setAsking(false)} />
      )}
    </>
  );
}
