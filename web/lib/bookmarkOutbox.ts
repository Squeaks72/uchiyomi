// Bookmarks and chapter stars made with no connection (2026-12-02): queued here and sent when the server answers again,
// the way reading progress is (lib/downloads.ts queueProgress / flushOutbox).
//
// The reader used to PUT or DELETE straight away and put the star back when that failed -- so on a plane, the one place a
// downloaded chapter is read, nothing could be bookmarked at all. Now the star changes at once and stays changed; the change
// is sent at once when it can be, and otherwise kept here and sent on reconnect.
//
// ⚠️ Its own store, NOT the progress outbox: the service worker (public/sw.js) replays every entry of that IndexedDB store
// as a progress PUT. A small localStorage list is enough -- one entry per (account, chapter, page), the last change winning.
//
// Each entry carries when it was made (`at`): a queued star is stored with that time, and a queued un-star removes the
// bookmark only if it is not newer than the un-star (bff routes/personal.ts), so a bookmark set again on another device
// while this one was offline is not taken away when this one reconnects.
import { api, ApiError, getCurrentUser } from './api';

export interface BookmarkOp { userId: string; bookId: string; page: number; on: boolean; at: number }

const KEY = 'yomi_bookmark_outbox';
const same = (a: BookmarkOp, b: { userId: string; bookId: string; page: number }) => a.userId === b.userId && a.bookId === b.bookId && a.page === b.page;

function load(): BookmarkOp[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((o) => o && typeof o.userId === 'string' && typeof o.bookId === 'string'
      && Number.isInteger(o.page) && o.page >= 0 && typeof o.on === 'boolean' && typeof o.at === 'number') : [];
  } catch { return []; }
}
function save(ops: BookmarkOp[]) {
  try {
    if (ops.length) localStorage.setItem(KEY, JSON.stringify(ops.slice(-500)));
    else localStorage.removeItem(KEY);
  } catch { /* storage unavailable: the change stays on screen only */ }
}

/** Keep a change to send later. A later change to the same page replaces it. */
export function queueBookmark(op: BookmarkOp): void {
  save([...load().filter((o) => !same(o, op)), op]);
}

/** Forget whatever was queued for this page (it has just been sent, or a newer change was). */
function drop(op: { userId: string; bookId: string; page: number }): void {
  const ops = load();
  const left = ops.filter((o) => !same(o, op));
  if (left.length !== ops.length) save(left);
}

/** This account's changes still waiting to be sent. */
export function pendingBookmarks(userId: string | null | undefined): BookmarkOp[] {
  return userId ? load().filter((o) => o.userId === userId) : [];
}

/** The server's list of `book:page` keys with this account's waiting changes laid over it: what the reader should show. */
export function withPending(keys: Set<string>, userId: string | null | undefined): Set<string> {
  const out = new Set(keys);
  for (const o of pendingBookmarks(userId)) {
    const k = `${o.bookId}:${o.page}`;
    if (o.on) out.add(k); else out.delete(k);
  }
  return out;
}

/** A refusal that no retry will change: a chapter gone or out of reach, a bad page. Not a dead network, 401 or 429. */
function permanent(e: unknown): boolean {
  const s = e instanceof ApiError ? e.status : 0;
  return s >= 400 && s < 500 && s !== 401 && s !== 408 && s !== 429;
}

function send(op: BookmarkOp): Promise<unknown> {
  const path = `/api/bookmarks/${encodeURIComponent(op.bookId)}/${op.page}`;
  return op.on
    ? api(path, { method: 'PUT', json: { at: op.at }, expectedOwnerId: op.userId })
    : api(`${path}?before=${op.at}`, { method: 'DELETE', expectedOwnerId: op.userId });
}

/**
 * Set or take off a bookmark (page 0: the chapter's star). Sent now when the server answers; otherwise queued, and
 * `queued` says so. Throws only on a refusal no retry would change, which the caller undoes on screen.
 */
export async function setBookmark(op: BookmarkOp): Promise<'sent' | 'queued'> {
  // A change already waiting for this page goes after it, never around it: queue this one in its place.
  if (pendingBookmarks(op.userId).some((o) => same(o, op))) { queueBookmark(op); return 'queued'; }
  try {
    await send(op);
    drop(op);
    return 'sent';
  } catch (e) {
    if (permanent(e)) throw e;
    queueBookmark(op);
    return 'queued';
  }
}

let flushing = false;
/** Send this account's waiting changes, oldest first; stops at the first that cannot get through. Returns how many went. */
export async function flushBookmarks(): Promise<number> {
  const me = getCurrentUser();
  if (!me || flushing) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const op of pendingBookmarks(me)) {
      if (getCurrentUser() !== me) break;
      try {
        await send(op);
      } catch (e) {
        if (!permanent(e)) break; // still offline (or the server is down): try again on the next reconnect
      }
      // Sent, or refused for good: either way it leaves the queue -- unless a newer change replaced it meanwhile.
      const now = load().find((o) => same(o, op));
      if (now && now.at === op.at && now.on === op.on) drop(op);
      sent++;
    }
  } finally {
    flushing = false;
  }
  return sent;
}
