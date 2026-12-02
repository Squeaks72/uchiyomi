// Readers' own email (2026-11-18). An admin picks one of the server's email targets (an SMTP account, Admin -> Settings -> Notifications) to
// send readers' mail through; each reader gives an address in Profile -> Notifications and confirms it with a code sent to it -- so no one
// can make the server mail an address they do not read. Confirmed readers get a digest of new chapters of the series they subscribe to
// (the same rules as their push: their libraries and age cap, 18+ left out, "only my next chapter"), and the answers to their requests.
import { randomInt } from 'node:crypto';
import { q, one } from '../db';
import { browsableIds, viewCtxFor } from '../visibility';
import { wantsNews } from '../nextUp';
import { emailMessage, type TargetSecret } from './kinds';
import { sendEmail } from './email';
import { onDigest, openSecret, numbersOf, upgradeLine, type Landed } from './index';
import { REASON_TEXT, type SendResult } from './send';
import { hold, userQuietNow } from './held';

/** The admin's account for readers' mail, as an email target's secret; null when none is chosen, it is off, or it will not open. */
export async function readerAccount(): Promise<{ secret: TargetSecret; name: string } | null> {
  const r = await one<{ kind: string; name: string; secret: string | null; enabled: boolean }>(
    `SELECT t.kind, t.name, t.secret, t.enabled FROM server_settings s JOIN notify_targets t ON t.id = s.reader_email_target WHERE s.id = 1`).catch(() => null);
  if (!r || r.kind !== 'email' || !r.enabled) return null;
  const secret = openSecret(r.secret);
  return secret ? { secret, name: r.name } : null;
}

async function serverTitle(): Promise<string> {
  const r = await one<{ server_name: string | null }>('SELECT server_name FROM server_settings WHERE id = 1').catch(() => null);
  return r?.server_name?.trim() || 'Uchiyomi';
}

/** One email to one address through the readers' account. */
export async function mailTo(address: string, subject: string, text: string): Promise<SendResult> {
  const acct = await readerAccount();
  if (!acct) return { ok: false, status: null, reason: 'secret_unreadable' };
  return sendEmail({ ...acct.secret, to: [address] }, { subject, text }, { retry: true });
}

/**
 * One email to one reader, with the outcome written on their account (2026-12-02): a failure used to vanish, and the reader
 * only noticed that mail had stopped. The last failure and its time are shown in Profile -> Notifications; a later
 * success clears them.
 */
export async function mailReader(userId: string, address: string, subject: string, text: string): Promise<SendResult> {
  const res = await mailTo(address, subject, text).catch(() => ({ ok: false, status: null, reason: 'network' }) as unknown as SendResult);
  if (res.ok) await q('UPDATE users SET notify_email_error = NULL, notify_email_error_at = NULL WHERE id = $1 AND notify_email_error IS NOT NULL', [userId]).catch(() => {});
  else {
    const why = (REASON_TEXT as Record<string, string>)[(res as { reason?: string }).reason ?? ''] ?? 'The email could not be sent.';
    await q('UPDATE users SET notify_email_error = $2, notify_email_error_at = now() WHERE id = $1', [userId, why.slice(0, 300)]).catch(() => {});
  }
  return res;
}

/**
 * One email to a reader whose address is confirmed and who has email on. False when nothing could be sent. During their
 * quiet hours it waits (lib/notify/held.ts) and true is answered: it will be sent when the hours end. `ignoreQuiet`: the
 * catch-up sending it then.
 */
export async function emailUser(userId: string, subject: string, text: string, ignoreQuiet = false): Promise<boolean> {
  const u = await one<{ notify_email: string | null; ok: boolean }>(
    'SELECT notify_email, (notify_email_verified_at IS NOT NULL AND notify_email_on) AS ok FROM users WHERE id = $1 AND NOT disabled', [userId]).catch(() => null);
  if (!u?.ok || !u.notify_email) return false;
  if (!ignoreQuiet && await userQuietNow(userId)) { await hold('email_notice', userId, { subject, text }); return true; }
  return (await mailReader(userId, u.notify_email, subject, text)).ok;
}

/**
 * The addresses an enabled notification target already sends the new-chapters digest to, lower-cased: a reader whose own
 * address is one of them gets that target's mail and not a second digest of their own (2026-12-02). Unreadable secrets
 * name no address.
 */
export async function targetAddresses(): Promise<Set<string>> {
  const rows = await q<{ secret: string | null }>(
    `SELECT secret FROM notify_targets WHERE kind = 'email' AND enabled AND 'new_chapters' = ANY(events)`).catch(() => []);
  const out = new Set<string>();
  for (const r of rows) for (const a of openSecret(r.secret)?.to ?? []) out.add(a.trim().toLowerCase());
  return out;
}

/** A fresh six-digit confirmation code. */
export const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** A reader digest's first line: the new chapters, then the upgrades, in plain words. */
export function readerDigestLine(series: ReadonlyArray<Landed>): string {
  const fresh = series.filter((s) => s.added > 0);
  const count = fresh.reduce((n, s) => n + s.added, 0);
  const news = !fresh.length ? ''
    : fresh.length === 1 ? `${fresh[0].title}: ${count === 1 ? 'a new chapter' : `${count} new chapters`}`
    : `${count} new chapters in ${fresh.length} series you subscribe to`;
  return [news, upgradeLine(series)].filter(Boolean).join('\n');
}

/**
 * Each confirmed reader's digest for what a sweep landed: their subscribed series, by the push's rules. One email each.
 *
 * 2026-12-02: 18+ series follow the reader's own "18+ in notifications" choice (users.notify_adult, off: left out), as
 * their push does; a reader whose address an email target already sends the digest to is skipped (targetAddresses);
 * during their quiet hours their part waits (lib/notify/held.ts). `only`/`ignoreQuiet`: the catch-up after quiet hours,
 * for one reader.
 */
export async function readerDigest(landed: ReadonlyArray<Landed>, o: { only?: string; ignoreQuiet?: boolean } = {}): Promise<void> {
  const moved = landed.filter((s) => s.added > 0 || (s.upgraded ?? 0) > 0);
  if (!moved.length || !(await readerAccount())) return;
  const readers = await q<{ id: string; role: string; notify_email: string; adult: boolean }>(
    `SELECT DISTINCT u.id, u.role, u.notify_email, u.notify_adult AS adult FROM users u JOIN series_subscriptions s ON s.user_id = u.id
      WHERE NOT u.disabled AND u.notify_email IS NOT NULL AND u.notify_email_verified_at IS NOT NULL AND u.notify_email_on
        AND s.series_id = ANY($1) AND ($2::uuid IS NULL OR u.id = $2::uuid)`, [moved.map((s) => s.id), o.only ?? null]).catch(() => []);
  if (!readers.length) return;
  const already = await targetAddresses();
  const title = await serverTitle();
  for (const r of readers) {
    if (already.has(r.notify_email.trim().toLowerCase())) continue;
    const subs = new Set((await q<{ series_id: string }>(
      'SELECT series_id FROM series_subscriptions WHERE user_id = $1 AND series_id = ANY($2)', [r.id, moved.map((s) => s.id)]).catch(() => [])).map((x) => x.series_id));
    let series = moved.filter((s) => subs.has(s.id));
    if (!series.length) continue;
    if (!o.ignoreQuiet && await userQuietNow(r.id)) { await hold('email', r.id, series); continue; }
    const keep: typeof series = [];
    for (const s of series) if (await wantsNews(r.id, s.id, numbersOf(s))) keep.push(s);
    series = keep;
    if (!series.length) continue;
    try {
      const ctx = await viewCtxFor(r.id, r.role, { hideAdult: r.adult !== true });
      const allowed = await browsableIds(series.map((s) => s.id), ctx);
      series = series.filter((s) => allowed.has(s.id));
    } catch { continue; }
    if (!series.length) continue;
    const count = series.reduce((n, s) => n + s.added, 0);
    const message = readerDigestLine(series);
    const mail = emailMessage({ event: 'new_chapters', title, message, count, series: series.map((s) => ({ id: s.id, title: s.title, added: s.added })) });
    await mailReader(r.id, r.notify_email, mail.subject, mail.text);
  }
}

onDigest(readerDigest);
