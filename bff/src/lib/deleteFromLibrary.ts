/**
 * Delete from library (2026-12-16, fork): the One by one step's third choice beside Move and Skip -- take a series out of
 * the library altogether, files and all, and still be able to take it back for two weeks.
 *
 * WHY
 *   Going through a source's series one at a time, the owner meets series he no longer wants anywhere. Until now that was
 *   three separate admin steps (Remove, Delete files, Forget), the last of them erasing everyone's history for good. He
 *   asked for one press, confirmed, that can be undone the way Health's own deletes can (lib/handUndo.ts, 5876ac38).
 *
 * HOW (deleteFromLibrary)
 *   1. Everything the library holds about the series -- its row, its chapter rows, and every row of every table Forget
 *      erases (libraryAdmin.ts BOOK_KEYED_TABLES / SERIES_KEYED_TABLES: progress, history, bookmarks, favourites,
 *      collections, ratings, overrides, tracker links, ...) -- is read into a snapshot first.
 *   2. Its downloaded files are MOVED into the download folder's .uchiyomi-undo/<run>/ (repairJournal.ts moveAside), never
 *      unlinked: its folder whole, and any chapter file that lies outside it. An uploaded cover, banner or kept first page
 *      is copied beside them.
 *   3. The snapshot and where each file went are journaled as one repair_journal row of kind `delete_series`, under a
 *      repair_runs row of kind `hand:delete-series` (handUndo.ts settleHand), so Recent repairs lists it with its Undo and
 *      the answer carries the run id for the notice's Undo. A journal row that cannot be written stops everything: the
 *      files go back and nothing else changes.
 *   4. Then the series is removed (libraryAdmin.ts deleteSeries) and forgotten (forgetSeries), which purges its rows,
 *      comic_issues and comic_series included. Its tracker links in Uchiyomi go with it; the trackers themselves
 *      (AniList, MAL, ...) are never called, so the lists there stay as they are. If Forget refuses, everything is put back
 *      from the snapshot and the refusal is answered.
 *   After UNDO_DAYS the journal row expires and purgeUndo deletes the set-aside folder, as for every other undo.
 *
 * UNDO (undoDeleteSeries, through undoEntry)
 *   Refused, with nothing changed, when another series now holds the folder or a file is back in a set-aside file's
 *   place. Otherwise, in one transaction: the series row (cover chapter after its chapters), the chapter rows, then every
 *   other table, parents before children; a table whose rows no longer fit (a member deleted since) is left out and
 *   named, the rest go on. Then the files move back, the art is copied back, and undoRows rescans.
 *   Left out on purpose: the title-extraction jobs and generated art caches (their files were dropped, a later run makes
 *   them again) and the bulk-delete journal's items (an operation's record, not the series').
 */
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { FastifyRequest } from 'fastify';
import { q, one, tx } from './db';
import { DL_ROOT, LIBRARY_ROOT } from './library';
import { allWritable, containedPath, realContainedPath } from './fsGuard';
import { artFile } from './seriesArt';
import { browsable, Params, visibleToAll, type ViewCtx } from './visibility';
import { logAudit } from './audit';
import { say, saidOf } from './said';
import { BOOK_KEYED_TABLES, SERIES_KEYED_TABLES, deleteSeries, forgetSeries } from './libraryAdmin';
import { UNDO_DIR, bucketOf, moveAside, putBack, type JournalCtx, type UndoOutcome } from './repairJournal';
import { targetKey } from './repairProposals';

/** Tables a snapshot leaves out (the header's "Left out on purpose"). */
const NOT_RESTORED = new Set([
  'series_title_extractions', 'series_title_extraction_state', 'title_extraction_items', 'series_local_art',
  'series_title_art', 'admin_bulk_delete_items',
]);
const ART_KINDS = ['cover', 'banner', 'page'] as const;

type Qq = <R = any>(text: string, params?: any[]) => Promise<R[]>;

/** What the confirmation shows: the title, how many chapters are on disk, and their size. */
export interface DeletePreview { id: string; title: string; files: number; bytes: number; outside: number }

/** The series and the rows merged into it: Forget takes them together, so the snapshot does too. */
async function familyOf(id: string): Promise<string[]> {
  const ids = [id];
  let frontier = [id];
  while (frontier.length) {
    const more = (await q<{ id: string }>('SELECT id FROM lib_series WHERE merged_into = ANY($1) AND id <> ALL($2)', [frontier, ids])).map((r) => r.id);
    ids.push(...more);
    frontier = more;
  }
  return ids;
}

const sizeOf = (abs: string) => stat(abs).then((s) => (s.isFile() ? s.size : 0), () => 0);

/** The confirmation's facts. Null when there is no such live series. */
export async function deletePreview(id: string): Promise<DeletePreview | null> {
  // Who may is the route's question (seriesVisible); here only whether it is still a live series, by the system's rule.
  const row = await one<{ title: string }>(
    `SELECT COALESCE(o.title, s.title) AS title FROM lib_series s LEFT JOIN series_overrides o ON o.series_id = s.id
      WHERE s.id = $1 AND ${visibleToAll('s')}`, [id]);
  if (!row) return null;
  const ids = await familyOf(id);
  const books = await q<{ root: string | null; file: string; size: string | null }>(
    'SELECT root, file, size FROM lib_books WHERE series_id = ANY($1) AND pruned_at IS NULL', [ids]);
  let bytes = 0, files = 0, outside = 0;
  for (const b of books) {
    if (b.root !== DL_ROOT) { outside++; continue; }
    const abs = containedPath(DL_ROOT, b.file);
    const n = abs ? await sizeOf(abs) : 0;
    bytes += n || Number(b.size) || 0;
    files++;
  }
  return { id, title: row.title, files, bytes, outside };
}

/** Each table's columns that can be written (not generated), and whether it keys on a book, a series, or both. */
async function tableShapes(names: readonly string[]): Promise<Map<string, { cols: string[]; book: boolean; series: boolean }>> {
  const rows = await q<{ t: string; c: string }>(
    `SELECT table_name AS t, column_name AS c FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name::text = ANY($1::text[]) AND is_generated = 'NEVER' ORDER BY table_name, ordinal_position`,
    [[...names]]);
  const out = new Map<string, { cols: string[]; book: boolean; series: boolean }>();
  for (const r of rows) {
    const s = out.get(r.t) ?? { cols: [], book: false, series: false };
    s.cols.push(r.c);
    if (r.c === 'book_id') s.book = true;
    if (r.c === 'series_id') s.series = true;
    out.set(r.t, s);
  }
  return out;
}

/** The tables in an order where a table comes after every one of them it references. */
async function parentsFirst(names: string[]): Promise<string[]> {
  const edges = await q<{ child: string; parent: string }>(
    `SELECT c.relname AS child, p.relname AS parent FROM pg_constraint k
       JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class p ON p.oid = k.confrelid
      WHERE k.contype = 'f' AND c.relname::text = ANY($1::text[]) AND p.relname::text = ANY($1::text[]) AND c.relname <> p.relname`, [names]).catch(() => []);
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (t: string, depth = 0) => {
    if (seen.has(t) || depth > names.length) return;
    seen.add(t);
    for (const e of edges) if (e.child === t) visit(e.parent, depth + 1);
    out.push(t);
  };
  for (const t of names) visit(t);
  return out;
}

const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** What a `delete_series` journal row holds. */
export interface DeleteSeriesUndo {
  seriesId: string;
  title: string;
  ids: string[];
  /** Rows per table, as to_jsonb wrote them. lib_series and lib_books are restored first, by their own rules. */
  rows: Record<string, unknown[]>;
  /** The readers' requests Forget unlinks from the series. */
  requests: string[];
  /** A language edition's work and the editions Forget may leave on their own. */
  work: { id: string; others: string[] } | null;
  /** Where each file or folder went: `rel` under the download folder, `aside` under .uchiyomi-undo/. */
  moved: Array<{ rel: string; aside: string }>;
  /** Uploaded art copied aside: the art file's own path and the copy under the download folder. */
  art: Array<{ path: string; aside: string }>;
}

/** Read everything the library holds about these series. */
async function snapshot(ids: string[]): Promise<Pick<DeleteSeriesUndo, 'rows' | 'requests' | 'work'>> {
  const bookIds = (await q<{ id: string }>('SELECT id FROM lib_books WHERE series_id = ANY($1)', [ids])).map((r) => r.id);
  const names = [...new Set<string>([...BOOK_KEYED_TABLES, ...SERIES_KEYED_TABLES])].filter((t) => !NOT_RESTORED.has(t));
  const shapes = await tableShapes(names);
  const rows: Record<string, unknown[]> = {};
  rows.lib_series = (await q<{ r: unknown }>('SELECT to_jsonb(s) AS r FROM lib_series s WHERE id = ANY($1)', [ids])).map((x) => x.r);
  rows.lib_books = (await q<{ r: unknown }>('SELECT to_jsonb(b) AS r FROM lib_books b WHERE series_id = ANY($1)', [ids])).map((x) => x.r);
  for (const t of names) {
    const s = shapes.get(t);
    if (!s || (!s.book && !s.series)) continue; // not on this schema
    // Both parameters are named either way (a missing column's arm is never true), so Postgres can type them.
    const where = `${s.series ? 'series_id = ANY($1::text[])' : '$1::text[] IS NULL'} OR ${s.book ? 'book_id = ANY($2::text[])' : '$2::text[] IS NULL'}`;
    const got = await q<{ r: unknown }>(`SELECT to_jsonb(t) AS r FROM ${quoteIdent(t)} t WHERE ${where}`, [ids, bookIds]);
    if (got.length) rows[t] = got.map((x) => x.r);
  }
  // Forget drops the Komga and KOReader sync cursors of these series too.
  const ext = await q<{ r: unknown }>(
    `SELECT to_jsonb(e) AS r FROM external_sync_baselines e WHERE (e.origin = 'komga' AND e.scope_key = ANY($1::text[]))
        OR (e.origin = 'koreader' AND EXISTS (SELECT 1 FROM koreader_progress k WHERE k.user_id = e.user_id AND k.document = e.scope_key
                                              AND k.book_id = ANY($2::text[])))`, [ids, bookIds]).catch(() => []);
  if (ext.length) rows.external_sync_baselines = ext.map((x) => x.r);
  const requests = (await q<{ id: string }>('SELECT id::text AS id FROM series_requests WHERE series_id = ANY($1)', [ids]).catch(() => [])).map((r) => r.id);
  const w = await one<{ work_id: string | null }>('SELECT work_id::text AS work_id FROM lib_series WHERE id = $1', [ids[0]]);
  const work = w?.work_id
    ? { id: w.work_id, others: (await q<{ id: string }>('SELECT id FROM lib_series WHERE work_id = $1 AND id <> ALL($2)', [w.work_id, ids])).map((r) => r.id) }
    : null;
  return { rows, requests, work };
}

/** Insert snapshot rows into a table, its generated columns left out. Rows already there are left as they are. */
async function insertRows(qq: Qq, table: string, cols: string[], rows: unknown[], upsert = false): Promise<number> {
  if (!rows.length) return 0;
  const list = cols.map(quoteIdent).join(', ');
  const conflict = upsert
    ? `ON CONFLICT (id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`).join(', ')}`
    : 'ON CONFLICT DO NOTHING';
  const r = await qq(
    `INSERT INTO ${quoteIdent(table)} (${list}) OVERRIDING SYSTEM VALUE
     SELECT ${list} FROM jsonb_populate_recordset(NULL::${quoteIdent(table)}, $1::jsonb) ${conflict} RETURNING 1`,
    [JSON.stringify(rows)]);
  return r.length;
}

/**
 * Put the snapshot's rows back. Used by Undo, and to roll back a delete Forget refused (the rows are still there then:
 * the series and chapter rows are upserted to how they were, the rest inserted where missing). Throws when the series or
 * its chapters cannot go back; a later table that no longer fits is skipped and named.
 */
async function restoreRows(qq: Qq, u: Pick<DeleteSeriesUndo, 'rows' | 'requests' | 'work' | 'ids'>): Promise<string[]> {
  const rest = Object.keys(u.rows).filter((t) => t !== 'lib_series' && t !== 'lib_books');
  const shapes = await tableShapes(['lib_series', 'lib_books', ...rest]);
  const seriesCols = shapes.get('lib_series')!.cols;
  // The cover chapter references a chapter row, which references the series: the series first without it.
  const series = (u.rows.lib_series ?? []).map((r: any) => ({ ...r, cover_book_id: null }));
  await insertRows(qq, 'lib_series', seriesCols, series, true);
  await insertRows(qq, 'lib_books', shapes.get('lib_books')!.cols, u.rows.lib_books ?? [], true);
  for (const r of (u.rows.lib_series ?? []) as any[]) {
    if (r.cover_book_id) await qq('UPDATE lib_series SET cover_book_id = $2 WHERE id = $1', [r.id, r.cover_book_id]);
  }
  const left: string[] = [];
  let n = 0;
  for (const t of await parentsFirst(rest)) {
    const s = shapes.get(t);
    if (!s) { left.push(t); continue; }
    const sp = `restore_${n++}`;
    await qq(`SAVEPOINT ${sp}`);
    try { await insertRows(qq, t, s.cols, u.rows[t] ?? []); await qq(`RELEASE SAVEPOINT ${sp}`); }
    catch (e) {
      await qq(`ROLLBACK TO SAVEPOINT ${sp}`);
      console.warn(`[delete-series] ${t} could not be put back: ${(e as Error)?.message || e}`);
      left.push(t);
    }
  }
  if (u.requests.length) {
    await qq('UPDATE series_requests SET series_id = $2 WHERE id::text = ANY($1) AND series_id IS NULL', [u.requests, u.ids[0]]).catch(() => {});
  }
  if (u.work?.others.length) {
    await qq('UPDATE lib_series SET work_id = $1::uuid WHERE id = ANY($2) AND work_id IS NULL', [u.work.id, u.work.others]).catch(() => {});
  }
  return left;
}

const exists = (p: string) => stat(p).then(() => true, () => false);

/** Copy a file, making its folder. False when it could not be copied. */
async function copyInto(from: string, to: string): Promise<boolean> {
  try { await mkdir(dirname(to), { recursive: true }); await copyFile(from, to); return true; }
  catch { return false; }
}

/** Put moved files back, folders first (a chapter outside its folder goes into it afterwards). What did not go back. */
async function filesBack(u: Pick<DeleteSeriesUndo, 'moved' | 'art'>): Promise<Array<{ rel: string; why: string }>> {
  const left: Array<{ rel: string; why: string }> = [];
  for (const m of u.moved) {
    const r = await putBack(m.aside, m.rel).catch(() => 'gone' as const);
    if (r !== 'ok') left.push({ rel: m.rel, why: r === 'occupied' ? 'occupied' : 'file_gone' });
  }
  for (const a of u.art) {
    const from = containedPath(DL_ROOT, a.aside);
    if (from && await exists(from) && !(await exists(a.path))) await copyInto(from, a.path);
  }
  return left;
}

export type DeleteRefusal = { refused: 'not_found' | 'outside_download' | 'not_writable' | 'journal' | 'forget' | 'busy'; message: string; fix?: string };
export interface DeleteDone { ok: true; title: string; files: number; bytes: number; books: number; users: number }

/**
 * Take one series out of the library, undoably (the header). `ctx`: the run it is journaled under (handUndo.ts
 * handJournal). The caller has checked who may, and holds the series' writer claim.
 */
export async function deleteFromLibrary(id: string, o: { ctx: JournalCtx; userId: string | null; req?: FastifyRequest }): Promise<DeleteDone | DeleteRefusal> {
  const preview = await deletePreview(id);
  if (!preview) return { refused: 'not_found', message: 'That series is not in the library any more.' };
  if (preview.outside) {
    return {
      refused: 'outside_download',
      message: `${preview.outside} chapter${preview.outside === 1 ? ' lies' : 's lie'} in the read library, outside the download folder, and are not moved from there.`,
      fix: 'Remove the series from the series page instead.',
    };
  }
  const ids = await familyOf(id);
  const row = await one<{ title: string; folder: string }>('SELECT title, folder FROM lib_series WHERE id = $1', [id]);
  if (!row) return { refused: 'not_found', message: 'That series is not in the library any more.' };
  for (const root of [LIBRARY_ROOT, DL_ROOT].filter(Boolean)) {
    if (!(await stat(root).catch(() => null))) return { refused: 'not_writable', message: `${root} is not there right now.`, fix: 'Mount the library and try again.' };
  }
  const w = await allWritable([DL_ROOT]);
  if (!w.ok) return { refused: 'not_writable', message: w.reason, fix: w.fix };

  const snap = await snapshot(ids);
  const bucket = bucketOf(o.ctx);
  const moved: DeleteSeriesUndo['moved'] = [];
  const art: DeleteSeriesUndo['art'] = [];
  const base = resolve(DL_ROOT);
  // (2) The folders whole, then any live chapter file that lies outside them.
  const folders = (await q<{ folder: string }>('SELECT DISTINCT folder FROM lib_series WHERE id = ANY($1)', [ids])).map((r) => r.folder);
  const movedFolders: string[] = [];
  const undoMoves = async () => { for (const m of [...moved].reverse()) await putBack(m.aside, m.rel).catch(() => {}); };
  for (const f of folders) {
    const abs = await realContainedPath(DL_ROOT, f);
    if (!abs || abs === base || abs !== containedPath(DL_ROOT, f) || !(await exists(abs))) continue;
    const aside = await moveAside(f, bucket);
    if (!aside) { await undoMoves(); return { refused: 'not_writable', message: `The folder “${f}” could not be moved aside. Nothing was changed.` }; }
    moved.push({ rel: f, aside });
    movedFolders.push(`${f}/`);
  }
  const books = (await q<{ file: string }>('SELECT file FROM lib_books WHERE series_id = ANY($1) AND pruned_at IS NULL AND root = $2', [ids, DL_ROOT]));
  for (const b of books) {
    if (movedFolders.some((f) => b.file.startsWith(f))) continue;
    const abs = await realContainedPath(DL_ROOT, b.file);
    if (!abs || abs === base || abs !== containedPath(DL_ROOT, b.file) || !(await exists(abs))) continue;
    const aside = await moveAside(b.file, bucket);
    if (!aside) { await undoMoves(); return { refused: 'not_writable', message: `“${b.file}” could not be moved aside. Nothing was changed.` }; }
    moved.push({ rel: b.file, aside });
  }
  for (const sid of ids) {
    for (const kind of ART_KINDS) {
      const path = artFile(sid, kind);
      if (!(await exists(path))) continue;
      const asideRel = `${UNDO_DIR}/${bucket}/.art/${sid}-${kind}`;
      const to = containedPath(DL_ROOT, asideRel);
      if (to && await copyInto(path, to)) art.push({ path, aside: asideRel });
    }
  }

  // (3) The journal row, or nothing at all.
  const undo: DeleteSeriesUndo = { seriesId: id, title: preview.title, ids, ...snap, moved, art };
  const said = say('journal.deleteSeries', { title: preview.title, n: preview.files, seriesIds: [id] });
  const journaled = await q<{ id: string }>(
    `INSERT INTO repair_journal (run_id, proposal_id, kind, target_key, series_ids, said, undo)
     VALUES ($1::uuid, $2::uuid, 'delete_series', $3, $4::text[], $5::jsonb, $6::jsonb) RETURNING id::text AS id`,
    [o.ctx.runId ?? null, o.ctx.proposalId ?? null, targetKey({ seriesId: id }), [id], JSON.stringify(saidOf(said)), JSON.stringify(undo)],
  ).catch((e) => { console.warn(`[delete-series] could not journal: ${(e as Error)?.message || e}`); return []; });
  if (!journaled.length) {
    await undoMoves();
    await rm(containedPath(DL_ROOT, `${UNDO_DIR}/${bucket}/.art`) ?? '/nonexistent', { recursive: true, force: true }).catch(() => {});
    return { refused: 'journal', message: 'The undo record could not be written, so nothing was deleted.' };
  }

  // (4) Removed, its chapter rows marked, then forgotten.
  await q(`UPDATE lib_books SET pruned_at = now(), pruned_reason = 'deleted' WHERE series_id = ANY($1) AND pruned_at IS NULL`, [ids]);
  await deleteSeries(id);
  const r = await forgetSeries(id).catch((e) => ({ ok: false as const, refused: 'stranded' as const, message: (e as Error)?.message || String(e) }));
  if (!r.ok) {
    await tx(async (qq) => { await restoreRows(qq, undo); });
    await filesBack(undo);
    await q(`UPDATE repair_journal SET state = 'failed', result = $2::jsonb WHERE id = $1::bigint`, [journaled[0].id, JSON.stringify({ why: 'refused', message: r.message })]).catch(() => {});
    return { refused: 'forget', message: r.message, ...('fix' in r && r.fix ? { fix: r.fix } : {}) };
  }
  await logAudit('series.delete_from_library', {
    userId: o.userId,
    detail: { id, title: preview.title, files: preview.files, bytes: preview.bytes, runId: o.ctx.runId, books: r.books, users: r.users, rowsByTable: r.rowsByTable },
    req: o.req,
  });
  return { ok: true, title: preview.title, files: preview.files, bytes: preview.bytes, books: r.books, users: r.users };
}

/** Undo a `delete_series` journal row (repairJournal.ts undoEntry). */
export async function undoDeleteSeries(u: DeleteSeriesUndo): Promise<UndoOutcome> {
  const first = (u.rows.lib_series ?? [])[0] as { id: string; folder: string; library_id: string } | undefined;
  if (!first) return { why: 'gone' };
  // Back already (an earlier undo, or a refusal's roll-back), or something new where it was: left as it is.
  const there = await one<{ removed: boolean }>('SELECT deleted_at IS NOT NULL AS removed FROM lib_series WHERE id = $1', [u.seriesId]);
  if (there && !there.removed) return { why: 'moved' };
  for (const r of (u.rows.lib_series ?? []) as Array<{ id: string; folder: string; library_id: string }>) {
    const taken = await one<{ id: string }>('SELECT id FROM lib_series WHERE library_id = $1 AND folder = $2 AND id <> $3', [r.library_id, r.folder, r.id]);
    if (taken) return { why: 'occupied' };
  }
  for (const m of u.moved ?? []) {
    const to = containedPath(DL_ROOT, m.rel);
    if (!to) return { why: 'outside' };
    if (await exists(to)) return { why: 'occupied' };
  }
  let tablesLeft: string[];
  try { tablesLeft = await tx((qq) => restoreRows(qq, u)); }
  catch (e) {
    console.warn(`[delete-series] undo of ${u.seriesId} failed: ${(e as Error)?.message || e}`);
    return { why: 'occupied' };
  }
  const filesLeft = await filesBack(u);
  // An emptied set-aside art folder is not kept waiting for the purge.
  for (const a of u.art ?? []) {
    const p = containedPath(DL_ROOT, a.aside);
    if (p) await rm(p, { force: true }).catch(() => {});
  }
  const artDir = u.art?.[0] ? containedPath(DL_ROOT, dirname(u.art[0].aside)) : null;
  if (artDir && !(await readdir(artDir).catch(() => ['x'])).length) await rm(artDir, { recursive: true, force: true }).catch(() => {});
  return { ok: true, detail: { series: u.seriesId, ...(tablesLeft.length ? { tables: tablesLeft } : {}), ...(filesLeft.length ? { left: filesLeft } : {}) } };
}

/**
 * Which of these series, deleted from the library and still undoable, this viewer may see named: judged on the series as
 * the snapshot keeps it (its library, owner, privacy, rating), by the rule visibility.ts nameableIds applies to a live one.
 * Recent repairs and the run's journal name a deleted series only through this: its row is gone, so the usual check finds
 * nothing and would hide its title from everyone.
 */
export async function nameableDeletedIds(ids: readonly string[], ctx: ViewCtx): Promise<Set<string>> {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Set();
  const p = new Params();
  const arr = p.add(list);
  const rows = await q<{ id: string }>(
    `SELECT s.id FROM (
       SELECT x.id, x.library_id, x.owner_user_id, x.is_private, x.age_rating, x.genres, NULL::timestamptz AS deleted_at, NULL::text AS merged_into
         FROM repair_journal j
              CROSS JOIN LATERAL jsonb_array_elements(j.undo->'rows'->'lib_series') r
              CROSS JOIN LATERAL jsonb_populate_record(NULL::lib_series, r) x
        WHERE j.kind = 'delete_series' AND x.id = ANY(${arr}) AND NOT EXISTS (SELECT 1 FROM lib_series l WHERE l.id = x.id)) s
      WHERE ${browsable('s', ctx, p)}`,
    p.values as any[],
  ).catch(() => [] as Array<{ id: string }>);
  return new Set(rows.map((r) => r.id));
}
