/**
 * The catch-up (2026-12-02): every CATCH_UP_MS, what quiet hours held is sent to whoever's quiet hours have ended, and the
 * finishing sweep's chapters that have waited too long for a full sweep's digest go out on their own (lib/notify/held.ts).
 *
 * One push per person, not a replay: chapter pushes collapse into "N new chapters in M series" (or the one series'
 * own push, when only one series moved), and every other push -- a health alert, a tracker notice -- goes once per tag,
 * the latest. Email: one digest per reader, and each held notice (an answer to a request) as it was. Targets: one digest,
 * then each held health or volume notice.
 */
import { pushEnabled, sendPushNow, type HeldPush } from '../push';
import { digestToTargets, notifyTargetsOfHealth, sendDigest, sendVolumeNews, sendComicNews, type Landed } from './index';
import { readerDigest, emailUser } from './readerEmail';
import { holders, mergeLanded, take, takeSweepLedger, sweepLedgerOverdue, targetsQuietNow, userQuietNow } from './held';

export const CATCH_UP_MS = 10 * 60_000;

/** The pushes one catch-up sends for what was held, in order. Pure, for the tests. */
export function collapsePushes(held: ReadonlyArray<HeldPush>): Array<HeldPush['p']> {
  const chapters = held.filter((h) => h.kind === 'new' || h.kind === 'upgrade');
  const other = held.filter((h) => !(h.kind === 'new' || h.kind === 'upgrade'));
  const out: Array<HeldPush['p']> = [];
  if (chapters.length) {
    const series = new Set(chapters.map((h) => h.p.url));
    const fresh = chapters.filter((h) => h.kind === 'new').reduce((n, h) => n + (h.n ?? 1), 0);
    const better = chapters.filter((h) => h.kind === 'upgrade').reduce((n, h) => n + (h.n ?? 1), 0);
    const parts = [
      fresh ? (fresh === 1 ? '1 new chapter' : `${fresh} new chapters`) : '',
      better ? (better === 1 ? '1 chapter replaced with a better copy' : `${better} chapters replaced with better copies`) : '',
    ].filter(Boolean).join(', ');
    if (series.size === 1) {
      const last = chapters[chapters.length - 1].p;
      out.push(chapters.length === 1 ? last : { ...last, body: `${parts} while your quiet hours were on` });
    } else {
      out.push({ title: 'Uchiyomi', body: `${parts} in ${series.size} series while your quiet hours were on`, url: '/', tag: 'quiet-catch-up' });
    }
  }
  const byTag = new Map<string, HeldPush['p']>();
  for (const h of other) { byTag.delete(h.p.tag); byTag.set(h.p.tag, h.p); }
  out.push(...byTag.values());
  return out;
}

/** One catch-up pass. Never throws. */
export async function catchUp(): Promise<void> {
  try {
    // The finishing sweep's chapters that no full sweep's digest has taken in time.
    if (await sweepLedgerOverdue()) {
      const pending = await takeSweepLedger();
      if (pending.length) await sendDigest(pending);
    }
    if (pushEnabled()) {
      for (const uid of await holders('push')) {
        if (!uid || await userQuietNow(uid)) continue;
        for (const p of collapsePushes(await take<HeldPush>('push', uid))) await sendPushNow(uid, p).catch(() => {});
      }
    }
    for (const uid of await holders('email')) {
      if (!uid || await userQuietNow(uid)) continue;
      const series = mergeLanded((await take<Landed[]>('email', uid)).flat());
      if (series.length) await readerDigest(series, { only: uid, ignoreQuiet: true }).catch(() => {});
    }
    for (const uid of await holders('email_notice')) {
      if (!uid || await userQuietNow(uid)) continue;
      for (const m of await take<{ subject: string; text: string }>('email_notice', uid)) await emailUser(uid, m.subject, m.text, true).catch(() => {});
    }
    if (!(await targetsQuietNow())) {
      const series = mergeLanded((await take<Landed[]>('targets', null)).flat());
      if (series.length) await digestToTargets(series).catch(() => {});
      for (const m of await take<{ kind: string; title?: string; body?: string; done?: Array<{ id: string; title: string; message: string }>; series?: Array<{ id: string; title: string; added: number }> }>('target_msg', null)) {
        if (m.kind === 'health' && m.title) await notifyTargetsOfHealth(m.title, m.body ?? '', {}, true).catch(() => {});
        else if (m.kind === 'volume' && m.done?.length) await sendVolumeNews(m.done, {}, true).catch(() => {});
        else if (m.kind === 'comics' && m.body) await sendComicNews(m.body, m.series ?? [], {}, true).catch(() => {});
      }
    }
  } catch { /* the next pass goes on with whatever is still held */ }
}
