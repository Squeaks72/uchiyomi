// Fork (Squeaks72/uchiyomi): a library's Consolidate and Relocate (folder moves for every series in it), out of upstream's
// routes/admin.ts so the nightly rebase meets fewer fork lines there (audit batch 3, 2026-12-21). A child of adminRoutes,
// so its authenticate / requireAdmin / private-content hooks gate both routes.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q, one } from '../lib/db';
import { storedFolders, LIBRARY_MAX_FOLDERS } from '../lib/libraryFolders';
import { renameSeriesFolder } from '../lib/libraryAdmin';
import { userIdOf } from '../lib/auth';
import { logAudit } from '../lib/audit';
import { rename } from 'fs/promises';
import { visibleToAll } from '../lib/visibility';
import { claimSeriesWriter } from './adminForkShared';

export default async function adminLibraryMoveRoutes(app: FastifyInstance) {

  type FolderMove = { id: string; title: string; from: string; to: string; status: 'planned' | 'conflict' | 'moved' | 'refused'; reason?: string; fix?: string };

  /** `<target>/<leaf>` for each series, with collisions (two in this move, or a folder already taken) flagged. */
  async function planFolderMoves(rows: { id: string; title: string; folder: string }[], target: string): Promise<FolderMove[]> {
    const takenRows = await q<{ folder: string; id: string; title: string }>(`SELECT s.folder, s.id, s.title FROM lib_series s WHERE ${visibleToAll('s')}`);
    const taken = new Map(takenRows.map((r) => [r.folder, r]));
    const claimed = new Map<string, string>();
    return rows.map((r) => {
      const leaf = r.folder.slice(r.folder.lastIndexOf('/') + 1);
      const to = target ? `${target}/${leaf}` : leaf;
      const m: FolderMove = { id: r.id, title: r.title, from: r.folder, to, status: 'planned' };
      if (to === r.folder) return m;
      if (claimed.has(to.toLowerCase())) {
        m.status = 'conflict';
        m.reason = `Another series in this move ("${claimed.get(to.toLowerCase())}") also has the folder name "${leaf}", so both would land in "${to}".`;
        m.fix = 'Rename one of the two folders, then try again.';
      } else if (taken.has(to) && taken.get(to)!.id !== r.id) {
        m.status = 'conflict';
        m.reason = `"${to}" is already the folder of "${taken.get(to)!.title}".`;
        m.fix = 'Rename one of the two folders, or merge the series, then try again.';
      } else claimed.set(to.toLowerCase(), r.title);
      return m;
    });
  }

  /** Renames each planned folder on disk and in the database. A series already at its destination counts as moved. */
  async function runFolderMoves(moves: FolderMove[]): Promise<void> {
    for (const m of moves) {
      if (m.status !== 'planned') continue;
      if (m.to === m.from) { m.status = 'moved'; continue; }
      const claim = claimSeriesWriter([m.id], [m.from, m.to]);
      if (!claim) { m.status = 'refused'; m.reason = 'Another task (a download, scan or rename) is using that series right now.'; m.fix = 'Try again when it has finished.'; continue; }
      try {
        const r = await renameSeriesFolder(m.id, m.to);
        if (r.ok) m.status = 'moved'; else { m.status = 'refused'; m.reason = r.reason; m.fix = (r as { fix?: string }).fix; }
      } catch (e) { m.status = 'refused'; m.reason = (e as Error).message; }
      finally { claim.release(); }
    }
  }

  // Gather every series of a library under one folder: <target>/<last segment of its current folder>. The source
  // folder (`MangaDex/`) falls away, the title folder stays. dryRun answers what would happen and touches nothing.
  app.post('/api/admin/libraries/:id/consolidate', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({ target: z.string().max(300), dryRun: z.boolean().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    if (!(await one('SELECT 1 FROM libraries WHERE id = $1', [id]))) return reply.code(404).send({ error: 'not_found' });
    const typed = b.data.target.trim();
    const stored = typed ? await storedFolders([typed]) : [];
    if (!stored) return reply.code(400).send({ error: 'bad_path', message: 'Use a folder path relative to your library root.' });
    const target = stored[0] ?? '';
    const mine = (await q<{ path: string }>(
      `SELECT path FROM library_paths WHERE library_id = $1 UNION SELECT path FROM libraries WHERE id = $1 AND path <> ''`, [id])).map((r) => r.path);
    const others = (await q<{ path: string }>(
      `SELECT path FROM library_paths WHERE library_id <> $1 UNION SELECT path FROM libraries WHERE id <> $1 AND path <> ''`, [id])).map((r) => r.path);
    const under = (f: string, p: string) => f === p || f.startsWith(`${p}/`);
    // A series keeps its library only if its new folder is still one of that library's: otherwise the next scan
    // would hand it to a different library.
    const stays = (dest: string) => id === 'lib' ? !others.some((p) => under(dest, p)) : mine.some((p) => under(dest, p));
    if (!stays(target || 'x') && target) {
      return reply.code(400).send({ error: 'outside_library', message: id === 'lib'
        ? 'That folder belongs to another library.' : 'Pick a folder inside this library (one of its folders, or below one).' });
    }

    const rows = await q<{ id: string; title: string; folder: string }>(
      `SELECT s.id, s.title, s.folder FROM lib_series s WHERE s.library_id = $1 AND ${visibleToAll('s')} ORDER BY s.folder`, [id]);
    const takenRows = await q<{ folder: string; id: string; title: string }>(`SELECT s.folder, s.id, s.title FROM lib_series s WHERE ${visibleToAll('s')}`);
    const taken = new Map(takenRows.map((r) => [r.folder, r.id]));
    const titleOf = new Map(takenRows.map((r) => [r.folder, r.title]));
    const claimedBy = new Map<string, string>();
    const claimedDest = new Set<string>();
    type Move = { id: string; title: string; from: string; to: string; status: 'planned' | 'same' | 'conflict' | 'outside' | 'moved' | 'refused'; reason?: string; fix?: string };
    const moves: Move[] = rows.map((r) => {
      const leaf = r.folder.slice(r.folder.lastIndexOf('/') + 1);
      const to = target ? `${target}/${leaf}` : leaf;
      const m: Move = { id: r.id, title: r.title, from: r.folder, to, status: 'planned' };
      if (to === r.folder) m.status = 'same';
      else if (!stays(to)) {
        m.status = 'outside';
        m.reason = `"${to}" is not inside one of this library's folders, so a later scan would hand the series to another library.`;
        m.fix = 'Pick a gather folder that is inside this library.';
      } else if (claimedDest.has(to.toLowerCase())) {
        m.status = 'conflict';
        m.reason = `Another series in this move ("${claimedBy.get(to.toLowerCase())}") also has the folder name "${leaf}", so both would land in "${to}".`;
        m.fix = 'Rename one of the two folders, then run the gather again.';
      } else if (taken.has(to) && taken.get(to) !== r.id) {
        m.status = 'conflict';
        m.reason = `"${to}" is already the folder of "${titleOf.get(to)}".`;
        m.fix = 'Rename one of the two folders, or merge the series, then run the gather again.';
      }
      if (m.status === 'planned') { claimedDest.add(to.toLowerCase()); claimedBy.set(to.toLowerCase(), r.title); }
      return m;
    });

    if (!b.data.dryRun) {
      for (const m of moves) {
        if (m.status !== 'planned') continue;
        const claim = claimSeriesWriter([m.id], [m.from, m.to]);
        if (!claim) { m.status = 'refused'; m.reason = 'Another task (a download, scan or rename) is using that series right now.'; m.fix = 'Try again when it has finished.'; continue; }
        try {
          const r = await renameSeriesFolder(m.id, m.to);
          if (r.ok) m.status = 'moved'; else { m.status = 'refused'; m.reason = r.reason; m.fix = (r as { fix?: string }).fix; }
        } catch (e) { m.status = 'refused'; m.reason = (e as Error).message; }
        finally { claim.release(); }
      }
      // The folder the series were gathered into is one of the library's folders from now on, so the list shows
      // where they went. Not for the default library (it has no list) and not when it already is one, or is
      // another library's own folder.
      const gathered = moves.some((m) => m.status === 'moved');
      if (gathered && id !== 'lib' && target && !mine.includes(target) && !others.includes(target)) {
        await q('INSERT INTO library_paths (library_id, path) VALUES ($1, $2) ON CONFLICT (path) DO NOTHING', [id, target]);
      }
      await logAudit('library.consolidate', {
        userId: userIdOf(req), detail: { id, target, moved: moves.filter((m) => m.status === 'moved').length }, req });
    }
    const count = (st: Move['status']) => moves.filter((m) => m.status === st).length;
    return {
      dryRun: !!b.data.dryRun, target,
      planned: count('planned'), moved: count('moved'), same: count('same'),
      problems: moves.filter((m) => ['conflict', 'outside', 'refused'].includes(m.status)),
      sample: moves.filter((m) => m.status === 'planned' || m.status === 'moved').slice(0, 5).map((m) => ({ from: m.from, to: m.to })),
    };
  });

  // Before folders are taken out of a library: move the series that live in them to <target>/<series folder name>,
  // so they are not handed to whichever library holds the old place. `folders` are the ones being removed, `keep`
  // the ones the library will still hold. dryRun answers what would happen and touches nothing.
  app.post('/api/admin/libraries/:id/relocate', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({
      folders: z.array(z.string().max(300)).min(1).max(LIBRARY_MAX_FOLDERS),
      keep: z.array(z.string().max(300)).max(LIBRARY_MAX_FOLDERS).optional(),
      target: z.string().min(1).max(300),
      dryRun: z.boolean().optional(),
    }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    if (id === 'lib') return reply.code(400).send({ error: 'bad_request', message: 'The default library has no folder list.' });
    if (!(await one('SELECT 1 FROM libraries WHERE id = $1', [id]))) return reply.code(404).send({ error: 'not_found' });
    const target = (await storedFolders([b.data.target]))?.[0];
    const leaving = await storedFolders(b.data.folders);
    const keep = b.data.keep?.length ? (await storedFolders(b.data.keep)) : [];
    if (!target || !leaving || !keep) return reply.code(400).send({ error: 'bad_path', message: 'Use a folder path relative to your library root.' });
    const under = (f: string, p: string) => f === p || f.startsWith(`${p}/`);
    // Not into a folder that is being removed, nor one the library keeps: that would not take them out.
    if (leaving.some((p) => under(target, p))) return reply.code(400).send({ error: 'bad_path', message: 'Pick a folder outside the ones you are removing.' });
    const all = await q<{ id: string; title: string; folder: string }>(
      `SELECT s.id, s.title, s.folder FROM lib_series s WHERE s.library_id = $1 AND ${visibleToAll('s')} ORDER BY s.folder`, [id]);
    const rows = all.filter((r) => leaving.some((p) => under(r.folder, p)) && !keep.some((p) => under(r.folder, p)));
    const moves = await planFolderMoves(rows, target);
    if (!b.data.dryRun) {
      await runFolderMoves(moves);
      await logAudit('library.relocate', {
        userId: userIdOf(req), detail: { id, target, moved: moves.filter((m) => m.status === 'moved').length }, req });
    }
    const count = (st: FolderMove['status']) => moves.filter((m) => m.status === st).length;
    return {
      dryRun: !!b.data.dryRun, target, total: moves.length,
      planned: count('planned'), moved: count('moved'),
      problems: moves.filter((m) => m.status === 'conflict' || m.status === 'refused'),
      sample: moves.filter((m) => m.status === 'planned' || m.status === 'moved').slice(0, 5).map((m) => ({ from: m.from, to: m.to })),
    };
  });
}
