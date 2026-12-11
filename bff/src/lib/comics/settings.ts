// Western comics (fork): the feature's one settings row (comic_settings), read with its secrets opened for the
// server's own use, and shown to the admin with every secret reduced to "set / not set".
import { one, q } from '../db';
import { open, seal } from '../secretbox';

export const SOURCES = ['getcomics', 'usenet', 'libgen', 'archive'] as const;
export type SourceName = (typeof SOURCES)[number];

export interface ComicsConfig {
  enabled: boolean;
  metronUser: string | null;
  metronPass: string | null;
  comicvineKey: string | null;
  shelfmarkUrl: string | null;
  /** Shelfmark's SHELFMARK_API_KEY, for a Shelfmark that requires a login; sent as a Bearer token. */
  shelfmarkKey: string | null;
  prowlarrUrl: string | null;
  prowlarrKey: string | null;
  prowlarrIndexers: number[];
  sabUrl: string | null;
  sabKey: string | null;
  sabCategory: string;
  /** A folder inside this container whose comics are filed into the followed runs; null = none. */
  inboxDir: string | null;
  /** SABnzbd's folder as SABnzbd names it, and where that same folder is mounted in this container (null = same path). */
  sabPathFrom: string | null;
  sabPathTo: string | null;
  /** The sources in the order they are asked, the switched-off ones left out. */
  order: SourceName[];
  sourceOrder: SourceName[];
  sourcesOff: SourceName[];
  digestSentFor: string | null;
}

interface Row {
  enabled: boolean; metron_user: string | null; metron_pass_enc: string | null; comicvine_key_enc: string | null;
  shelfmark_url: string | null; shelfmark_key_enc: string | null; prowlarr_url: string | null; prowlarr_key_enc: string | null; prowlarr_indexers: number[];
  sab_url: string | null; sab_key_enc: string | null; sab_category: string; inbox_dir: string | null; sab_path_from: string | null; sab_path_to: string | null; source_order: string[]; sources_off: string[];
  digest_sent_for: string | null;
}

const opened = (s: string | null): string | null => (s ? open(s, 'comics') : null);
const known = (xs: string[]): SourceName[] => xs.filter((x): x is SourceName => (SOURCES as readonly string[]).includes(x));
const trimUrl = (u: string | null) => (u ? u.trim().replace(/\/+$/, '') || null : null);

export async function comicsConfig(): Promise<ComicsConfig> {
  const r = await one<Row>('SELECT * FROM comic_settings WHERE id = 1');
  const order = known(r?.source_order ?? [...SOURCES]);
  for (const s of SOURCES) if (!order.includes(s)) order.push(s);
  const off = known(r?.sources_off ?? []);
  return {
    enabled: !!r?.enabled,
    metronUser: r?.metron_user || null,
    metronPass: opened(r?.metron_pass_enc ?? null),
    comicvineKey: opened(r?.comicvine_key_enc ?? null),
    shelfmarkUrl: trimUrl(r?.shelfmark_url ?? null),
    shelfmarkKey: opened(r?.shelfmark_key_enc ?? null),
    prowlarrUrl: trimUrl(r?.prowlarr_url ?? null),
    prowlarrKey: opened(r?.prowlarr_key_enc ?? null),
    prowlarrIndexers: (r?.prowlarr_indexers ?? []).map(Number).filter(Number.isFinite),
    sabUrl: trimUrl(r?.sab_url ?? null),
    sabKey: opened(r?.sab_key_enc ?? null),
    sabCategory: r?.sab_category || 'comics',
    inboxDir: r?.inbox_dir?.trim() || null,
    sabPathFrom: r?.sab_path_from?.trim() || null,
    sabPathTo: r?.sab_path_to?.trim() || null,
    order: order.filter((s) => !off.includes(s)),
    sourceOrder: order,
    sourcesOff: off,
    digestSentFor: r?.digest_sent_for ?? null,
  };
}

/** Whether a source can run with this configuration: the public sites always, the services once they are set up. */
export function sourceReady(c: ComicsConfig, s: SourceName): boolean {
  if (s === 'libgen') return !!c.shelfmarkUrl;
  if (s === 'usenet') return !!(c.prowlarrUrl && c.prowlarrKey && c.sabUrl && c.sabKey);
  return true;
}

/** The settings as the admin sees them: every secret is a yes/no. */
export async function comicsSettingsView() {
  const c = await comicsConfig();
  return {
    enabled: c.enabled,
    metronUser: c.metronUser ?? '',
    hasMetronPassword: !!c.metronPass,
    hasComicvineKey: !!c.comicvineKey,
    shelfmarkUrl: c.shelfmarkUrl ?? '',
    hasShelfmarkKey: !!c.shelfmarkKey,
    prowlarrUrl: c.prowlarrUrl ?? '',
    hasProwlarrKey: !!c.prowlarrKey,
    prowlarrIndexers: c.prowlarrIndexers,
    sabUrl: c.sabUrl ?? '',
    hasSabKey: !!c.sabKey,
    sabCategory: c.sabCategory,
    inboxDir: c.inboxDir ?? '',
    sabPathFrom: c.sabPathFrom ?? '',
    sabPathTo: c.sabPathTo ?? '',
    sourceOrder: c.sourceOrder,
    sourcesOff: c.sourcesOff,
    ready: Object.fromEntries(SOURCES.map((s) => [s, sourceReady(c, s)])),
  };
}

export interface ComicsSettingsPatch {
  enabled?: boolean;
  metronUser?: string;
  metronPassword?: string;
  comicvineKey?: string;
  shelfmarkUrl?: string;
  shelfmarkKey?: string;
  prowlarrUrl?: string;
  prowlarrKey?: string;
  prowlarrIndexers?: number[];
  sabUrl?: string;
  sabKey?: string;
  sabCategory?: string;
  inboxDir?: string;
  sabPathFrom?: string;
  sabPathTo?: string;
  sourceOrder?: string[];
  sourcesOff?: string[];
}

/** Apply a patch. A secret given as '' is cleared; a secret left out is kept. */
export async function saveComicsSettings(p: ComicsSettingsPatch): Promise<void> {
  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  const secret = (v: string) => (v.trim() ? seal(v.trim(), 'comics') : null);
  if (p.enabled !== undefined) set('enabled', p.enabled);
  if (p.metronUser !== undefined) set('metron_user', p.metronUser.trim() || null);
  if (p.metronPassword !== undefined) set('metron_pass_enc', secret(p.metronPassword));
  if (p.comicvineKey !== undefined) set('comicvine_key_enc', secret(p.comicvineKey));
  if (p.shelfmarkUrl !== undefined) set('shelfmark_url', trimUrl(p.shelfmarkUrl));
  if (p.shelfmarkKey !== undefined) set('shelfmark_key_enc', secret(p.shelfmarkKey));
  if (p.prowlarrUrl !== undefined) set('prowlarr_url', trimUrl(p.prowlarrUrl));
  if (p.prowlarrKey !== undefined) set('prowlarr_key_enc', secret(p.prowlarrKey));
  if (p.prowlarrIndexers !== undefined) set('prowlarr_indexers', p.prowlarrIndexers.filter(Number.isInteger));
  if (p.sabUrl !== undefined) set('sab_url', trimUrl(p.sabUrl));
  if (p.sabKey !== undefined) set('sab_key_enc', secret(p.sabKey));
  if (p.sabCategory !== undefined) set('sab_category', p.sabCategory.trim() || 'comics');
  if (p.sabPathFrom !== undefined) set('sab_path_from', p.sabPathFrom.trim().replace(/\/+$/, '') || null);
  if (p.sabPathTo !== undefined) set('sab_path_to', p.sabPathTo.trim().replace(/\/+$/, '') || null);
  if (p.inboxDir !== undefined) set('inbox_dir', p.inboxDir.trim() || null);
  if (p.sourceOrder !== undefined) set('source_order', known(p.sourceOrder));
  if (p.sourcesOff !== undefined) set('sources_off', known(p.sourcesOff));
  if (!sets.length) return;
  await q(`UPDATE comic_settings SET ${sets.join(', ')}, updated_at = now() WHERE id = 1`, vals);
}

export async function markDigestSent(day: string): Promise<void> {
  await q('UPDATE comic_settings SET digest_sent_for = $1 WHERE id = 1', [day]);
}
