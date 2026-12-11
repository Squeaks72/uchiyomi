// Western comics (fork): when to look for a wanted issue again.
//
// A new issue goes on sale on a Wednesday; GetComics and the Usenet groups usually carry it the same day or the next,
// Libgen and the Internet Archive days to weeks later. So the search is dense right after release and thins out as
// the issue ages -- an issue still missing after half a year is looked for monthly, never dropped:
//
//   released less than 2 days ago    every 6 hours
//   less than 2 weeks                 daily
//   less than 6 months                weekly
//   older (a back issue)              monthly
//
// A back issue someone just added to the wanted list is searched at once (attempts = 0), then on the same ladder by
// the date it was wanted. The new-post feeds (GetComics, the Internet Archive) are read every few minutes regardless
// and can find an issue between two of these searches. Pure: the clock is a parameter (test/comicsSchedule.test.ts).

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const LADDER: { under: number; every: number }[] = [
  { under: 2 * DAY, every: 6 * HOUR },
  { under: 14 * DAY, every: DAY },
  { under: 182 * DAY, every: 7 * DAY },
  { under: Infinity, every: 30 * DAY },
];

/** How long after a search the next one runs, for an issue released (or wanted, for a back issue) at `since`. */
export function retryEvery(since: Date, now: Date): number {
  const age = Math.max(0, now.getTime() - since.getTime());
  return LADDER.find((s) => age < s.under)!.every;
}

/** When to search next: now for a first search, else a step of the ladder after the last one. */
export function nextTry(since: Date, attempts: number, lastTry: Date | null, now: Date): Date {
  if (attempts <= 0 || !lastTry) return now;
  return new Date(lastTry.getTime() + retryEvery(since, now));
}

/**
 * The state an issue with a store date is in today: not out yet, or out and wanted. A day of grace is not given --
 * digital releases are on sale from midnight Eastern on the store date, and a search that finds nothing costs little.
 */
export function releasedBy(storeDate: string | null, now: Date): boolean {
  if (!storeDate) return false;
  const d = Date.parse(`${storeDate.slice(0, 10)}T05:00:00Z`);
  return Number.isFinite(d) && d <= now.getTime();
}

/** The Wednesday (New Comic Day) on or before `now`, as YYYY-MM-DD in UTC. */
export function comicDay(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const back = (d.getUTCDay() - 3 + 7) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}
