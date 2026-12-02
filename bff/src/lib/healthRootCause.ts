// Root-cause grouping (2026-12-02, Health review C1).
//
// One outage used to read as hundreds of findings: with the extension engine not answering, every series that came from
// an extension was a red "can no longer update" row (373 of them on a copy without the engine), while the engine's own
// card -- the one thing to fix -- was amber and sorted below. The banner, the red dot and By series all named the
// symptom. Here, after every check has run, a finding that another card explains moves under that card:
//  - frozen series whose ONLY reason is the engine (lib/health.ts frozenSeries marks them, CAUSED_BY) go under the
//    Extension engine card, which turns `problem` and says how many series wait for it;
//  - sources failing only because the Cloudflare solver is down go under the solver card, likewise.
// The card they left keeps only what has another reason, and carries `rootCause` saying where the rest went. The moved
// rows are listed on the cause card for reference (`info`): one root cause is one finding, never 373.
// Pure: no database, no network -- runHealthChecks and recheckCheck call it on what the checks returned.
import type { HealthCheck, HealthItem } from './health';
import { ALL_ROWS, allRows, CAUSED_BY, hiddenPart, MAX_ITEMS, withAll } from './healthKit';
import { englishOf, joined, say, saidOf, saids, type Said } from './said';

/** The engine card's summary codes that mean "broken", not "off on purpose" or "answering". */
const ENGINE_BROKEN = new Set(['engine.notAnswering', 'engine.incompatible']);
/** Diagnoses that put a source's failure on the solver itself. */
const SOLVER_DIAGNOSES = new Set(['solver_down', 'solver_crash', 'solver_timeout']);
const FROZEN_SHOWN = 20;

const firstCode = (c: HealthCheck): string | undefined => c.summarySaid?.[0]?.code;
/** A line's English from its codes; the old English when a code is not in the registry. */
const reword = (said: Said[], fallback: string): string => englishOf(said) ?? fallback;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** A summary with one more part on the end, both fields. */
function withTail(c: HealthCheck, text: string): Pick<HealthCheck, 'summary' | 'summarySaid'> {
  const said = [...(c.summarySaid ?? [{ code: 'text', params: { text: c.summary } }]), saidOf(joined('dash', say('text', { text })))];
  return { summarySaid: said, summary: reword(said, `${c.summary} — ${text}`) };
}

/** The rows of a card moved under another, for reference there: the same row, greyed, without its actions. */
function asReference(i: HealthItem): HealthItem {
  const { actions: _a, key: _k, [CAUSED_BY]: _c, ...rest } = i;
  return { ...rest, info: true };
}

function foldEngine(checks: HealthCheck[]): HealthCheck[] {
  const fi = checks.findIndex((c) => c.id === 'frozen-series');
  const ei = checks.findIndex((c) => c.id === 'extension-engine');
  if (fi < 0 || ei < 0 || !ENGINE_BROKEN.has(firstCode(checks[ei]) ?? '')) return checks;
  const frozen = checks[fi];
  const engine = checks[ei];
  const all = allRows(frozen);
  const moved = all.filter((i) => !i.info && i[CAUSED_BY] === 'extension-engine');
  if (!moved.length) return checks;
  const movedSet = new Set(moved);
  const rest = all.filter((i) => !movedSet.has(i));
  const remaining = rest.filter((i) => !i.info).length;
  const n = moved.length;

  // The frozen card: only what the engine does not explain. Its first summary part is the count it no longer has.
  const said: Said[] = (frozen.summarySaid ?? []).map((s, idx) => {
    if (idx !== 0 || s.code !== 'frozen.live') return s;
    return remaining ? { ...s, params: { ...s.params, n: remaining } } : saidOf(say('frozen.none'));
  });
  const shown = [...rest].sort((a, b) => Number(!!a.info) - Number(!!b.info)).slice(0, FROZEN_SHOWN);
  // The covered rows (a dead primary with a live follower) are on the card but not in its full list: they stay.
  const allSet = new Set(all);
  const covered = frozen.items.filter((i) => !allSet.has(i));
  const noteSaid = (frozen.noteSaid ?? []).filter((s) => s.code !== 'hidden');
  const more = hiddenPart(rest.length - FROZEN_SHOWN);
  if (more) noteSaid.push(saidOf(more));
  const newFrozen = withAll({
    ...frozen,
    status: remaining ? frozen.status : 'ok',
    summarySaid: said,
    summary: reword(said, frozen.summary),
    ...(frozen.noteSaid ? { noteSaid, note: reword(noteSaid, frozen.note ?? '') } : {}),
    items: [...shown, ...covered],
    rootCause: {
      check: 'extension-engine',
      text: `${n} ${plural(n, 'series waits', 'series wait')} for the extension engine to answer again; ${plural(n, 'it is', 'they are')} listed on the Extension engine card.`,
    },
  }, rest);

  const line = `${n} ${plural(n, 'series', 'series')} can't get new chapters until it answers again`;
  const head: HealthItem = { title: 'Series waiting for the engine', ...detailLine(line), info: true };
  const listed = moved.slice(0, MAX_ITEMS).map(asReference);
  const newEngine: HealthCheck = {
    ...engine,
    // The cause of a series not updating is critical, as the series' own rows were (lib/health.ts SEVERITY).
    status: 'problem',
    ...withTail(engine, line),
    items: [...engine.items, head, ...listed],
  };
  const out = [...checks];
  out[fi] = newFrozen;
  out[ei] = newEngine;
  return out;
}

function detailLine(text: string): Pick<HealthItem, 'detail' | 'detailSaid'> {
  const p = say('text', { text });
  return { detail: p.text, detailSaid: saids([p]) };
}

/** Source health's summary, from the rows it keeps: the same codes and rules as lib/health.ts sourceTrouble. */
function sourcesSummary(items: HealthItem[]): Pick<HealthCheck, 'summary' | 'summarySaid'> {
  const affected = items.filter((i) => i.group === 'affected' && !i.info).length;
  const unused = items.filter((i) => i.group === 'unused' && !i.info).length;
  const live = items.filter((i) => !i.info).length;
  const ignored = items.filter((i) => i.ignored).length;
  const parts = [
    affected > 0 && say('sources.affected', { n: affected }),
    unused > 0 && joined('dot', say('sources.failingUnused', { n: unused })),
    !live && (items.some((i) => i.group === 'quiet') ? say('sources.unused') : say('sources.working')),
    ignored > 0 && joined('dot', say('ignored', { n: ignored })),
  ].filter((p): p is ReturnType<typeof say> => !!p);
  const said = saids(parts);
  return { summarySaid: said, summary: reword(said, '') };
}

function foldSolver(checks: HealthCheck[]): HealthCheck[] {
  const si = checks.findIndex((c) => c.id === 'sources');
  const vi = checks.findIndex((c) => c.id === 'solver');
  if (si < 0 || vi < 0 || firstCode(checks[vi]) !== 'solver.down') return checks;
  const sources = checks[si];
  const solver = checks[vi];
  const blaming = new Set(solver.items.map((i) => i.sourceId).filter((x): x is string => !!x));
  const moved = sources.items.filter((i) => !i.info && i.sourceId
    && (blaming.has(i.sourceId) || SOLVER_DIAGNOSES.has(i.diagnosis?.code ?? '')));
  if (!moved.length) return checks;
  const movedSet = new Set(moved);
  const keep = sources.items.filter((i) => !movedSet.has(i));
  const remaining = keep.filter((i) => !i.info).length;
  const n = moved.length;
  const newSources: HealthCheck = {
    ...sources,
    status: remaining ? sources.status : 'ok',
    ...sourcesSummary(keep),
    items: keep,
    rootCause: {
      check: 'solver',
      text: `${n} ${plural(n, 'source fails', 'sources fail')} only because the Cloudflare helper is down; ${plural(n, 'it is', 'they are')} listed on the Cloudflare helper card.`,
    },
  };
  delete newSources[ALL_ROWS];
  const names = moved.slice(0, 5).map((i) => i.title).join(', ') + (n > 5 ? ` and ${n - 5} more` : '');
  const line = `${n} ${plural(n, 'source waits', 'sources wait')} for it`;
  // The sources the solver card already names (solverBlaming) are its findings; the others are listed for reference.
  const extra = moved.filter((i) => !blaming.has(i.sourceId!)).map(asReference);
  const newSolver: HealthCheck = {
    ...solver,
    status: 'problem',
    ...withTail(solver, line),
    items: [...solver.items, { title: 'Sources waiting for the Cloudflare helper', ...detailLine(names), info: true }, ...extra],
  };
  const out = [...checks];
  out[si] = newSources;
  out[vi] = newSolver;
  return out;
}

/** Every card with what another card explains moved under that card. Returns a new list; the checks are not mutated. */
export function foldRootCauses(checks: HealthCheck[]): HealthCheck[] {
  return foldSolver(foldEngine(checks));
}
