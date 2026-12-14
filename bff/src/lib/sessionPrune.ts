// Fork (2026-12-14, audit leftover): refresh_tokens is never emptied upstream. Every refresh supersedes the token it was
// given with a new row (lib/auth.ts supersede), so an open app writes a row every twelve minutes and the table only grows.
//
// What goes: rows that EXPIRED more than PRUNE_AFTER_DAYS ago. Nothing else.
//   - An expired token is worthless already: planRefresh and validateRefreshToken only ever find a token whose expires_at
//     is still ahead, so deleting one cannot change what any cookie is worth.
//   - Along a session's chain expires_at never goes down (a rotation takes a fresh lifetime or keeps the old one, a
//     recovery keeps the head's), so a deleted expired link is only ever walked through from an older, equally expired
//     token, which is refused before any walk. Chains from live tokens are untouched.
//   - Revoked tokens that have not expired are KEPT: a rotated-away token is what the refresh endpoint judges a late or
//     copied cookie by (planRefresh steps 2-5, including ending a session two cookie jars share), and sign-out walks
//     forward from it. They go once they expire, which REFRESH_TTL_DAYS bounds.
// Two kinds of expired row stay as well, because other code reads them for something other than signing in:
//   - the first token of a session that is still live: the device keyring reads its created_at as "signed in since"
//     (lib/deviceRing.ts ringOf, ADMIN_RESUME_HOURS);
//   - the newest named token of each account's device: the Reading studio and "where you left it" name a device by it
//     (lib/readingTime.ts deviceNames, routes/catalog.ts), long after that device's sessions ended.
import { q } from './db';

export const PRUNE_AFTER_DAYS = 7;

/** Delete the refresh tokens that can no longer matter (see above). Returns how many went. */
export async function pruneRefreshTokens(afterDays: number = PRUNE_AFTER_DAYS): Promise<number> {
  const rows = await q<{ id: string }>(
    `DELETE FROM refresh_tokens r
      WHERE r.expires_at < now() - make_interval(days => $1)
        AND NOT EXISTS (SELECT 1 FROM refresh_tokens h
                         WHERE h.session_id = r.id AND h.id <> r.id AND h.revoked_at IS NULL AND h.expires_at > now())
        AND NOT (r.device_id IS NOT NULL AND r.device_name IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM refresh_tokens n
               WHERE n.user_id = r.user_id AND n.device_id = r.device_id AND n.device_name IS NOT NULL
                 AND (n.created_at, n.id) > (r.created_at, r.id)))
      RETURNING r.id`,
    [afterDays],
  );
  return rows.length;
}
