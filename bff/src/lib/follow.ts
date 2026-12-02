// Follow (2026-12-02): one control for what were two -- Favourite (the heart: Updates, Home's rail, offline sync) and
// Subscribe (the bell: push and the new-chapters digest, series_subscriptions since 2026-11-18). A subscribed-but-not-
// favourited series never reached Updates, and the bell meant both "Updates" and "Subscribe".
//
// Following a series = a `favorites` row (still the source of truth: kouchiyomi reads /api/favorites and
// series.yomi.favorite) plus a `series_subscriptions` row, unless the account switched "Notify me about followed series"
// off (app_settings.data.followNotify === false). Unfollowing removes both. Nothing is migrated: a series an account
// subscribed to without favouriting it still counts as followed wherever the app asks (followedIds below), so a legacy
// row is never lost, and unfollowing it removes the subscription too.
//
// The switch: off removes this account's subscriptions (after first adding a favourite for any subscribed-only series,
// so turning notifications off never unfollows anything); on subscribes every favourite. The send side
// (lib/push.ts notifyNewChapter, lib/notify) is untouched: it reads series_subscriptions as before.
import { q, one } from './db';

/** Every series this account follows: its favourites and its subscriptions, together (deduplicated, unordered). */
export async function followedIds(uid: string): Promise<string[]> {
  const rows = await q<{ series_id: string }>(
    `SELECT series_id FROM favorites WHERE user_id = $1
     UNION SELECT series_id FROM series_subscriptions WHERE user_id = $1`, [uid]);
  return rows.map((r) => r.series_id);
}

/** Whether this account wants to be told about new chapters of the series it follows: on unless it said no. */
export async function followNotifyOn(uid: string): Promise<boolean> {
  const r = await one<{ off: boolean }>(`SELECT data->'followNotify' = 'false'::jsonb AS off FROM app_settings WHERE user_id = $1`, [uid])
    .catch(() => null);
  return !r?.off;
}

/** The subscription half of following, for the series just favourited (one or many), when the account wants notices. */
export async function subscribeFollowed(uid: string, seriesIds: readonly string[]): Promise<void> {
  if (!seriesIds.length || !(await followNotifyOn(uid))) return;
  // Only a series the library holds (series_subscriptions references lib_series): a favourite of anything else -- an id
  // from another backend, a series since removed -- stays a favourite without failing the request.
  await q(`INSERT INTO series_subscriptions (user_id, series_id)
           SELECT $1, s.id FROM lib_series s WHERE s.id = ANY($2::text[]) ON CONFLICT DO NOTHING`, [uid, [...seriesIds]]);
}

/** The subscription half of unfollowing. */
export async function unsubscribeFollowed(uid: string, seriesIds: readonly string[]): Promise<void> {
  if (!seriesIds.length) return;
  await q('DELETE FROM series_subscriptions WHERE user_id = $1 AND series_id = ANY($2::text[])', [uid, [...seriesIds]]);
}

/** Whether this account follows the series: a favourite, or (legacy) a subscription alone. */
export async function isFollowing(uid: string, seriesId: string): Promise<boolean> {
  const r = await one(`SELECT 1 FROM favorites WHERE user_id = $1 AND series_id = $2
                       UNION ALL SELECT 1 FROM series_subscriptions WHERE user_id = $1 AND series_id = $2 LIMIT 1`, [uid, seriesId]);
  return !!r;
}

/**
 * Profile's "Notify me about followed series". Off: subscribed-only series become favourites first (additive), then this
 * account's subscriptions go -- followed stays followed. On: every favourite is subscribed.
 */
export async function setFollowNotify(uid: string, on: boolean): Promise<void> {
  if (on) {
    await q(`INSERT INTO series_subscriptions (user_id, series_id)
             SELECT f.user_id, f.series_id FROM favorites f JOIN lib_series s ON s.id = f.series_id WHERE f.user_id = $1 ON CONFLICT DO NOTHING`, [uid]);
  } else {
    await q(`INSERT INTO favorites (user_id, series_id) SELECT user_id, series_id FROM series_subscriptions WHERE user_id = $1 ON CONFLICT DO NOTHING`, [uid]);
    await q('DELETE FROM series_subscriptions WHERE user_id = $1', [uid]);
  }
  await q(
    `INSERT INTO app_settings (user_id, data) VALUES ($1, jsonb_build_object('followNotify', $2::boolean))
     ON CONFLICT (user_id) DO UPDATE SET data = app_settings.data || EXCLUDED.data`, [uid, on]);
}
