// Western comics (fork, lib/comics): the tables behind following a comic run issue by issue.
//
//   comic_settings  one row: the feature switch, the metadata accounts (Metron, ComicVine), the services a release
//                   is fetched through (Shelfmark for Libgen, Prowlarr + SABnzbd for Usenet), the source order.
//                   Secrets are sealed (lib/secretbox, purpose `comics`) and never answered back.
//   comic_series    a lib_series followed as a comic run: its names, the year it began, where its issue list comes
//                   from (Metron / ComicVine ids, or none: the next number after the held ones), what to want.
//   comic_issues    one row per issue of a followed run: its store date, its state (upcoming -> wanted -> found ->
//                   held, or skipped), the search ladder's bookkeeping (lib/comics/schedule.ts), the last grab.
//   comic_grabs     every release tried for an issue, kept for the issue's history ("found on GetComics, imported").
//   comic_feed_seen the new-post feeds' items already read (GetComics, the Internet Archive), so each is matched once.
// All additive with defaults: an older build boots on this schema and never names these tables.
export const COMICS_DDL = `
-- Western comics (2026-12-11, fork; lib/comics).
CREATE TABLE IF NOT EXISTS comic_settings (
  id                 integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled            boolean NOT NULL DEFAULT false,
  metron_user        text,
  metron_pass_enc    text,
  comicvine_key_enc  text,
  shelfmark_url      text,
  shelfmark_key_enc  text,
  prowlarr_url       text,
  prowlarr_key_enc   text,
  prowlarr_indexers  integer[] NOT NULL DEFAULT '{}',
  sab_url            text,
  sab_key_enc        text,
  sab_category       text NOT NULL DEFAULT 'comics',
  source_order       text[] NOT NULL DEFAULT '{getcomics,usenet,libgen,archive}',
  sources_off        text[] NOT NULL DEFAULT '{}',
  digest_sent_for    text,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
INSERT INTO comic_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
ALTER TABLE comic_settings ADD COLUMN IF NOT EXISTS shelfmark_key_enc text;
ALTER TABLE comic_settings ADD COLUMN IF NOT EXISTS inbox_dir text;
ALTER TABLE comic_settings ADD COLUMN IF NOT EXISTS sab_path_from text;
ALTER TABLE comic_settings ADD COLUMN IF NOT EXISTS sab_path_to text;
CREATE TABLE IF NOT EXISTS comic_series (
  series_id     text PRIMARY KEY REFERENCES lib_series(id) ON DELETE CASCADE,
  names         text[] NOT NULL DEFAULT '{}',
  run_year      integer,
  publisher     text,
  metron_id     integer,
  cv_id         integer,
  want          text NOT NULL DEFAULT 'new',
  auto_fetch    boolean NOT NULL DEFAULT true,
  cover_url     text,
  refreshed_at  timestamptz,
  refresh_note  text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE comic_series ADD COLUMN IF NOT EXISTS meta_at timestamptz;
CREATE TABLE IF NOT EXISTS comic_issues (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id     text NOT NULL REFERENCES comic_series(series_id) ON DELETE CASCADE,
  number        text NOT NULL,
  sort_number   double precision,
  title         text,
  store_date    date,
  foc_date      date,
  cover_url     text,
  metron_id     integer,
  cv_id         integer,
  state         text NOT NULL DEFAULT 'upcoming',
  wanted_since  timestamptz,
  attempts      integer NOT NULL DEFAULT 0,
  last_try      timestamptz,
  next_try      timestamptz,
  last_note     text,
  pending       jsonb,
  book_id       text,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series_id, number)
);
CREATE INDEX IF NOT EXISTS comic_issues_due ON comic_issues (next_try) WHERE state = 'wanted';
CREATE INDEX IF NOT EXISTS comic_issues_store ON comic_issues (store_date);
CREATE TABLE IF NOT EXISTS comic_grabs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id   uuid REFERENCES comic_issues(id) ON DELETE CASCADE,
  source     text NOT NULL,
  title      text NOT NULL,
  score      integer,
  outcome    text NOT NULL,
  note       text,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comic_grabs_issue ON comic_grabs (issue_id, at DESC);
CREATE TABLE IF NOT EXISTS comic_feed_seen (
  source   text NOT NULL,
  item     text NOT NULL,
  seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, item)
);
`;
