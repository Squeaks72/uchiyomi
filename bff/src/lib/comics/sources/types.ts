// Western comics (fork): what every release source hands the engine (lib/comics/index.ts).
import type { SourceName } from '../settings';

/** One release a source found: its name (what the scorer reads) and what the source needs to fetch it again. */
export interface Candidate {
  source: SourceName;
  /** Stable per source: a post id, an Archive identifier, an md5, an indexer guid. */
  key: string;
  title: string;
  size: number | null;
  /** The source's own handle on the release, stored with a pending grab. */
  ref: Record<string, unknown>;
}

/** A fetch either has the file now, or has handed it to a service that finishes later (SABnzbd). */
export type Fetched =
  | { kind: 'file'; file: string; name: string | null }
  | { kind: 'pending'; pending: Record<string, unknown>; note: string };

export interface Polled {
  state: 'waiting' | 'done' | 'failed';
  file?: string;
  name?: string | null;
  note?: string;
  /** A folder the service left behind that can go once the file is imported. */
  cleanup?: string;
}

export interface ReleaseSource {
  name: SourceName;
  label: string;
  search(text: string): Promise<Candidate[]>;
  /** Write the release to `file` (a new path) or hand it on. */
  fetch(c: Candidate, file: string): Promise<Fetched>;
  poll?(pending: Record<string, unknown>): Promise<Polled>;
  /** The newest posts, for the feed reader; sources without a feed leave it out. */
  latest?(): Promise<Candidate[]>;
}
