'use client';
import { ComicRunBar } from '@/components/ComicRun';
import { publicServerURL } from '@/lib/native';
import { ScrollRail, CARD_RAIL } from '@/components/ScrollRail';
import { Children, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { HeroArt } from '@/components/MosaicArt';
import { useArtUnderChrome } from '@/lib/overArt';
import { useReduceEffects } from '@/lib/effects';
import { useSearchParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HOME_KEYS } from '@/lib/homeQueries';
import { api, img,getCurrentUser } from '@/lib/api';
import { useLibraries } from '@/components/AdultToggle';
import { Book, EditionRow, Ghost, Listing, Page, Series, VersionBlock, VersionCopy, Versions } from '@/lib/types';
import { bookCountText, chapterLabel, chapterName, isVolumeName, languageName, relativeTime } from '@/lib/format';
import { listDownloads, deleteDownload, noteOfflineProgress, listSeriesDownloads, type OfflineChapter } from '@/lib/downloads';
import { queueOfflineChapters, useOfflineJobs } from '@/lib/offlineJobs';
import { OfflineSelectionSheet } from '@/components/OfflineSelectionSheet';
import { offlineSavedCount } from '@/components/OfflineJobProgress';
import { applyCover, clearCover } from '@/lib/theme';
import { Img, Backdrop, SectionTitle, useWideViewport } from '@/components/ui';
import { SeriesCard } from '@/components/cards';
import { useToast } from '@/components/Toast';
import { ChapterNamesDialog } from '@/components/ChapterNamesDialog';
import { ConfirmDialog, Modal, actionFailure, listActionFailure, msgOf } from '@/components/ConfirmDialog';
import { BlockGroupsDialog } from '@/components/BlockGroupsDialog';
import { MoveToLibrary } from '@/components/MoveToLibrary';
import { moveSeriesToLibrary } from '@/lib/moveLibrary';
import { requestFailure } from '@/lib/refusals';
import { SeriesPrivacyControls } from '@/components/SeriesPrivacyControls';
import { seedMeta, metaBody } from '@/lib/seriesMeta';
import { GenreTagInput } from '@/components/GenreTagInput';
import { useAuth, canDownload } from '@/lib/auth';
import { IcChevronLeft, IcChevronRight, IcDownload, IcCloudDownload, IcCheck, IcTrash, IcHourglass, IcGrid, IcRows, IcComment, IcStar, IcHeart, IcMore } from '@/components/icons';
import { commentsLine, seriesTalkKey, talkWantedOf, type ChapterTalkCount } from '@/lib/comments';
import { ChapterTalkSheet } from '@/components/ChapterTalk';
import { AuthorLinks } from '@/components/AuthorLinks';
import { t as tr } from '@/lib/i18n';
import { seriesLikelyOngoing, seriesOngoing, statusText } from '@/lib/activity';
import { deletedText, selectedText, skippedBookmarkedText, skippedNotOursText } from '@/lib/counted';
import { unlistedWarning } from '@/lib/sourceLeftovers';
import { reasonText, type Said } from '@/lib/said';
import { FindMissingDialog } from '@/components/FindMissingDialog';
import { normGroup } from '@/lib/scanlators';
import { GHOST_CAP, mergeRows, whyLabel, runLabel, chunkNumbers, countsAsBehind, MARK_CHUNK, heldBy, lastOf, wholesHeld, prunedWords, isIgnoredVersion, ignoredWhy, deliberatelyDeleted, ghostOfDeleted, withoutBlockedDeleted, fetchPlan, type Row } from '@/lib/chapterRows';
import { chParam, landingNumber } from '@/lib/healthLinks';
import { handUndoOf } from '@/lib/undo';
import { useUndoNotice } from '@/components/UndoRun';
import { effectsReduced } from '@/lib/effects';
import { CHAPTER_PAGE, clampPage, numberingSpan, pageCount, pageLabel, pageOf, pageSizeFor, pageSlice, rowNumbers } from '@/lib/chapterPages';
import { setVolumeView, volumeViewOn } from '@/lib/volumes';
import { VolumeList, volumesQuery } from '@/components/VolumeList';
import { openRuns, showAllChaptersOn } from '@/lib/showAllChapters';
import { chapterOrderAsc, chapterOrderChosen, nothingRead, seriesChapterAsc } from '@/lib/chapterOrder';
import { hideReadOn, setHideReadOn } from '@/lib/hideRead';
import { applyChange, markBooks } from '@/lib/liveUpdates';
import { buttonsClass, compactChaptersOn, dotHide, rowClass, thumbHide } from '@/lib/compactChapters';
import { CHAPTER_COL_MIN, CHAPTER_COL_STRETCH, chapterColumnWidth, rowChrome } from '@/lib/chapterColumns';
import { resetTextWidth, textWidth } from '@/lib/textWidth';
import { chapterRowsClass, chapterViewOn, setChapterView, type ChapterView } from '@/lib/chapterView';
import { OtherTitles } from '@/components/OtherTitles';
import { PhoneHeroCover } from '@/components/PhoneHeroCover';
import { HeroTitle } from '@/components/HeroTitle';
import { useTitleArtPolling } from '@/lib/useTitleArtPolling';
import { Segmented } from '@/components/settings';
import { useChapterStars } from '@/lib/chapterStars';
import { seriesBooksQuery, seriesQuery } from '@/lib/seriesPrefetch';
import { useSeriesFirstScreen } from '@/lib/seriesFirstScreen';
import { fetchAllBooks } from '@/lib/seriesBooks';
import { fetchingToast } from '@/lib/jobs';
import { ALL_GROUPS, copySourceId, groupsOfRow, matchesGroup } from '@/lib/groupFilter';
import { copiesForGroup, copiesOf, endorsedOrigin, endorsedSourceTag, pickFor, sheetCopies, type ChapterCopy } from '@/lib/chapterCopies';
import { IgnoredTag } from '@/components/CopyTags';
import { chapterNumberMatcher } from '@/lib/chapterNumberFilter';
import { SourcesSheet, useCheckNow, useSeriesGroups } from '@/components/SourcesSheet';
import { ColorToggle, ReadFromPicker, useKept } from '@/components/KeptVersions';
import { SourcesExplainer } from '@/components/SourcesExplainer';
import { SupplyLine } from '@/components/SupplyLine';
import { ChapterFilterSheet } from '@/components/ChapterFilterSheet';
import { ChapterVersionsSheet } from '@/components/ChapterVersionsSheet';
import { PanelReview } from '@/components/PanelReview';
import { PreviewReader } from '@/components/PreviewReader';
import { CullSourcesDialog } from '@/components/CullSourcesDialog';
import { foreignSources, type CullPlan } from '@/lib/cullPlan';
import { HiddenChaptersDialog } from '@/components/HiddenChapters';
import { RemovedChaptersDialog } from '@/components/RemovedChapters';
import { CoverPickerSheet } from '@/components/CoverPickerSheet';
import { DeviceCover } from '@/components/DeviceCover';
import { useOfflineStatus } from '@/lib/useOfflineStatus';
import { savedChapterBook } from '@/lib/savedChapterBook';
import { DeviceFilter } from '@/components/DeviceFilter';
import { GroupAvatar } from '@/components/GroupAvatar';
import { CopyRows, GroupTag, PageCount, SourceTag } from '@/components/ChapterRowParts';
import { supplyLine } from '@/lib/supplyLine';
import { isDesktop } from '@/lib/desktop';
import { deviceReaderHref, deviceSeries, type DeviceSeries } from '@/lib/deviceLibrary';
import { deviceLibraryHref } from '@/lib/libraryView';
import { deviceDownloadChoice, seriesDeviceFilter } from '@/lib/seriesDeviceFilter';
import { useContextMenu, type MenuItem } from '@/components/ContextMenu';
import { useLayer, useLayers } from '@/lib/layers';
import { kickDownloads, useServerDownloads } from '@/lib/useServerDownloads';
import { SeriesServerDownloads } from '@/components/SeriesServerDownloads';
import { TranslateAheadBand, TranslateAheadDialog, useTranslateAhead } from '@/components/TranslateAhead';
import { nextUnread } from '@/lib/readerTranslate';
import { useArchiveEnqueue } from '@/components/ArchiveQueue';
import { listingArchiveLine, archiveWhy } from '@/lib/archive';
import { NumberingNotice } from '@/components/NumberingNotice';
import { LanguageNotice } from '@/components/LanguageNotice';
import { NumberingSheet } from '@/components/NumberingSheet';
import type { PlanMode } from '@/lib/numbering';
import { AddSeriesDialog } from '@/components/AddSeriesDialog';
import { editionChipLabels } from '@/lib/editions';
import { continueChoice, continueWithPick, continueText, inReadingOrder, readCountText } from '@/lib/continueLabel';
import { radarText } from '@/lib/radar';
import { catchUpText } from '@/lib/readingTime';
import { offlineKeyShown, seriesActionGroups, type SeriesActionId } from '@/lib/seriesActions';
import { RatingsPanel, useSeriesRating } from '@/components/RatingsPanel';
import { ContinueBar, ContinueButton, ReadProgress, useOutOfView } from '@/components/ContinueBar';
import { FollowButton, FollowKey } from '@/components/Follow';
import { useNativeSidebar } from '@/lib/nativeLayout';
import { IcListAdd, MoreKey, SeriesKey, SeriesMoreSheet, moreMenuItems } from '@/components/SeriesKeys';
import { SeriesEditor, copyPath, type EditTab } from '@/components/SeriesEditor';
import { WhenNear } from '@/components/WhenNear';
import { RelatedRail } from '@/components/RelatedRail';
import { FindSimilar } from '@/components/FindSimilar';
import { safeColor } from '@/lib/safeColor';

/** "Marking 3 chapters read…", counted: the busy half of Mark read's one card. */
const markingText = (n: number) => (n === 1 ? tr('Marking 1 chapter read…') : tr('Marking {n} chapters read…', { n }));

// The one field style the page's own small dialogs share (Add to collection, Edit chapter).
const fld = 'w-full rounded-lg border border-ink-700 bg-ink-900/60 px-3 py-2 text-sm text-fog-100 outline-hidden transition focus:border-accent/60';

interface CollectionRow { id: string; name: string; accent: string | null; item_count: number; contains?: boolean }

/** The server lists only this account's hand-picked lists, with membership checked for the visible series. */
function CollectionSheet({ seriesId, onClose }: { seriesId: string; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const queryKey = ['collections', 'membership', seriesId];
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['collections', 'membership', seriesId],
    queryFn: () => api<{ content: CollectionRow[] }>(`/api/collections?seriesId=${encodeURIComponent(seriesId)}`) });
  const changed = (c: CollectionRow, contains: boolean) => {
    qc.setQueryData<{ content: CollectionRow[] }>(queryKey, (old) => ({ content: (old?.content ?? []).map((row) => row.id === c.id
      ? { ...row, contains, item_count: Math.max(0, Number(row.item_count) + (contains ? 1 : -1)) } : row) }));
    void applyChange(qc, { kind: 'collections', collectionId: c.id, seriesId });
    toast(tr(contains ? 'Added to “{name}”' : 'Removed from “{name}”', { name: `\u2068${c.name}\u2069` }), 'success');
  };
  const saveMembership = async (c: CollectionRow, contains: boolean) => {
    await api(contains ? `/api/collections/${c.id}/items` : `/api/collections/${c.id}/items/${encodeURIComponent(seriesId)}`,
      contains ? { json: { seriesId } } : { method: 'DELETE' });
    changed(c, contains);
  };
  const toggle = async (c: CollectionRow) => {
    // Claim synchronously: two taps before React paints must not issue competing writes.
    if (inFlight.current || typeof c.contains !== 'boolean') return;
    inFlight.current = true; setSaving(true);
    try { await saveMembership(c, !c.contains); }
    catch (error) { toast(listActionFailure(error, tr('Could not change this series’s list membership.')), 'error'); }
    finally { inFlight.current = false; setSaving(false); }
  };
  const createAndAdd = async () => {
    const n = name.trim();
    if (!n || inFlight.current) return;
    inFlight.current = true; setSaving(true);
    try {
      const c = await api<CollectionRow>('/api/collections', { json: { name: n } });
      qc.setQueryData<{ content: CollectionRow[] }>(queryKey, (old) => ({ content: [...(old?.content ?? []), { ...c, contains: false }] }));
      setName('');
      // If adding fails, keep the newly created empty list visible and retryable.
      try { await saveMembership(c, true); } catch (error) { toast(listActionFailure(error, tr('The list was created, but this series could not be added.')), 'error'); }
    } catch { toast(tr('Could not create the list'), 'error'); }
    finally { inFlight.current = false; setSaving(false); }
  };
  return (
    <Modal title={tr('Add to list')} onClose={onClose} fieldFocus={false}>
      <p className="mb-3 text-xs text-fog-400">{tr('Tick a list to add this series; untick it to remove it.')}</p>
      {isLoading ? <div className="skeleton h-24 rounded-xl" /> : isError ? (
        <div className="py-3 text-sm text-fog-400">{tr('Could not load lists')}
          <button type="button" className="chip ms-2" onClick={() => void refetch()}>{tr('Try again')}</button>
        </div>
      ) : (
        <div data-lenis-prevent className="max-h-64 space-y-1.5 overflow-y-auto">
          {(data?.content ?? []).map((c) => (
            <button key={c.id} type="button" role="checkbox" aria-checked={c.contains === true} disabled={saving || typeof c.contains !== 'boolean'}
              data-list-membership={c.id} onClick={() => void toggle(c)}
              className="flex w-full items-center gap-2.5 rounded-xl border border-ink-700 px-3 py-2.5 text-start transition hover:border-accent/50 disabled:opacity-50">
              <span aria-hidden className="h-4 w-1.5 shrink-0 rounded-full" style={{ background: safeColor(c.accent, 'rgb(var(--accent))') }} />
              <span className="min-w-0 truncate text-sm text-fog-100">{c.name}</span>
              <span className="ms-auto shrink-0 text-xs text-fog-500">{c.item_count}</span>
              <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded border ${c.contains ? 'border-accent bg-accent-soft text-accent' : 'border-ink-600'}`}>
                {c.contains && <IcCheck width={13} height={13} />}
              </span>
            </button>
          ))}
          {!(data?.content ?? []).length && <p className="py-2 text-center text-xs text-fog-500">{tr('No lists yet — create one below.')}</p>}
        </div>
      )}
      <div className="mt-3 flex gap-2 border-t border-ink-800 pt-3">
        <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && createAndAdd()}
          maxLength={120} disabled={saving} aria-label={tr('New list…')} placeholder={tr('New list…')} className={`${fld} flex-1`} />
        <button type="button" onClick={() => void createAndAdd()} disabled={!name.trim() || saving} className="btn-accent px-3 text-xs disabled:opacity-50">{tr('Create')}</button>
      </div>
      <div className="mt-3 flex justify-end"><button type="button" className="btn-ghost px-3 py-2 text-sm" onClick={onClose}>{tr('Done')}</button></div>
    </Modal>
  );
}

/**
 * Correct one chapter's number or title.
 *
 * Numbers come from the filename via the first number found in it, so "Vol 2 Ch 5.cbz" reads as chapter 2:
 * it sorts between 1 and 3, and 2 is what gets reported to a connected tracker. This is the escape hatch.
 * The affected-users warning matters because renumbering a chapter someone has finished changes the number
 * their AniList account gets told.
 */
/**
 * Rename the folder a series lives in, on disk.
 *
 * The backend refuses unless EVERY root the series occupies is writable, because a series routinely spans
 * the read library and the downloads folder, and renaming only the writable half leaves the old name live
 * under the other one -- which the next scan re-reads as a second series, with half of everyone's progress
 * stranded on it. The refusal carries both a reason and the exact fix (usually a PUID), so this shows what
 * the server said rather than a generic failure: "could not rename" would hide the one useful sentence.
 */
function RenameFolderModal({ id, folder, title, onClose, onSaved }: {
  id: string; folder: string; title: string; onClose: () => void; onSaved: () => void;
}) {
  const [next, setNext] = useState(folder);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ message?: string; fix?: string } | null>(null);
  const toast = useToast();

  const save = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      await api(`/api/admin/series/${id}/rename-folder`, { method: 'POST', json: { folder: next.trim() } });
      toast(tr('Folder renamed'), 'success');
      onSaved();
      onClose();
    } catch (e: any) {
      let shown = false;
      try {
        const b = JSON.parse(e?.body || '{}');
        if (b.message || b.fix) { setRefusal({ message: b.message, fix: b.fix }); shown = true; }
      } catch {}
      if (!shown) toast(msgOf(e, tr('Could not rename the folder')), 'error');
    }
    setBusy(false);
  };

  const changed = next.trim() !== folder.trim() && next.trim().length > 0;
  const [currentlyBefore, currentlyAfter] = tr('Currently: {folder}').split('{folder}');

  return (
    <Modal title={tr('Rename the folder for “{title}”', { title: `⁨${title}⁩` })} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-xs text-fog-500">
          {tr('This renames the folder on disk. Chapters and everyone’s reading progress stay as they are.')}
        </p>
        <label className="block">
          <span className="mb-1 block text-xs text-fog-500">{tr('Folder, relative to your library root')}</span>
          <input
            value={next}
            onChange={(e) => setNext(e.target.value)}
            spellCheck={false}
            className="w-full rounded-lg border border-ink-700 bg-ink-900/60 px-3 py-2 font-mono text-sm text-fog-100 outline-hidden focus-visible:outline-accent focus-visible:outline-offset-0 focus:border-accent/60"
          />
        </label>
        {/* One sentence split around the folder, which is set in mono: `tr('Currently')` glued to it read
            "Currentlymanga/Solo Leveling" in every language. */}
        <p className="text-xs text-fog-600">{currentlyBefore}<span dir="ltr" className="font-mono">{folder}</span>{currentlyAfter}</p>

        {refusal && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
            <p>{refusal.message}</p>
            {refusal.fix && <p className="mt-1 text-amber-300/90">{refusal.fix}</p>}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="chip text-xs">{tr('Cancel')}</button>
          <button onClick={save} disabled={busy || !changed} className="btn-accent px-4 py-2 text-sm disabled:opacity-50">
            {busy ? tr('Renaming…') : tr('Rename folder')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ChapterEditModal({ book, onClose, onSaved }: { book: Book; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [number, setNumber] = useState(String(book.number ?? ''));
  const [title, setTitle] = useState(book.metadata?.title || book.name || '');
  const [busy, setBusy] = useState(false);
  const completed = !!book.readProgress?.completed;

  const save = async (reset = false) => {
    const n = reset ? null : Number(number);
    if (!reset && !Number.isFinite(n)) { toast(tr('Chapter number must be a number'), 'error'); return; }
    setBusy(true);
    try {
      const r = await api<{ affectedUsers: number }>(`/api/admin/books/${book.id}/meta`, {
        method: 'PUT',
        json: reset ? { number: null, title: null } : { number: n, title },
      });
      toast(r.affectedUsers > 1 ? tr('Saved. {n} readers had finished this chapter.', { n: r.affectedUsers })
        : r.affectedUsers === 1 ? tr('Saved. 1 reader had finished this chapter.') : tr('Saved'), 'success');
      onSaved();
      onClose();
    } catch (e) { toast(msgOf(e, tr('Could not save')), 'error'); }
    setBusy(false);
  };

  return (
    // The shared Modal (UI refresh), as Add to list: Escape, focus in and back, and clear of a phone's nav bar.
    <Modal title={tr('Edit chapter')} onClose={onClose}>
      <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-fog-500">{tr('Chapter number')}</label>
      <input value={number} onChange={(e) => setNumber(e.target.value)} inputMode="decimal" className={fld} />
      <label className="mb-1 mt-3 block text-xs font-semibold uppercase tracking-wider text-fog-500">{tr('Title')}</label>
      <input value={title} onChange={(e) => setTitle(e.target.value)} className={fld} />
      {completed && (
        <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs leading-relaxed text-amber-200">
          {tr('You have finished this chapter. Changing its number changes what gets reported to a connected tracker. Progress never moves backwards on its own: if the new number is lower, the tracker keeps the higher one until an admin imports your list again under Admin → Import (From your tracker).')}
        </p>
      )}
      <div className="mt-4 flex gap-2">
        <button onClick={() => save(true)} disabled={busy} className="btn-ghost flex-1 py-2 text-sm disabled:opacity-50">{tr('Reset to file')}</button>
        <button onClick={() => save()} disabled={busy} className="btn-accent flex-1 py-2 text-sm disabled:opacity-50">{tr('Save')}</button>
      </div>
    </Modal>
  );
}

/**
 * The muted caption under a chapter's label: who translated it, `via {source}` when the copy came from a
 * source other than the series' own, and `{n} versions` when the number has more than one copy on offer.
 * Plain text, one line, truncating -- the bordered pills this replaces put three boxes of text on every row,
 * which at 390 px was more chrome than chapter. `Deleted from the server` stays a small tag before it: a
 * tombstone is a state, not a caption (and since v0.55.7 its words wrap rather than being cut; see below).
 *
 * ⚠️ `{n} versions` is TEXT, never a button. This caption sits inside the row's opener, which is itself a
 * <button>, and a button inside a button is invalid DOM that browsers un-nest unpredictably (the v0.33 strip
 * sat OUTSIDE the opener for exactly this reason). The copies open from ⋯ → Versions on a chapter row, and
 * from the row tap on a ghost row.
 */
function RowCaption({ group, via, versions, tone = 'text-fog-500', pruned, lead, missing, talk }: {
  group?: string | null;
  /**
   * v0.87.0: the chapter's talk, while the household has any (lib/comments.ts): its two most used reactions with how many
   * reacted ("😂🔥 3"), and how many comments ("💬 2"). Absent, or a chapter nobody talked about, draws nothing.
   */
  talk?: ChapterTalkCount | null;
  via?: string | null;
  versions?: number;
  tone?: string;
  /** A tombstone's tag, in its words, whole and short (lib/chapterRows.ts prunedWords); null for a chapter with its file. */
  pruned?: { full: string; short: string } | null;
  /**
   * A first part before the group: a ghost's reason ("not here yet", "waiting for Asura Scans · 2 days left"). `full`
   * is the sentence a short reason stands for ("another split" for "another split of a chapter you have"): the title
   * and what a screen reader says, where the short form is what fits beside the group and the source.
   */
  lead?: { text: string; amber?: boolean; full?: string } | null;
  /**
   * How many pages the saved file holds a placeholder for (`Book.missingPages`, v0.40.0). A chip like the
   * tombstone's, amber because it is news that clears itself: the sweep refills the holes and the server
   * drops the column when the last one lands. Zero or absent draws nothing.
   */
  missing?: number;
}) {
  const parts: ReactNode[] = [];
  const short = missing && missing > 0 ? (missing === 1 ? tr('1 page missing') : tr('{n} pages missing', { n: missing })) : null;
  // The same caption as plain text, for `title`: at the owner's desktop width a cell is 287 px and the
  // caption beside the thumb, the date and the two buttons gets ≈90, so "Reaper Scans · 2 versions" is an
  // ellipsis there and a hover is how the rest is read.
  const plain: string[] = [];
  if (lead) {
    parts.push(
      <span key="lead" className={lead.amber ? 'text-amber-300' : ''}>
        {lead.full ? <><span aria-hidden="true">{lead.text}</span><span className="sr-only">{lead.full}</span></> : lead.text}
      </span>,
    );
    plain.push(lead.full ?? lead.text);
  }
  // The avatar is an atomic inline BESIDE the name, not a flex box AROUND it: Chrome does not put an
  // ellipsis inside an inline-flex it has to cut, so a name wrapped with its avatar was clipped mid-letter
  // in the 250 px desktop grid cells ("Asura Sc") while a plain-text part ended in "…".
  if (group) { parts.push(<span key="g"><GroupAvatar name={group} size={14} className="me-1 align-text-bottom" />{group}</span>); plain.push(group); }
  if (via) { const t = tr('via {source}', { source: via }); parts.push(<span key="via">{t}</span>); plain.push(t); }
  if (versions && versions >= 2) { const t = tr('{n} versions', { n: versions }); parts.push(<span key="v">{t}</span>); plain.push(t); }
  if (talk && talk.reactions > 0) {
    const t = talk.reactions === 1 ? tr('1 reaction') : tr('{n} reactions', { n: talk.reactions });
    parts.push(<span key="r" data-row-reactions><span aria-hidden>{talk.top.join('')} {talk.reactions}</span><span className="sr-only">{t}</span></span>);
    plain.push(t);
  }
  if (talk && talk.comments > 0) {
    const t = commentsLine(talk.comments);
    parts.push(<span key="c" data-row-comments><span aria-hidden><IcComment width={11} height={11} className="me-0.5 inline align-[-1px]" />{talk.comments}</span><span className="sr-only">{t}</span></span>);
    plain.push(t);
  }
  if (!parts.length && !pruned && !short) return null;
  const title = [...(pruned ? [pruned.full] : []), ...(short ? [short] : []), ...plain].join(' · ');
  if (pruned) {
    const caption = parts.map((n, i) => (
      <span key={i}>
        {i > 0 && <span aria-hidden className="text-ink-600"> · </span>}
        {n}
      </span>
    ));
    return (
      // A tombstone's words are read whole, wherever the row is (v0.55.7). As a chip in the one truncating line below,
      // "File no longer on disk" came out "File no lo…" in the three-column grid at 1280, where a row with a full
      // date leaves this caption 51-68 px. So the words are a tag of their own: the sentence below lg, a word or two
      // in the grid (prunedWords says why) with the sentence as the title and for a screen reader, and it takes the
      // line's width and wraps inside it when even that does not fit -- squared, as the chapter sheet's tags are, so
      // a second line reads as one box. The group's caption follows, on the same line when both fit, and ends in an
      // ellipsis as before (one shrinking part, never a row of shrink-0 ones that would run under the date).
      <div className={`mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs ${tone}`} title={title}>
        {/* Shown even when a copy is saved on this device -- it is still gone from the server, and "yours is the
            last one" is exactly what somebody wants to know before clearing downloads. One wording for every
            tombstone the server deleted: the same mark is left by an admin's Delete from server as by the scheduled
            cleanup, and the row cannot tell which, so "to free space" blamed a job that is off on most installs. A
            file Rescan everything found gone from a library built by hand has words of its own (prunedLabel,
            v0.55.4): nothing deleted it. */}
        <span data-tombstone className="max-w-full break-words rounded-[4px] border border-ink-700 px-1 text-xs leading-4 text-fog-600">
          <span aria-hidden="true" className="lg:hidden">{pruned.full}</span>
          <span aria-hidden="true" className="hidden lg:inline">{pruned.short}</span>
          <span className="sr-only">{pruned.full}</span>
        </span>
        {short && <span className="max-w-full truncate rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 text-xs leading-4 text-amber-300">{short}</span>}
        {parts.length > 0 && <span className="min-w-12 flex-1 basis-0 truncate">{caption}</span>}
      </div>
    );
  }
  return (
    // One block that truncates as a whole (inline children, no flex): a flex row of shrink-0 parts would
    // run under the date at the end of the row instead of ending in an ellipsis.
    <p className={`mt-0.5 truncate text-xs ${tone}`} title={title}>
      {/* Shown even when a copy is saved on this device -- it is still gone from the server, and "yours is
          the last one" is exactly what somebody wants to know before clearing downloads. One wording for
          every tombstone the server deleted: the same mark is left by an admin's Delete from server as by the
          scheduled cleanup, and the row cannot tell which, so "to free space" blamed a job that is off on most
          installs. A file Rescan everything found gone from a library built by hand has words of its own
          (prunedLabel, v0.55.4): nothing deleted it. */}
      {pruned && <span className="me-1 rounded-full border border-ink-700 px-1.5 text-xs leading-4 text-fog-600">{pruned}</span>}
      {/* Before the group, as a chip and not a caption part: "3 pages missing · Asura Scans" would read as
          the group's fault. The count is the file's -- the reader shows the caption on exactly those pages. */}
      {short && <span className="me-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 text-xs leading-4 text-amber-300">{short}</span>}
      {parts.map((n, i) => (
        <span key={i}>
          {i > 0 && <span aria-hidden className="text-ink-600"> · </span>}
          {n}
        </span>
      ))}
    </p>
  );
}

/**
 * The date at the end of a row: "3d ago" on the phone, "3d" on the desktop grid. A 287-px cell (three
 * columns at 1280) leaves the caption 71 px beside "3d ago", and a group name with its avatar is ≈90: the
 * word is what the column can spare there, and the number still reads as a date beside the others. Older
 * chapters show the locale date in both forms, as the column always has. `lg` is where the list becomes
 * the grid. Two spans rather than a media query in JS: the first paint of a static export knows no width.
 *
 * ⚠️ The short form is lib/format.ts `relativeTimeShort`, not this sentence with " ago" cut off: every
 * language but English says the sentence through Intl ("vor 3 Tagen"), where the cut matched nothing and
 * the grid showed the whole of it.
 */
/** A phone row's date: "3h ago" / "5d ago" while recent, then "Mar 14", and "Mar 14, 2025" only for another year. */
function rowDateShort(iso: string): string {
  const rel = relativeTime(iso);
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime()) || Date.now() - d.getTime() < 30 * 86_400_000) return rel;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  try { return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }); }
  catch { return rel; }
}

function RowDate({ iso, className = '' }: { iso: string; className?: string }) {
  // Under the title and its "translated by" line, not in a column of its own beside them: that column took ~50 px
  // from every row, and in the columns layout the title is what is read first and what got cut. With the whole width
  // there is no need for the short form either.
  return <p className={`truncate text-xs text-fog-500 ${className}`}>{relativeTime(iso)}</p>;
}

/**
 * The row's buttons. In the compact list (lib/compactChapters.ts) they sit in a wrapper that appears on hover or
 * focus; otherwise there is no wrapper at all, so the default row is exactly what it was. An empty wrapper -- a
 * row showing none of its buttons -- renders nothing, or it would still take a flex gap.
 */
function ButtonsWrap({ compact, menuOpen, children }: { compact: boolean; menuOpen: boolean; children: ReactNode }) {
  if (!compact) return <>{children}</>;
  if (!Children.toArray(children).length) return null;
  return <div className={buttonsClass(menuOpen)}>{children}</div>;
}

/** Shift+click in select mode picks a range; without this the browser also paints a text selection across it. */
const keepSelection = (e: { shiftKey: boolean; preventDefault: () => void }) => { if (e.shiftKey) e.preventDefault(); };

/** Narrower than Tailwind's `sm` (640px), asked at the moment: the row's ⋯ menu carries the keys a phone's row leaves out (review #9). */
const phoneNow = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 639px)').matches;

function ChapterRow({ book, localCopy, downloaded, queued, sourceNames, primarySource, versions, group, endorsedSource, thumbKey, expanded, onToggleCopies, below, onReader, onToggleDownload, onMark, onEdit, onVersions, onCopyPath, onHide, onRemove, onRefetch, onDelete, onBlock, onTranslate, onIgnoreVersion, onUnignoreVersion, onIgnoredPress, fresh, selectable, selected, onToggle, compact, lit, talk, onTalk, starred, onStar }: {
  book: Book;
  /** The local copy supplies both the thumbnail and a link the reader can open offline. */
  localCopy?: OfflineChapter;
  /**
   * #519: translate this chapter ahead of time, in the background (components/TranslateAhead.tsx). Only while the server
   * offers Translate pages, and never for a chapter whose file is gone.
   */
  onTranslate?: () => void;
  /**
   * Admins only, on a file Uchiyomi downloaded (2026-12-16, bff lib/versionBlocks.ts): remove the file (undoable) and ignore
   * this source's version of the chapter until the source publishes another. Asks first.
   */
  onIgnoreVersion?: () => void;
  /** Admins only, where a version of this number is ignored: take the ignore back (the file returns while Undo can). */
  onUnignoreVersion?: () => void;
  /**
   * 2026-12-21: what a press on an ignored version's row does instead of opening it (lib/chapterRows.ts isIgnoredVersion) -- another
   * copy of the chapter, or a notice that there is none yet. The ignored file itself is never opened.
   */
  onIgnoredPress?: () => void;
  /** fork 2026-11-24: this account starred the whole chapter (a page-0 bookmark, routes/personal.ts); the menu stars and unstars it. */
  starred?: boolean;
  onStar?: () => void;
  /** The endorsed version's source (lib/chapterCopies.ts endorsedSourceTag): its name beside the page count, marked when not the main. */
  endorsedSource?: { name: string; other: boolean } | null;
  /** The group the file on disk came from (lib/chapterCopies.ts endorsedOrigin): the tag beside the title. Null when nobody said. */
  group?: string | null;
  /**
   * Which copy the thumbnail is of -- the endorsed file's source and the copy this account reads. In the thumbnail's URL, so a browser
   * that kept yesterday's thumbnail asks again once an endorse or a pick changes the copy (the server's own cache follows the file).
   */
  thumbKey?: string;
  /**
   * A chapter with two or more copies (held, or listed by a source): `{n} versions` at the row's end folds or unfolds them (`below`),
   * each copy reading its own. The row itself still opens the reader. Undefined for a chapter with one copy.
   */
  expanded?: boolean;
  onToggleCopies?: () => void;
  below?: ReactNode;
  /** v0.87.0: the chapter's talk for the caption, and the menu's Comments, while the household has any. */
  talk?: ChapterTalkCount | null;
  onTalk?: () => void;
  /** Fetched from this page a moment ago: a green tick sits where the ☁ was, for a few seconds. */
  fresh?: boolean;
  /** Admins only (#136): copy the chapter file's full path. Absent for everyone else and for a row with no path. */
  onCopyPath?: () => void;
  /**
   * Admins only (#240): hide this chapter's number from the series, for everyone -- it asks first. Nothing is deleted.
   * Absent for everyone else, and for a file holding a range of chapters, which no number hides.
   */
  onHide?: () => void;
  /**
   * Admins only (the fork's Remove from series, bff lib/removedChapters.ts): hide the number AND delete its file, so it is
   * never listed or fetched again -- it asks first. Removed chapters, under More, restores it. Absent as onHide is.
   */
  onRemove?: () => void;
  /**
   * Admins only, on a file Uchiyomi downloaded (v0.62.0): the select bar's Fetch again and Delete from server, for this
   * one chapter -- each asks first, as the bar's do. Absent for everyone else, and Delete for a file already deleted.
   */
  onRefetch?: () => void;
  onDelete?: () => void;
  /**
   * Admins only, on a single-chapter file Uchiyomi downloaded (#396): block this chapter's groups for the series and
   * remove what that leaves to blocked groups alone -- components/BlockGroupsDialog.tsx, which asks first.
   */
  onBlock?: () => void;
  /** Lit for a moment: the chapter a `?ch=` link (Health's Open) came to see. */
  lit?: boolean;
  /** The opt-in compact chapter list (lib/compactChapters.ts). Off: the row is exactly as it always was. */
  compact?: boolean;
  downloaded: boolean; queued: boolean;
  /** Select mode: the row toggles instead of opening, shows the ✓ bubble, and hides its own two controls. */
  selectable?: boolean; selected?: boolean; onToggle?: (shift: boolean) => void;
  /** Source id -> display name, from the series' followed sources; names the caption on a chapter another source supplied. */
  sourceNames?: Record<string, string>;
  /** The series' own source. A chapter from it gets no `via`: that is the normal case, not news. */
  primarySource?: string;
  /** How many copies the sources offer for this number; the caption says so from two up. */
  versions?: number;
  onReader?: () => void;
  onToggleDownload?: () => Promise<void>;
  onMark?: (mode: 'read' | 'unread' | 'previous') => void;
  /** admin only: opens the number/title editor. Absent for everyone else. */
  onEdit?: () => void;
  /** Opens the chapter sheet with every copy of this number; absent when the sources know none. */
  onVersions?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const rp = book.readProgress;
  // Page 0 is unread: it is what Mark unread writes (setRead), and Continue reading reads it so too (lib/continueLabel.ts).
  // Counted as "reading", a chapter marked unread showed "page 0/19" in the accent.
  const state = rp?.completed ? 'read' : rp && rp.page >= 1 ? 'reading' : 'unread';
  // The ⋯ button's menu, which right-click, a press-and-hold and Shift+F10 on the row now open as well (#100,
  // components/ContextMenu.tsx). It was a hand-rolled popover that clipped at the screen's edge.
  const menu = useContextMenu(() => !onMark ? [] : [
    // Review #9 (2026-12-21): on a phone the versions key and the save key live here, not on the row -- with them the row's keys
    // took half its width and cut the title to "Ch. 22 · (1r0…". Asked when the menu opens, so a rotated phone gets the right one.
    ...(phoneNow() && !selectable && onToggleCopies && versions && versions >= 2
      ? [{ label: expanded ? tr('Hide versions') : tr('{n} versions', { n: versions }), hook: 'row-versions', onSelect: onToggleCopies }] : []),
    ...(phoneNow() && !isDesktop() && !downloaded && !pruned
      ? [{ label: queued ? tr('View offline downloads') : tr('Save offline'), hook: 'row-save', onSelect: () => { void onToggleDownload?.()?.catch(() => {}); } }] : []),
    // A part-read chapter offers both (#215, klave7): finish it, or put it back to unread, its page with it.
    ...(state !== 'read' ? [{ label: tr('Mark read'), onSelect: () => onMark('read') }] : []),
    ...(state !== 'unread' ? [{ label: tr('Mark unread'), onSelect: () => onMark('unread') }] : []),
    { label: tr('Mark previous as read'), onSelect: () => onMark('previous') },
    ...(onStar ? [{ label: starred ? tr('Unstar this chapter') : tr('Star this chapter'), divider: true, onSelect: onStar }] : []),
    ...(onTranslate ? [{ label: tr('Translate ahead'), divider: true, hook: 'translate-ahead', onSelect: onTranslate }] : []),
    ...(onTalk ? [{ label: talk?.comments ? `${tr('Comments')} · ${talk.comments}` : tr('Comments'), divider: true, hook: 'comments', onSelect: onTalk }] : []),
    ...(onVersions ? [{ label: tr('Versions'), divider: true, onSelect: onVersions }] : []),
    ...(onEdit ? [{ label: tr('Edit number & title'), divider: true, onSelect: onEdit }] : []),
    ...(onCopyPath ? [{ label: tr('Copy file path'), divider: !onEdit, onSelect: onCopyPath }] : []),
    // Two ways to take a number out, named apart: Hide chapter number (upstream's #240, nothing deleted) and Remove from
    // series (the fork's: the hide plus the file, restored from Removed chapters).
    ...(onHide ? [{ label: tr('Hide chapter number {n}', { n: book.number }), divider: !onEdit && !onCopyPath, hook: 'hide-chapter', onSelect: onHide }] : []),
    ...(onRemove ? [{ label: tr('Remove from series'), danger: true, hook: 'remove-from-series', onSelect: onRemove }] : []),
    ...(onRefetch ? [{ label: tr('Fetch again'), divider: true, onSelect: onRefetch }] : []),
    ...(onDelete ? [{ label: tr('Delete from server'), divider: !onRefetch, danger: true, onSelect: onDelete }] : []),
    // The only way to drop a saved copy: the ✓ on the row is a status, never a button, so a stray click cannot undo it.
    ...(downloaded && !isDesktop() ? [{ label: tr('Remove from this device'), divider: true, onSelect: () => { void onToggleDownload?.()?.catch(() => {}); } }] : []),
    ...(onBlock ? [{ label: tr('Block group and remove…'), divider: !onRefetch && !onDelete && !(downloaded && !isDesktop()), danger: true, hook: 'block-remove', onSelect: onBlock }] : []),
    ...(onIgnoreVersion ? [{ label: tr('Ignore this version…'), danger: true, hook: 'ignore-version', onSelect: onIgnoreVersion }] : []),
    ...(onUnignoreVersion ? [{ label: tr('Un-ignore this version'), divider: true, hook: 'unignore-version', onSelect: onUnignoreVersion }] : []),
  ], { label: tr('Chapter actions') });
  // Only a name is shown; an id that resolves to nothing (a source since removed) shows no caption at all.
  const altSource = book.sourceId && book.sourceId !== primarySource ? (sourceNames?.[book.sourceId] ?? null) : null;
  /**
   * The server's read-chapter cleanup deleted the file. The row STAYS -- this is a real chapter of the
   * series, it is read, and the counts and progress all refer to it -- but the two buttons that promise
   * pages must stop promising them. Opening it would lay out zero pages and downloading it would save an
   * empty chapter, and both would look like a bug in the reader rather than a decision the admin made.
   *
   * ⚠️ UNLESS IT IS ALREADY ON THIS DEVICE. The reader consults the offline copy before the server, so a
   * chapter saved before the cleanup took it still opens and still reads perfectly. Greying that out would
   * take away the one copy of it left in the world.
   */
  const pruned = book.pruned === true && !downloaded;
  // 2026-12-21 (Tim): an ignored version stays a row, dimmed, with an Ignored tag. Dimmed by colour tokens, not opacity: opacity took
  // the caption's fog-500 under 4.5:1 on the Graphite and Midnight cards. The row still presses -- to say what else there is --
  // and the ⋯ key and its Un-ignore are untouched.
  const ignored = isIgnoredVersion(book);
  const ignoredName = ignored ? `${chapterLabel(book)}${chapterName(book) ? ` · ${chapterName(book)}` : ''}: ${ignoredWhy()}` : undefined;

  const label = (<>
        <div className={`relative h-14 w-10 shrink-0${thumbHide(!!compact, !!selectable)} overflow-hidden rounded-lg border ${state === 'read' ? 'border-ink-800 opacity-45' : 'border-ink-700'} ${(book.pruned && !downloaded) || ignored ? 'border-dashed border-ink-600' : ''} ${ignored ? 'opacity-60' : ''}`}>
          {/* A tombstone has no file to draw a thumbnail from; asking would be a 404 per row on every visit.
              The dashed empty box is the ghost row's, so "no pages here" reads the same in both places. */}
          {localCopy
            ? <DeviceCover chapter={localCopy.cover ? { ...localCopy, cover: undefined } : localCopy} online={false} className="h-full w-full" />
            : !(book.pruned && !downloaded) && !ignored && <Img src={img.bookThumb(book.id, thumbKey)} alt="" className="h-full w-full" />}
          {state === 'reading' && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" />}
          {selectable && <SelectBubble selected={!!selected} />}
        </div>
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full max-lg:hidden${dotHide(!!compact)} ${state === 'read' ? 'bg-ink-600' : state === 'reading' ? 'bg-accent' : 'bg-accent/40'}`} />
        <div className="min-w-0 flex-1">
          {/* Two lines (mangadot's density): the title with the group's tag, then the caption with where the reader got to. The date
              and the versions key sit at the row's end, outside this opener -- a key inside a <button> is invalid DOM. */}
          <p className={`flex min-w-0 items-center gap-2 text-sm ${state === 'read' || ignored ? 'text-fog-500' : 'text-fog-100'}`}>
            <span className="min-w-0 truncate">
              {/* A starred chapter says so before its number: the star is a status here, the menu is the switch. */}
              {starred && <IcStar data-chapter-starred role="img" aria-label={tr('Starred chapter')} width={13} height={13} fill="currentColor" className="me-1 inline-block align-[-1px] text-accent" />}
              {chapterLabel(book)}
              {/* The chapter's own name, when the source gave one that is not just the number again. */}
              {chapterName(book) && <span className={ignored ? 'text-fog-600' : 'text-fog-500'}> · {chapterName(book)}</span>}
              {/* The dot and the dimming say it in colour; this says it in words. */}
              <span className="sr-only"> · {state === 'read' ? tr('Read') : state === 'reading' ? tr('Reading') : tr('Unread')}</span>
            </span>
            {ignored && <IgnoredTag />}
            {group && <GroupTag name={group} />}
          </p>
          <div className="flex min-w-0 items-baseline gap-2">
            {/* An ignored version's tag is the Ignored one beside the title, not the tombstone's chip. The source is its own tag beside
                the page count now (2026-12-21); the caption's "via" stays for a server that sends no tag. */}
            <RowCaption via={endorsedSource ? null : altSource} versions={onToggleCopies ? undefined : versions} pruned={ignored ? null : prunedWords(book)} missing={book.missingPages?.length} talk={talk} tone={ignored ? 'text-fog-600' : undefined} />
            {/* 2026-12-16: the pages its file holds ("24 p"); one or two marked, as a placeholder or a failed download looks.
                An ignored version's count stays, struck through and muted: the reason it was ignored, and no longer a warning. */}
            {(!book.pruned || ignored) && <PageCount n={book.media?.pagesCount} ignored={ignored} />}
            {/* 2026-12-21: whose version this file is, on every row; marked when it is not the series' main source. */}
            {!book.pruned && endorsedSource && <SourceTag {...endorsedSource} />}
            {state === 'reading' && rp && (
              <span className="shrink-0 text-xs text-accent">{tr('Page {n} of {m}', { n: rp.page, m: book.media.pagesCount })}</span>
            )}
            {/* Phones (2026-11-20): the date lives on this line, not in a column of its own -- beside the versions key and two
                buttons that column left the title ~50 px, and the chapter number vanished. */}
            {book.metadata?.releaseDate && <span data-row-date-inline className="min-w-0 truncate text-xs text-fog-500 lg:hidden">{rowDateShort(book.metadata.releaseDate)}</span>}
          </div>
        </div>
  </>);

  return (
    // `id="ch-N"` is what the chapter chips in the Sources & translations sheet scroll to. `lg:gap-2.5`: on
    // the desktop grid a 287-px cell (three columns at 1280) leaves the caption ≈90 px beside the thumb,
    // the dot, the date and two 36-px buttons -- exactly a group name with its avatar -- and a two-digit
    // day ("29d") took 4 of them back. Five gaps at 10 rather than 12 return ten. GhostRow matches.
    // UI refresh: a pointer lights the row under it, a surface just past the row's own edges (the grid's gaps have room).
    <div id={`ch-${book.number}`} className={`border-b border-ink-800/70 transition-colors lg:-mx-2 lg:px-2 lg:pointer-fine:hover:bg-white/[0.035]${lit ? ' rounded-lg bg-accent/10 ring-1 ring-inset ring-accent/50' : ' lg:rounded-lg'}`}>
    <div className={rowClass(!!compact)} {...(selectable || !onMark ? {} : menu.bind)}>
      {/* In select mode a pruned chapter is still selectable -- Mark read and Fetch again are exactly the
          things one wants for it -- so the disable only applies to opening. */}
      {localCopy
        ? <Link href={deviceReaderHref(book.id)} prefetch={false} className="-mx-1.5 -my-1 flex min-w-0 flex-1 items-center gap-3 max-lg:gap-2.5 rounded-lg px-1.5 py-1 text-start transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:hover:bg-transparent">{label}</Link>
        : <button type="button" onClick={selectable ? (e) => onToggle?.(e.shiftKey) : ignored ? onIgnoredPress : onReader} onMouseDown={selectable ? keepSelection : undefined} disabled={pruned && !selectable && !(ignored && onIgnoredPress)} aria-pressed={selectable ? !!selected : undefined}
        aria-label={ignoredName} data-ignored-version={ignored ? '' : undefined}
        // The same hover as the versions key beside it (2026-11-18): the opener lights as one surface, so it reads as a button. The negative
        // margins give the light room around the thumb and title without moving either.
        className="-mx-1.5 -my-1 flex min-w-0 flex-1 items-center gap-3 max-lg:gap-2.5 rounded-lg px-1.5 py-1 text-start transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:hover:bg-transparent">
{label}</button>}
      {!selectable && onToggleCopies && versions && versions >= 2 && (
        <button type="button" onClick={onToggleCopies} aria-expanded={!!expanded} data-copies-toggle
          // As tall as the row (self-stretch), bordered like the row's other keys: a key, plainly, and an easy one to hit.
          aria-label={tr('{n} versions', { n: versions })}
          // On a phone the key is a stack and the count ("⧉ 3"), not the words: the words took the title's room (2026-11-20).
          className={`flex min-h-9 shrink-0 items-center gap-1.5 self-stretch rounded-lg border px-3 text-xs font-medium transition-colors hover:bg-white/[0.06] max-sm:hidden max-lg:gap-1 max-lg:px-2 ${expanded ? 'border-accent/50 bg-accent/[0.07] text-accent' : 'border-ink-700 text-fog-300 hover:text-fog-100'}`}>
          <span className="max-lg:hidden">{tr('{n} versions', { n: versions })}</span>
          <span aria-hidden className="flex items-center gap-1 tabular-nums lg:hidden">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>
            {versions}
          </span>
          <IcChevronRight aria-hidden width={14} height={14} className={`transition-transform ${expanded ? 'rotate-90' : 'rtl:-scale-x-100'}`} />
        </button>
      )}
      {book.metadata?.releaseDate && <RowDate iso={book.metadata.releaseDate} className="w-auto shrink-0 text-end max-lg:hidden" />}
      {!selectable && <ButtonsWrap compact={!!compact} menuOpen={menu.open}>
      {fresh && (
        <span role="img" aria-label={tr('Fetched')} data-fetched
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-emerald-400/50 text-emerald-400">
          <IcCheck width={16} height={16} />
        </span>
      )}
      {/* Not on Uchiyomi Desktop (lib/desktop.ts): the chapter is already a file on this computer. */}
      {!isDesktop() && <button
        type="button"
        onClick={async () => {
          if (!onToggleDownload || busy) return;
          setBusy(true);
          try { await onToggleDownload(); } catch {}
          setBusy(false);
        }}
        // `pruned` already excludes a chapter saved on this device, so removing that copy still works --
        // which matters, because it is the only copy left.
        disabled={pruned || !onToggleDownload}
        className={`grid h-9 w-9 place-items-center pointer-coarse:h-10 pointer-coarse:w-10 rounded-lg border disabled:opacity-30 ${downloaded ? 'border-accent/40 text-accent' : 'border-ink-700 text-fog-500 max-sm:hidden'}`}
        // "Save offline", not "Download": the ☁ on a ghost row brings a chapter onto the server, this arrow
        // copies one to this device, and one word for both promised the wrong thing on one of them.
        // v0.114 (upstream #536): a chapter waiting in this device's offline queue shows the hourglass and opens the Offline page.
        aria-label={localCopy ? tr('On this device') : downloaded ? tr('Saved on this device') : queued ? tr('View offline downloads') : tr('Save offline')}
      >
        {busy ? <span className="text-xs font-semibold text-accent">…</span> : downloaded ? <IcCheck width={16} height={16} /> : queued ? <IcHourglass width={16} height={16} /> : <IcDownload width={16} height={16} />}
      </button>}
      <div className="relative shrink-0">
        <button disabled={!onMark} onClick={(e) => menu.openFrom(e.currentTarget)} aria-label={tr('Chapter actions')} aria-haspopup="menu" aria-expanded={menu.open}
          className="grid h-9 w-9 place-items-center pointer-coarse:h-10 pointer-coarse:w-10 rounded-lg border border-ink-700 text-fog-500 disabled:opacity-40">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
        </button>
      </div>
      </ButtonsWrap>}
      {menu.element}
    </div>
    {expanded && !selectable && below}
    </div>
  );
}

/** The ✓ bubble on a thumb in select mode -- the library tile's, so the two select modes look like one. */
function SelectBubble({ selected }: { selected: boolean }) {
  return (
    <>
      {selected && <span aria-hidden className="absolute inset-0 z-10 rounded-lg border-2 border-accent bg-accent/20" />}
      <span aria-hidden className={`absolute start-1.5 top-1.5 z-20 grid h-6 w-6 place-items-center rounded-full border text-[11px] font-bold ${
        selected ? 'border-accent bg-accent text-black' : 'border-white/50 bg-black/50 text-transparent'}`}>✓</span>
    </>
  );
}

/**
 * A chapter the sources list that this server does not hold.
 *
 * Same grid and height as ChapterRow so the list reads as one list, dimmed so it reads as absent. Tapping it
 * opens the chapter sheet -- every copy on offer, with Fetch on each -- so a row that looks like a chapter
 * does something when tapped (it used to be inert, and a row that does nothing is worse than one that says
 * so). The caption is the point of the row: "not here yet" and "only a blocked group has it" want different
 * things done about them, and only `failed` is amber, because it is the only one that is news rather than
 * a state. The downloader's error text is in the sheet for admins (the server sends `reason` to nobody
 * else).
 *
 * A reader can mark it read without ever fetching it (#69): the row then takes the chapter row's read
 * treatment -- the filled grey dot, the dimmed title -- plus a ✓ in the empty thumb, and it STAYS dashed and
 * dimmed, because "this server does not have it" is still true. The mark lives in its own table and becomes
 * ordinary progress when the chapter lands (bff lib/listingProgress).
 */
function GhostRow({ ghost, sourceNames, primarySource, selectable, selected, onToggle, onFetch, onOpen, onMark, onHide, onBlock, fetching, compact, wholeHere }: {
  ghost: Ghost;
  /** The series holds a chapter at this ghost's whole number: what a covered row's caption says (lib/chapterRows.ts whyLabel). */
  wholeHere?: boolean;
  /** ChapterRow's compact list, so the two kinds of row still line up where they interleave. */
  compact?: boolean;
  sourceNames?: Record<string, string>;
  primarySource?: string;
  selectable?: boolean; selected?: boolean; onToggle?: (shift: boolean) => void;
  /**
   * Fetch this one chapter now, for a viewer who may download; absent for everyone else and for a row only
   * blocked groups released (the caller decides both, the row only draws the button). Select mode stays the
   * bulk path and hides it. Asked for on #40 with a Tachimanga screenshot: a fetch icon per row, no Select.
   */
  onFetch?: () => Promise<void>;
  /** Open the chapter sheet for this number. */
  onOpen: () => void;
  /**
   * Mark this number read (true) or unread (false) -- the ⋯ menu, the chapter row's. For every viewer who
   * can see the page, download permission or not: a mark costs no bytes. Select mode hides it like the ☁.
   */
  onMark?: (completed: boolean) => void;
  /** A fetch of this chapter is under way (asked from this page, the job not over): the ☁ turns into a spinner. */
  fetching?: boolean;
  /** Admins only (#240): hide this number from the series, for everyone -- a source's stray. It asks first. */
  onHide?: () => void;
  /**
   * Admins only (#396): block the groups that list this number for the series -- a wrong number whose download keeps
   * failing is never on disk -- and clear what is left of it. components/BlockGroupsDialog.tsx asks first.
   */
  onBlock?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const read = ghost.read === true;
  // The actions that apply to a chapter that is not here, on the same menu as a chapter row's (#100).
  const menu = useContextMenu(() => [
    ...(onMark ? [{ label: read ? tr('Mark unread') : tr('Mark read'), onSelect: () => onMark(!read) }] : []),
    ...(onHide ? [{ label: tr('Hide chapter number {n}', { n: ghost.number }), divider: !!onMark, hook: 'hide-chapter', onSelect: onHide }] : []),
    ...(onBlock ? [{ label: tr('Block group and remove…'), divider: !onHide, danger: true, hook: 'block-remove', onSelect: onBlock }] : []),
  ], { label: tr('Chapter actions') });
  const hasMenu = !!onMark || !!onHide || !!onBlock;
  const menuBind = hasMenu && !selectable ? menu.bind : {};
  const label = whyLabel(ghost, { wholeHere });
  // The same rule as the chapter row's caption: the series' own source is the normal case, not news. The
  // listing carries the source's name, so an id the followed list no longer resolves still gets one --
  // ⚠️ unless that "name" IS the id: the server falls back to `getSource(id)?.name ?? id`, so a source that
  // is no longer loaded (an extension removed since the check) arrives as `ext:fake` or a nineteen-digit
  // number, and the ChapterRow rule is that a caption is a name or nothing. Reintroduce by dropping the
  // `!== ghost.sourceId` test: seed a ghost from an unloaded source and its caption reads the raw id.
  const altSource = ghost.sourceId !== primarySource
    ? (sourceNames?.[ghost.sourceId] ?? (ghost.sourceName !== ghost.sourceId ? ghost.sourceName : null))
    : null;
  // Most sources title a chapter "Chapter 12", which beside "Ch. 12" says nothing twice.
  const title = ghost.title?.trim() || '';
  const showTitle = !!title && !/^(ch(apter)?\.?\s*)?[\d.]+$/i.test(title);
  return (
    <div id={`ch-${ghost.bookId ?? ghost.number}`} className="border-b border-ink-800/70">
    {/* The dimming is the opener's and the date's, not the row's: the fetch button at the end of the line
        is a live control, and a child cannot undo its parent's opacity. */}
    <div className={rowClass(!!compact)} {...menuBind}>
      <button type="button" onClick={selectable ? (e) => onToggle?.(e.shiftKey) : onOpen} onMouseDown={selectable ? keepSelection : undefined} aria-pressed={selectable ? !!selected : undefined} aria-haspopup={selectable ? undefined : 'dialog'}
        className={`flex min-w-0 flex-1 items-center gap-3 text-start ${selected ? '' : 'opacity-60'}`}>
        <div className={`relative grid h-14 w-10 shrink-0${thumbHide(!!compact, !!selectable)} place-items-center rounded-lg border border-dashed border-ink-600`}>
          {read && !selectable && (
            <span role="img" aria-label={tr('Read · not on the server')} className="text-fog-500"><IcCheck width={14} height={14} /></span>
          )}
          {selectable && <SelectBubble selected={!!selected} />}
        </div>
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full${dotHide(!!compact)} ${read ? 'bg-ink-600' : 'border border-ink-600'}`} />
        <div className="min-w-0">
          <p className={`truncate text-sm ${read ? 'text-fog-500' : 'text-fog-300'}`}>
            {/* Compact hides the box, and its tick's label with it: say it once for screen readers. */}
            {compact && read && !selectable && <span className="sr-only hidden lg:pointer-fine:inline">{tr('Read · not on the server')} </span>}
            {chapterLabel({ number: ghost.number, numberEnd: ghost.numberEnd })}
            {showTitle && <span className="text-fog-500"> · {title}</span>}
          </p>
          {/* "waiting for Asura Scans · 2 days left" already names the group; the group part is for the
              other reasons, where the caption would otherwise not say who has it. */}
          <div className="flex min-w-0 items-baseline gap-2">
            <RowCaption lead={label ? { text: tr(label.key, label.args), amber: ghost.why === 'failed', ...(label.full ? { full: tr(label.full.key, label.full.args) } : {}) } : null}
              group={ghost.why === 'held' && label?.args.g ? null : ghost.scanlator} via={altSource} />
            {/* 2026-12-16: what the source's engine says the copy holds, when it says. */}
            <PageCount n={ghost.pages} />
          </div>
          {ghost.publishedAt && <RowDate iso={ghost.publishedAt} className={selected ? '' : 'opacity-60'} />}
        </div>
      </button>
      <ButtonsWrap compact={!!compact} menuOpen={menu.open}>
      {/* The cloud, not the ⬇ of the row above: that arrow saves a chapter to THIS DEVICE, this one brings
          it onto the server, and the same glyph for both would promise the wrong thing on one of them. */}
      {onFetch && !selectable && (
        <button type="button" aria-label={fetching ? tr('Fetching…') : tr('Fetch')} disabled={busy || fetching} aria-busy={fetching || undefined}
          data-fetching={fetching ? '' : undefined}
          onClick={async () => {
            if (busy) return;
            setBusy(true);
            try { await onFetch(); } finally { setBusy(false); }
          }}
          className={`grid h-9 w-9 shrink-0 place-items-center pointer-coarse:h-10 pointer-coarse:w-10 rounded-full border text-fog-500 disabled:opacity-60 ${fetching ? 'border-accent/50 !opacity-100' : 'border-ink-700'}`}>
          {fetching || busy
            ? <span aria-hidden className="h-4 w-4 rounded-full border-2 border-accent/30 border-t-accent motion-safe:animate-spin" />
            : <IcCloudDownload width={16} height={16} />}
        </button>
      )}
      {/* The chapter row's ⋯, with the actions that apply to a chapter that is not here. */}
      {hasMenu && !selectable && (
        <div className="relative shrink-0">
          <button type="button" onClick={(e) => menu.openFrom(e.currentTarget)} aria-label={tr('Chapter actions')} aria-haspopup="menu" aria-expanded={menu.open}
            className="grid h-9 w-9 place-items-center pointer-coarse:h-10 pointer-coarse:w-10 rounded-lg border border-ink-700 text-fog-500">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
          </button>
        </div>
      )}
      </ButtonsWrap>
      {menu.element}
    </div>
    </div>
  );
}
/** The localStorage key for the per-device "Show chapters not on the server yet" switch in the Filter sheet. */
const SHOW_GHOSTS_KEY = 'uchiyomi.showGhosts';
function readShowGhosts(): boolean {
  try { return localStorage.getItem(SHOW_GHOSTS_KEY) !== 'off'; } catch { return true; }
}
/** The one job the page started, and when: `dataUpdatedAt` is compared against `at`, see below. */
interface StartedJob { folder: string; at: number }
interface SourceJob { folder: string; status: string; reason?: string; reasonSaid?: Said[] }


/**
 * Prev / a range picker / Next for the chapter list. The picker names each page by the first and last chapter
 * numbers it shows ("901–1000", or "1193–1094" newest first), which is what a reader hunting for a chapter
 * number actually scans for.
 *
 * ⚠️ No count beside it: "86–129 of 149" counted FILES (149, half chapters included) next to chapter numbers, and read as
 * chapters 130–149 missing (the owner, 10-19). The header says how many chapters there are, and their numbers when those
 * differ (numberingSpan). Reintroduce by putting `of {n}` back: chapterPages.test.ts finds it.
 */
/** Rows from which the list offers "Jump to": a long series is one page now, and this is how to get around it. */
const JUMP_AFTER = 100;
/** A list longer than FOLD_AFTER rows shows FOLD_SHOW of them until the reader asks for the rest. */
const FOLD_AFTER = 60;
const FOLD_SHOW = 30;
/** Jump to a stretch of the list: the range labels the pager used to show, now scrolling the one page instead of turning it. */
function ChapterJump({ rows, asc, onOpen }: { rows: readonly Row[]; asc: boolean; onOpen: () => void }) {
  const stops = pageCount(rows.length);
  const go = (p: number) => {
    const n = rowNumbers(rows[p * CHAPTER_PAGE], asc)[0];
    if (n === undefined) return;
    onOpen();
    // Two frames: the rest of the list renders first, then the row exists to scroll to.
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`ch-${n}`)?.scrollIntoView({ block: 'start', behavior: 'auto' })));
  };
  return (
    <div data-chapter-jump className="my-2 flex justify-end">
      <select value="" onChange={(e) => { if (e.target.value !== '') go(Number(e.target.value)); }} aria-label={tr('Jump to')}
        className="h-8 rounded-lg border border-ink-700 bg-ink-850 px-2.5 text-xs text-fog-100 pointer-coarse:h-10">
        <option value="">{tr('Jump to…')}</option>
        {Array.from({ length: stops }, (_, p) => <option key={p} value={p}>{pageLabel(rows, p, asc)}</option>)}
      </select>
    </div>
  );
}

function ChapterPager({ page, pages, rows, asc, onPage }: { page: number; pages: number; rows: readonly Row[]; asc: boolean; onPage: (p: number) => void }) {
  const range = (p: number) => pageLabel(rows, p, asc);
  return (
    <nav aria-label={tr('Chapter pages')} data-chapter-pager className="my-2 flex flex-wrap items-center justify-center gap-2 text-xs">
      <button type="button" onClick={() => onPage(0)} disabled={page === 0} className="btn-key px-2.5" aria-label={tr('First page')}>«</button>
      <button type="button" onClick={() => onPage(page - 1)} disabled={page === 0} className="btn-key">{tr('Previous')}</button>
      <select value={page} onChange={(e) => onPage(Number(e.target.value))} aria-label={tr('Chapter pages')}
        className="h-8 rounded-lg border border-ink-700 bg-ink-850 px-2.5 text-fog-100 pointer-coarse:h-10">
        {Array.from({ length: pages }, (_, p) => <option key={p} value={p}>{range(p)}</option>)}
      </select>
      <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} className="btn-key">{tr('Next')}</button>
      <button type="button" onClick={() => onPage(pages - 1)} disabled={page >= pages - 1} className="btn-key px-2.5" aria-label={tr('Last page')}>»</button>
    </nav>
  );
}

/**
 * The work's language editions, under the title (v0.52.0, #72): one chip per edition this viewer may open -- the one
 * on screen active, the others saying how far the viewer has read there -- and a tap opens that edition. A person who
 * may add series gets "+ Language" after them, the add dialog's "Add a language". Only with two editions or more: a
 * series on its own has nothing to switch to, and its second language starts from Sources & translations.
 */
function EditionChips({ editions, onAdd, className = '' }: { editions: EditionRow[]; onAdd?: () => void; className?: string }) {
  const labels = editionChipLabels(editions, { name: languageName, chapter: (n) => chapterLabel({ number: n }) });
  return (
    <div role="group" aria-label={tr('Editions')} data-editions className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {editions.map((e, i) => (e.current
        ? <span key={e.seriesId} aria-current="page" className="chip chip-active text-xs">{labels[i]}</span>
        : <Link key={e.seriesId} href={`/series/?id=${encodeURIComponent(e.seriesId)}`} className="chip text-xs">{labels[i]}</Link>))}
      {onAdd && (
        <button type="button" onClick={onAdd} aria-label={tr('Add a language')} className="btn-key h-7 text-xs pointer-coarse:h-10">{tr('+ Language')}</button>
      )}
    </div>
  );
}

function SeriesMeta({ metaBits }: { metaBits: ReactNode[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fog-400 lg:text-sm">
      {metaBits.map((n, i) => (
        <span key={i} className="inline-flex items-center gap-2">
          {i > 0 && <span aria-hidden className="text-ink-600">·</span>}
          {n}
        </span>
      ))}
    </div>
  );
}

function SeriesBanner({ id, title, series, wide, back, Meta, editions, addLanguage, saved }: {
  id: string; title: string; series?: Series; wide: boolean; back: () => void; Meta: ReactNode;
  editions?: EditionRow[] | null; addLanguage?: () => void; saved?: DeviceSeries;
}) {
  const meta = saved?.metadata ?? series?.metadata;
  const heading = series ?? { id, name: title, metadata: meta ?? {} };
  // A phone's title, on the cover (UI refresh, phone): once it has scrolled under the bar, the bar turns glass and says it.
  const heroTitleRef = useRef<HTMLHeadingElement>(null);
  const titleOut = useOutOfView(heroTitleRef, '-72px 0px 0px 0px');
  // The banner dims as the page scrolls away from it (UI refresh), and stays still under Reduce effects or reduced
  // motion. Both switches read on every render, in this order (effects.test.ts).
  const plain = useReduceEffects();
  const still = useReducedMotion();
  const reduced = plain || !!still;
  const { scrollY } = useScroll();
  const artDim = useTransform(scrollY, [0, 420], [1, 0.35]);
  // Its art starts at the top of the window: the desktop top bar is see-through over it (lib/overArt.ts).
  useArtUnderChrome();

  return (
    <>
      {/* sticky back bar on a phone; on a desktop the back key floats over the art, under the top bar (UI refresh) */}
      {/* `top` clears the top bar: the hero's `under-topbar` margin collapses through this page's root, which therefore
          starts under the bar too. */}
      {/* A phone's bar is clear over the cover, and glass with the title once the cover's own title has scrolled under it
          (UI refresh, phone). It was a fade to transparent the whole way down, and the reading button scrolling under it
          showed through, as if the two had collided. */}
      <div data-series-bar={!wide && titleOut ? 'glass' : 'clear'}
        className={`safe-top sticky top-0 z-30 flex items-center gap-2 px-4 pb-3 transition-[background-color,box-shadow] duration-200 lg:absolute lg:start-0 lg:top-[calc(var(--topbar-h)+1rem)] lg:z-20 lg:p-0 ${!wide && titleOut ? 'glass-strong shadow-[0_1px_0_rgb(255_255_255/0.06)]' : ''}`}>
        <button onClick={back} aria-label={tr('Back')} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ink-800/70 text-fog-100 backdrop-blur lg:border lg:border-white/15 lg:bg-black/40">
          <IcChevronLeft width={22} height={22} className="rtl:-scale-x-100" />
        </button>
        <span aria-hidden={!titleOut} className={`truncate text-sm font-medium text-fog-100 transition-opacity duration-200 lg:hidden ${titleOut ? 'opacity-100' : 'opacity-0'}`}>{title}</span>
      </div>

      {/* banner — real art pulled from the internet (AniList), else the one the server made from the series' own pages
          (v0.51.0), genre-banner fallback. A real banner is shown sharp (v0.53.0: it was blurred like the stand-in
          cover); a series without one keeps the blurred wash of its cover. The gradients below keep the title readable. */}
      {/* UI refresh: the window's whole width from its top edge, under the see-through top bar (lib/overArt.ts), the
          automatic banner as whole strips (components/MosaicArt.tsx), dimming as the page scrolls away from it. */}
      {/* A phone's hero is the cover itself (UI refresh, phone): a 2:3 cover the screen's width is the shape of a phone held
          upright, so it fills the hero edge to edge with real art. The banner is 4.75:1, and a phone showed a slice of its
          middle in a 288-px strip, with the cover and a four-line title squeezed beside it. */}
      <div data-series-hero className="bleed-lg under-topbar relative h-[min(150vw,82svh)] overflow-hidden max-sm:h-[min(108vw,56svh)] max-lg:-mt-[58px] lg:h-[min(56vh,34rem)]">
        {saved ? <motion.div className="absolute inset-0" style={{ opacity: reduced ? 1 : artDim }}>
          <DeviceCover chapter={saved.cover} online={false} className="h-full w-full [&>img]:object-top lg:scale-110 lg:blur-xl" />
        </motion.div> : series && <motion.div className="absolute inset-0" style={{ opacity: reduced ? 1 : artDim }}>{wide ? <HeroArt series={series} version={series.artVersion} banner className="absolute inset-0" /> : <PhoneHeroCover id={id} version={series.artVersion} still={reduced} />}</motion.div>}
        {/* A phone's art is shown, so a short scrim under the bar and a fade at the foot for the title: the desktop's wash
            darkened all of it. */}
        <div className="absolute inset-x-0 top-0 h-32 bg-linear-to-b from-black/55 to-transparent lg:hidden" />
        <div className="absolute inset-x-0 bottom-0 h-[62%] bg-linear-to-t from-ink-950 via-ink-950/55 to-transparent lg:hidden" />
        <div className="absolute inset-0 hidden bg-linear-to-t from-ink-950 via-ink-950/65 to-ink-950/30 lg:block" />
        <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(85% 95% at 22% 0%, rgb(var(--cover, 124 92 255) / 0.32), transparent 62%)' }} />
        {/* a phone's title, on the cover's foot (UI refresh, phone) */}
        <motion.div initial={reduced ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.08, ease: [0.22, 0.61, 0.36, 1] }}
          data-series-phone-title className="absolute inset-x-0 bottom-0 px-4 pb-3 lg:hidden">
          {meta?.status && (
            <span className="mb-2 inline-block rounded-md bg-white/15 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wide text-white backdrop-blur rtl:tracking-normal">{statusText(meta.status)}</span>
          )}
          {/* The cover above is the hero and carries its own lettering: the styled title, never the logo (HeroTitle). */}
          <HeroTitle series={heading} title={title} headingRef={heroTitleRef} logo={false} />
          <div className="mt-2">{Meta}</div>
        </motion.div>
        {/* desktop title-over-art (Jellyfin style) — offset to the right of the floating poster */}
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, delay: 0.08, ease: [0.22, 0.61, 0.36, 1] }}
          className="pointer-events-none absolute inset-x-0 bottom-0 hidden flex-col justify-end p-8 lg:flex lg:ps-[calc(var(--rail-w)+2rem+288px)]">
          {meta?.status && (
            <div className="mb-2 flex items-center gap-2">
              {/* A status, so a squared tag (noPills.test.ts), not the filter chip's capsule. */}
              <span data-series-status className="rounded-md bg-white/10 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wide text-fog-100 backdrop-blur rtl:tracking-normal">{statusText(meta.status)}</span>
            </div>
          )}
          {/* Hidden under 1024 px by CSS, and `logo={wide}` so a phone does not download the logo it never shows. */}
          <div className="flex items-center gap-3">
            <HeroTitle series={heading} title={title} logo={wide} />
            {/* An admin's Check for new chapters is More's alone (2026-12-02): it was here as well, on a computer only. */}
          </div>
          <div className="mt-2">{Meta}</div>
          {/* The block is pointer-events-none over the banner; the chips take their taps back. */}
          {editions && <EditionChips editions={editions} onAdd={addLanguage} className="pointer-events-auto mt-3" />}
        </motion.div>
      </div>
    </>
  );
}

function chapterGroups(rows: { scanlator?: string | null }[]) {
  const seen = new Map<string, string>();
  for (const row of rows) {
    for (const name of groupsOfRow(row)) {
      const key = normGroup(name);
      if (!seen.has(key)) seen.set(key, name);
    }
  }
  return [...seen.values()];
}

function ChapterToolbar({ onDevice, hasCopies, offline, toggleDevice, markAllRead, asc, flipOrder,
  hasFilters, activeFilters, openFilters, selecting, toggleSelect, view, setView }: {
  onDevice: boolean; hasCopies?: boolean; offline?: boolean; toggleDevice: () => void;
  asc: boolean; flipOrder: () => void; markAllRead?: () => void;
  hasFilters: boolean; activeFilters: number; openFilters: () => void;
  selecting?: boolean; toggleSelect?: () => void; view: ChapterView; setView: (view: ChapterView) => void;
}) {
  return (
    <>
      {/* The heading on its own line and ONE row of four short, text-only chips under it. Measured at
          390 px: with icons and the two long chips this was five chips on two rows plus two sentences;
          the four fit one row in English, and `flex-wrap` (never nowrap) is the safety valve for German
          -- a nowrap row past the viewport is the 1-pixel horizontal scroll the layout check flags. */}
      <div className="mb-2 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-lg font-semibold">{tr('Chapters')}</h2>
          {(onDevice || hasCopies) && <DeviceFilter active={onDevice} offline={offline} onToggle={toggleDevice} />}
        </div>
        {/* Keys, not chips (UI refresh, noPills.test.ts): these act on the list rather than filter it -- even Filter
            opens a sheet -- and they sat in a row of capsules right under the squared four keys. */}
        <div data-chapter-toolbar className="flex flex-wrap items-center gap-1.5">
          <button onClick={markAllRead} disabled={!markAllRead} className="btn-key">{tr('Mark all read')}</button>
          <button onClick={flipOrder} className="btn-key">{asc ? tr('Oldest') : tr('Newest')}</button>
          {/* The group filter and the ghost switch live in a sheet; the count of active choices is a tiny
              badge on the chip, not ` · {n}` text, which is what pushed the row past 358 px. Rendered only
              when there is something to filter by. */}
          {hasFilters && (
            <button onClick={openFilters} aria-haspopup="dialog" className={`btn-key relative ${activeFilters > 0 ? 'btn-key-accent' : ''}`}>
              {tr('Filter')}
              {activeFilters > 0 && (
                <span data-testid="filter-count" className="absolute -end-1.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-[4px] bg-accent px-[3px] text-[10px] font-bold leading-none text-black">{activeFilters}</span>
              )}
            </button>
          )}
          {/* A mode, not a filter: the library's chip, so the two select modes are one habit. */}
          <button onClick={toggleSelect} disabled={!toggleSelect} className={`btn-key whitespace-nowrap ${selecting ? 'btn-key-accent' : ''}`}>
            {selecting ? tr('Done') : tr('Select')}
          </button>
          {/* #214: the rows in columns, or one list the page's width so a long title is read whole. From lg up, where the
              columns are; the Library's own Layout control, so the two read as one habit (lib/chapterView.ts). */}
          <div className="ms-auto hidden lg:block" data-chapter-view={view}>
            <Segmented square label={tr('Layout')} value={view} onChange={(v) => { setView(v); setChapterView(v); }}
              options={[
                { value: 'columns', label: tr('Columns'), icon: <IcGrid aria-hidden width={15} height={15} /> },
                { value: 'list', label: tr('List'), icon: <IcRows aria-hidden width={15} height={15} /> },
              ]} />
          </div>
        </div>
      </div>
    </>
  );
}

function SeriesInner({ onUnavailable }: { onUnavailable: (hasCatalog: boolean) => void }) {
  const params = useSearchParams();
  const id = params.get('id') || '';
  const onDevice = params.get('device') === '1' && !isDesktop();
  const wantCh = chParam(useSearchParams().get('ch'));
  // Health's Open on a numbering finding (#116, lib/healthLinks.ts numberingHref): the plan, open on arrival.
  const wantPlan = useSearchParams().get('numbering') === 'review';
  // A new comment's push (v0.87.0, bff lib/comments.ts conversationPush): that chapter's talk, open on arrival.
  const wantTalk = useSearchParams().get('comments');
  // Fork: a volume-complete push opens the Volumes view (components/VolumeList.tsx).
  const wantVolumes = useSearchParams().get('view') === 'volumes';
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const { isAdmin, user, status: authStatus, setSettings } = useAuth();
  // Fork: the first screen's questions asked in one request, into these same queries (lib/seriesFirstScreen.ts).
  useSeriesFirstScreen(id);
  const [editChapter, setEditChapter] = useState<Book | null>(null);
  const [culling, setCulling] = useState(false);
  // Chapters asked for from this page: `fetching` until the job is over, then `landed` for a few seconds once the
  // row exists, so the ☁ on a grey row reads as a spinner and then as a tick on the chapter that replaced it.
  const [fetching, setFetching] = useState<ReadonlySet<number>>(new Set());
  const [landed, setLanded] = useState<ReadonlySet<number>>(new Set());
  // Edit details, open on a tab: Details from its key, Reading from the Sources sheet's language Change.
  const [editing, setEditing] = useState<EditTab | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [findingMissing, setFindingMissing] = useState(false);
  // The chapters: declared here, ahead of the series' own query below, because the order reads them.
  const { data: catalog, isError: booksError } = useQuery({ ...seriesBooksQuery(id), enabled: !!id });
  // The chapter order (lib/chapterOrder.ts holds the precedence): this visit's tap, else oldest first for a series with
  // nothing read in it while the account has chosen no order (the fork's, 570f8e0a -- chapter 1 the top row on the first
  // page), else the account's (#408).
  // A tap is the order for every series, on every device, as upstream's, and also this visit's, so it wins on an unread
  // series too. Applied at once; a refused save leaves the order on screen and says so -- turning it back under the
  // reader's hand would be worse -- and the next sign-in reads what the server holds.
  const accountAsc = chapterOrderAsc(user?.settings);
  // Whether the series is unread, decided once per series when its chapters arrive (a ref, so the first list already
  // has the order and nothing re-pages a render later); reading chapter 1 mid-visit does not turn the list over.
  const unreadFor = useRef<{ id: string; unread: boolean } | null>(null);
  if (catalog && unreadFor.current?.id !== id) unreadFor.current = { id, unread: nothingRead(catalog.content) };
  const [tapped, setTapped] = useState<{ id: string; asc: boolean } | null>(null);
  const asc = seriesChapterAsc({
    tapped: tapped?.id === id ? tapped.asc : null,
    unread: unreadFor.current?.id === id && unreadFor.current.unread,
    account: accountAsc,
    chosen: chapterOrderChosen(user?.settings),
  });
  const flipOrder = () => {
    const chapterOrder = asc ? 'newest' : 'oldest';
    setTapped({ id, asc: !asc });
    setSettings({ chapterOrder });
    void api('/api/settings', { method: 'PUT', json: { chapterOrder } }).catch(() => toast(tr('Could not save'), 'error'));
  };
  const ownerId = user?.id ?? null;
  const offlineJobs = useOfflineJobs(isDesktop() ? null : ownerId);
  const seriesJobs = useMemo(() => offlineJobs.filter(job => job.seriesId === id), [offlineJobs, id]);
  const queuedBookIds = useMemo(() => new Set(seriesJobs.flatMap(job => job.bookIds)), [seriesJobs]);
  const offlineSaved = seriesJobs.reduce((n, job) => n + job.saved, 0);
  const offlineTotal = seriesJobs.reduce((n, job) => n + job.bookIds.length, 0);
  const currentChapter = seriesJobs.find(job => job.state === 'saving' && job.pagesTotal > 0);
  const pageProgress = currentChapter ? tr('{done}/{total} pages', { done: currentChapter.pagesDone, total: currentChapter.pagesTotal }) : '';
  const { data: savedChapters, refetch: refreshDownloaded } = useQuery({
    queryKey: ['series-offline-chapters', ownerId, id],
    enabled: !!ownerId && !!id && !isDesktop(), networkMode: 'always', staleTime: 0,
    queryFn: async () => (await listDownloads(ownerId)).filter(chapter => chapter.seriesId === id)
      .map(({ bookId, lastPage, lastPageAt, lastCompleted }) => ({ bookId, lastPage, lastPageAt, lastCompleted })),
  });
  const downloaded = useMemo(() => new Set(savedChapters?.map(chapter => chapter.bookId)), [savedChapters]);
  // On this device: the list, the counts and Continue follow the chapters saved here (lib/seriesDeviceFilter.ts).
  const books = useMemo(() => onDevice
    ? seriesDeviceFilter(catalog, savedChapters)
    : catalog, [catalog, onDevice, savedChapters]);
  const [choosingOffline, setChoosingOffline] = useState(false);
  useEffect(() => { setChoosingOffline(false); }, [id, ownerId]);
  const [showSummary, setShowSummary] = useState(false);
  // Ghost rows: the chapters the sources list that this server lacks. Per device, default on, because
  // "there are 12 more of these" is the news this page exists to carry; off is for a phone that only ever
  // reads what is already here.
  const [showGhosts, setShowGhosts] = useState(true);
  // Whether this device's choice has been read yet: a `?ch=` jump waits for it, or the switch arriving one render
  // later resets the chapter page under a jump that already happened (a series still cached from a minute ago).
  const [ghostsRead, setGhostsRead] = useState(false);
  useEffect(() => { setShowGhosts(readShowGhosts()); setGhostsRead(true); }, []);
  const [showAll, setShowAll] = useState(false);
  // Select mode, the library's pattern. Two sets because a chapter is picked by id and a ghost has none --
  // it is picked by number, which is what the fetch route takes. Cleared whenever the list under it
  // changes shape, so a selection can never outlive the rows it was made from.
  const [selecting, setSelecting] = useState(false);
  const [pickedBooks, setPickedBooks] = useState<Set<string>>(new Set());
  const [pickedGhosts, setPickedGhosts] = useState<Set<string>>(new Set());
  const [acting, setActing] = useState(false);
  // What a confirm acts on: the select bar's subset, or the one chapter a row's ⋯ names (v0.62.0).
  // The fork's Remove from series has its own state (`removing`, by number), as Hide has `hiding`.
  const [confirming, setConfirming] = useState<null | { what: 'delete' | 'refetch'; books: Book[] }>(null);
  // 2026-12-16 (bff lib/versionBlocks.ts): the chapter whose version an admin is about to ignore, and the versions ignored now.
  const [ignoring, setIgnoring] = useState<Book | null>(null);
  const undoNotice = useUndoNotice();
  const versionBlocks = useQuery({
    queryKey: ['series-version-blocks', id],
    queryFn: () => api<{ content: VersionBlock[] }>(`/api/admin/series/${encodeURIComponent(id)}/version-blocks`),
    enabled: !!id && isAdmin,
  });
  const blockAt = useMemo(() => {
    const m = new Map<number, VersionBlock>();
    for (const b of versionBlocks.data?.content ?? []) m.set(b.number, b);
    return m;
  }, [versionBlocks.data]);
  // The chosen chapters no source this series follows lists (bff lib/sourceLeftovers.ts): the Delete confirmation warns
  // that nothing can fetch them again. Asked when it opens; a failure warns of nothing rather than block the delete.
  const deletingIds = confirming?.what === 'delete' ? confirming.books.map((b) => b.id) : [];
  const { data: unlisted } = useQuery({
    queryKey: ['chapters-unlisted', id, deletingIds.join(',')],
    queryFn: async () => {
      const unlisted: string[] = [];
      for (const bookIds of chunkNumbers(deletingIds, 500)) {
        const result = await api<{ unlisted: string[] }>(`/api/admin/series/${encodeURIComponent(id)}/chapters/unlisted`, { json: { bookIds } });
        unlisted.push(...result.unlisted);
      }
      return { unlisted };
    },
    enabled: !!id && deletingIds.length > 0,
    retry: false,
  });
  // #240: the chapter numbers a Hide asks about -- a row's ⋯, or the select bar's -- and More's Show hidden chapters.
  const [hiding, setHiding] = useState<number[] | null>(null);
  // Fork: the chapter numbers a Remove from series asks about -- a row's ⋯, or the select bar's -- and More's Removed chapters.
  const [removing, setRemoving] = useState<number[] | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  // #396: the chapters a Block & remove asks about -- a row's ⋯, or the select bar's. `ghosts` are the ones not
  // downloaded (a listed number whose download fails); a deleted chapter shown as a ghost goes with `books`, by its id.
  const [blocking, setBlocking] = useState<{ books: Array<Pick<Book, 'id' | 'number' | 'scanlator'>>; ghosts: Ghost[] } | null>(null);
  const blockGhosts = (gs: Ghost[]) => ({
    books: gs.filter((g) => g.bookId && g.numberEnd == null).map((g) => ({ id: g.bookId!, number: g.number, scanlator: g.scanlator })),
    ghosts: gs.filter((g) => !g.bookId),
  });
  const [showHidden, setShowHidden] = useState(false);
  const [started, setStarted] = useState<StartedJob | null>(null);
  const clearPicks = () => { setPickedBooks(new Set()); setPickedGhosts(new Set()); };
  const leaveSelect = () => { setSelecting(false); clearPicks(); };
  // The four sheets and the explainer. ⚠️ At most one is open at a time, and a sheet is closed BEFORE any
  // Modal opens: `Modal`/`ConfirmDialog` are z-50 and `Sheet` z-60 inside main's stacking context, so a
  // dialog opened while a sheet is up paints under its backdrop and cannot be tapped. The explainer is a
  // Sheet too, so the (i) SWAPS it for the sources sheet (and back on close) rather than stacking: two
  // stacked sheets both listen for Escape, and one press closed both.
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [chapterSheet, setChapterSheet] = useState<{ number: number; book?: Book; ghost?: Ghost } | null>(null);
  // A version read straight from its source (the Versions sheet's Read): read-only, nothing saved (components/PreviewReader.tsx).
  const [previewing, setPreviewing] = useState<{ source: string; sourceName: string; sourceId: string; number: number } | null>(null);
  // The renumbering plan (#116), opened from the numbering notice or, for an admin, from the versions sheet.
  const [numberingSheet, setNumberingSheet] = useState<PlanMode | null>(null);
  useEffect(() => { setNumberingSheet(null); }, [id]);
  // ...or from Health, whose link names no mode: the plan of whatever waits, as the route picks it. Once per series,
  // for an admin (the routes are theirs), and `numbering` then leaves the address, as `ch` does below, so a reload
  // or Back does not open it again. After the reset above, which runs first.
  const openedPlan = useRef<string | null>(null);
  useEffect(() => {
    if (!wantPlan || !isAdmin || openedPlan.current === id) return;
    openedPlan.current = id;
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('numbering');
      window.history.replaceState(window.history.state, '', `${u.pathname}${u.search}${u.hash}`);
    } catch { /* the plan opens regardless */ }
    setNumberingSheet('next');
  }, [wantPlan, isAdmin, id]);
  // The older-chapters runs the reader unfolded, by the run's lowest number (chapterRows.ts). Hiding one
  // drops its ghosts from the picks: they leave the screen, and the same rule as `toggleGhosts` applies --
  // a row nobody can see cannot stay picked, or the bar keeps counting and Fetch acts on it.
  const [expandedRuns, setExpandedRuns] = useState<Set<number>>(new Set());
  // "Show all chapters at once" (the account's, lib/showAllChapters.ts): one page, every ghost, every run open.
  // A run the reader folds while it is on is remembered in `foldedRuns` instead -- the runs start open, so what
  // the page has to hold is the exceptions.
  const everything = showAllChaptersOn(user?.settings);
  const [foldedRuns, setFoldedRuns] = useState<Set<number>>(new Set());
  const runsOpen = useMemo(() => openRuns(everything, expandedRuns, foldedRuns), [everything, expandedRuns, foldedRuns]);
  const toggleRun = (from: number, keys: string[]) => {
    const hiding = runsOpen.has(from);
    const flip = (o: Set<number>) => { const next = new Set(o); next.has(from) ? next.delete(from) : next.add(from); return next; };
    if (everything) setFoldedRuns(flip); else setExpandedRuns(flip);
    if (hiding) setPickedGhosts((p) => { const n = new Set(p); for (const key of keys) n.delete(key); return n; });
  };
  useEffect(() => { setSelecting(false); setPickedBooks(new Set()); setPickedGhosts(new Set()); setShowAll(false); setExpandedRuns(new Set()); setFoldedRuns(new Set()); setChapterSheet(null); }, [id, asc, onDevice]);

  // The same two queries lib/seriesPrefetch.ts asks for at the click that opens this page, so the page usually mounts on
  // them rather than on its placeholders.
  const { data: series, refetch: refetchTitleArt, error: seriesError } = useQuery({ ...seriesQuery(id), enabled: !!id });
  // Gone for this reader (2026-12-02): the server answers 404 for a series removed, merged away or out of their libraries.
  const seriesFailed = (seriesError as { status?: number } | null)?.status === 404;
  // A computer's layout (lg and up): the banner hero with the title logo, the More menu. Under it the cover is the hero
  // and no logo is shown (v0.102.2), so a phone does not poll for one either.
  const wide = useWideViewport();
  useTitleArtPolling(id, series ? [series] : [], refetchTitleArt, authStatus !== 'offline' && wide);
  const { data: libraries } = useLibraries();
  // `books` (the chapters) is asked for above, with the chapter order that reads it.
  // Fork: the series' volumes and arcs, and whether this account waits for whole volumes of it (lib/volumes.ts). The
  // list shows by volume when this device chose so for this series, when a link asked, or -- never chosen -- while the
  // account waits for volumes.
  const { data: volumes } = useQuery({ ...volumesQuery(id), enabled: !!id });
  const [byVolume, setByVolume] = useState(false);
  useEffect(() => { setByVolume(wantVolumes || (volumeViewOn(id) ?? !!volumes?.waiting)); }, [id, wantVolumes, volumes?.waiting]);
  const volumesOffered = byVolume || isAdmin || !!(volumes && (volumes.volumes.length || volumes.arcs.length));
  // A saved copy may outlive its server record. Stay on this route instead of redirecting in a loop.
  useEffect(() => {
    if (onDevice && ownerId && (seriesError || booksError || books === null)) onUnavailable(!seriesError && !booksError);
  }, [onDevice, ownerId, seriesError, booksError, books, onUnavailable]);
  // v0.87.0: which chapters have talk, and how much (GET /api/series/:id/comments); nothing while `on` is false, and never
  // asked on Uchiyomi Desktop, where the route does not exist. v0.90.0: nor by an account that switched Comments and
  // reactions off (lib/comments.ts talkWantedOf).
  const talkWanted = talkWantedOf(user?.settings);
  const { data: talkData } = useQuery({
    queryKey: seriesTalkKey(id),
    queryFn: () => api<{ on: boolean; content: ChapterTalkCount[] }>(`/api/series/${id}/comments`),
    enabled: !!id && !isDesktop() && talkWanted,
    staleTime: 60_000,
  });
  const talkOn = !!talkData?.on && talkWanted;
  const talkOf = useMemo(() => new Map((talkData?.content ?? []).map((x) => [x.bookId, x])), [talkData]);
  const [talkFor, setTalkFor] = useState<string | null>(null);
  const talkedOf = useRef<string | null>(null);
  useEffect(() => {
    if (!wantTalk || !talkOn || !books || talkedOf.current === wantTalk) return;
    talkedOf.current = wantTalk;
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('comments');
      window.history.replaceState(window.history.state, '', `${u.pathname}${u.search}${u.hash}`);
    } catch { /* the sheet opens regardless */ }
    if (books.content.some((b) => b.id === wantTalk)) setTalkFor(wantTalk);
  }, [wantTalk, talkOn, books]);
  // What the sources list that the library lacks, as of the updater's last visit. A courtesy, never a
  // blocker: no retry, and an error renders no ghost rows rather than a message, because the chapters on
  // disk are the page and this is the margin note.
  const { data: listing, isFetched: listingSettled } = useQuery({
    queryKey: ['series-listing', id],
    queryFn: () => api<Listing>(`/api/series/${id}/listing`),
    enabled: !!id,
    retry: false,
  });
  const ghosts = useMemo(() => listing?.content ?? [], [listing]);
  // Whether the slow archive on this series is paused -- its own, or everyone's. Its numbers are not being fetched
  // then, and their run row says so (v0.49.1). Everyone's from the archive view the downloads poll reads (no request of
  // its own; it follows a Pause all within seconds), else from the listing: the poll is refused to a viewer who may
  // not download, and their row went on saying "being archived slowly" under the pause.
  const { data: serverJobs } = useServerDownloads();
  const archivePaused = !!listing?.archive && (listing.archive.state === 'paused'
    || (serverJobs?.archive ? serverJobs.archive.paused : listing.archive.pausedForAll === true));
  // The groups behind the supply line, the Sources & translations sheet and the group filter: one hook,
  // the route for the viewer's role (SourcesSheet.tsx says which), fetched once for all three.
  const { groups, admin: adminGroups, error: groupsError, isLoading: groupsLoading, checkedAt: groupsCheckedAt } = useSeriesGroups(id, isAdmin);
  // The copies kept beside the endorsed ones (the Versions sheet's Also keep, the Read from chooser): one cached answer for the page.
  const { data: keptData } = useKept(id);
  // Every copy of every listed number, for the `{n} versions` captions and the chapter sheet. Fetched once
  // per page as soon as there is a row to caption -- the caption needs the count before anyone opens
  // anything -- and cached for a minute, because it is one request for the whole list and the sweep that
  // changes its answer runs on the hour, not the second.
  const { data: versionsData } = useQuery({
    queryKey: ['series-versions', id],
    queryFn: () => api<Versions>(`/api/series/${id}/versions`),
    enabled: !!id && ((books?.content.length ?? 0) > 0 || ghosts.length > 0),
    staleTime: 60_000,
    retry: false,
  });
  // Every number with at least one copy: the chapter sheet lists a single copy too (it is where Fetch on a
  // ghost lives); the caption says "{n} versions" only from two up, since one copy is not a version, it is
  // the chapter.
  const versionsOf = useMemo(() => {
    const m = new Map<number, VersionCopy[]>();
    for (const v of versionsData?.content ?? []) if (v.copies.length >= 1) m.set(v.number, v.copies);
    return m;
  }, [versionsData]);
  // The group filter in the Filter sheet. `ALL_GROUPS` is the sentinel for "every group" (groupFilter.ts
  // says why a real name could not be); it resets with the series, since a group name is meaningless on
  // the next one.
  const [group, setGroup] = useState<string>(ALL_GROUPS);
  useEffect(() => { setGroup(ALL_GROUPS); }, [id]);
  // Saved pages and notes for this series. Both, because this door is the ONLY route to
  // `/moments/?series=<id>`, and that filtered view is the only place the note composer mounts -- the
  // nav, the profile verb and the palette all go to the bare `/moments`. Counting bookmarks alone left a
  // series with notes and no saved pages with no door at all, and a series with neither unable to write
  // its first note: the same trap the composer's own comment says it avoids one level down.
  // v0.60.0: the door is More's (lib/seriesActions.ts notesLabel), and the two counts are asked for once More has been
  // opened on this series -- two requests on every visit bought a line most visits never looked at. A count already
  // cached from an earlier look is shown at once.
  const [askedNotes, setAskedNotes] = useState(false);
  useEffect(() => { setAskedNotes(false); }, [id]);
  const { data: moments } = useQuery({
    queryKey: ['bookmarks', id],
    // kind=all: a starred chapter is a moment as much as a saved page is.
    queryFn: () => api<{ content: unknown[] }>(`/api/bookmarks?seriesId=${encodeURIComponent(id)}&kind=all`),
    enabled: !!id && askedNotes,
  });
  const { data: seriesNotes } = useQuery({
    queryKey: ['notes', id],
    queryFn: () => api<{ content: unknown[] }>(`/api/notes?seriesId=${encodeURIComponent(id)}`),
    enabled: !!id && askedNotes,
  });
  // fork 2026-11-24: the chapters this account starred, for the rows' star and their menus' Star / Unstar (lib/chapterStars.ts).
  const { stars, toggle: toggleStar } = useChapterStars(id);
  const notesCounts = moments && seriesNotes ? { moments: moments.content?.length ?? 0, notes: seriesNotes.content?.length ?? 0 } : null;

  // The reader's own stars are read from the series' cached payload, which a rating changes optimistically
  // (components/RatingsPanel.tsx useSeriesRating): one copy, so the panel and a refetch never disagree. AniList's word
  // beside them is the panel's as well -- said once (v0.60.0), where v0.58.0 said both up to three times on the page.
  const rating = series?.yomi?.rating ?? null;
  const rate = useSeriesRating(id);

  useEffect(() => {
    if (!ownerId || isDesktop()) return;
    const committed = () => { void refreshDownloaded(); };
    window.addEventListener('uchiyomi-offline-chapters-changed', committed);
    return () => window.removeEventListener('uchiyomi-offline-chapters-changed', committed);
  }, [ownerId, refreshDownloaded]);

  // ambient cover-art theming
  useEffect(() => {
    applyCover(series?.color);
    return () => clearCover();
  }, [series?.color]);

  // Numbers with a chapter row here: the sheet's chapter chips are solid for these, and a ghost on one of
  // them is a stale listing's, never a row (mergeRows applies the same rule; this keeps the filter's count
  // honest too). A file holding a range holds every number in it (heldBy, v0.55.2).
  const allBooks = useMemo(() => catalog?.content ?? [], [catalog]);
  const haveNumbers = useMemo(() => heldBy(allBooks), [allBooks]);
  // The whole numbers the series holds something at, for a covered row's caption (GhostRow `wholeHere`): each of a
  // range's too (wholesHeld).
  const haveWholes = useMemo(() => wholesHeld(allBooks), [allBooks]);
  // The sheet's solid chips are the LIVE rows only: a tombstone keeps its row (the ghost dedupe above is
  // right to count it -- the number is not "missing", it was deleted on purpose) but has no pages, and a
  // solid chip promises pages. Reintroduce by passing `haveNumbers` to the sheet: the chip for a pruned
  // number is solid, and tapping it lands on "Deleted from the server".
  const liveNumbers = useMemo(() => heldBy(allBooks.filter((b) => !b.pruned)), [allBooks]);
  // The admin's "Show deleted chapters as ghosts" (Listing.deletedAsGhosts): a chapter deleted on purpose leaves the
  // chapter rows and joins the ghosts (chapterRows.ts ghostOfDeleted) -- unless this device saved a copy, which keeps
  // it a chapter you can open. The dedupe above still counts it, so a listed ghost on its number is not drawn twice.
  // An ignored version (bff lib/versionBlocks.ts) stays a chapter row: it says "Ignored", and its menu holds Un-ignore.
  const asGhost = useCallback((b: Book) => listing?.deletedAsGhosts === true && deliberatelyDeleted(b) && b.prunedReason !== 'ignored' && !downloaded.has(b.id), [listing?.deletedAsGhosts, downloaded]);
  const visibleBooks = useMemo(() => onDevice ? books?.content ?? []
    : withoutBlockedDeleted(allBooks, listing?.blockedDeletedBookIds ?? [], downloaded), [onDevice, books, allBooks, listing?.blockedDeletedBookIds, downloaded]);
  const rowBooks = useMemo(() => visibleBooks.filter((b) => !asGhost(b)), [visibleBooks, asGhost]);
  // #519, Translate ahead: offered only while the server offers Translate pages (components/TranslateAhead.tsx).
  const ahead = useTranslateAhead(id);
  const aheadUnread = useMemo(() => nextUnread(rowBooks, Infinity), [rowBooks]);
  const [translatingNext, setTranslatingNext] = useState(false);
  useEffect(() => { setTranslatingNext(false); }, [id]);
  const deletedGhosts = useMemo(() => visibleBooks.filter(asGhost).map(ghostOfDeleted), [visibleBooks, asGhost]);
  const visibleGhosts = useMemo(() => (!onDevice && showGhosts ? [...ghosts.filter((g) => !haveNumbers.has(g.number)), ...deletedGhosts] : []), [onDevice, showGhosts, ghosts, haveNumbers, deletedGhosts]);
  // The names the filter offers: the groups route's, or -- when it answered with nothing (a series scanned
  // from disk, a route that is not there) -- whatever the chapters on disk name, so a hand-built library
  // with tagged files still gets the filter.
  const groupNames = useMemo(() => {
    if (groups.length) return groups.map((g) => g.name);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const b of allBooks) for (const g of groupsOfRow(b)) { const k = normGroup(g); if (!seen.has(k)) { seen.add(k); out.push(g); } }
    // The groups of the copies kept beside the endorsed ones, so the filter can find a chapter by any copy's group.
    for (const l of Object.values(keptData?.held ?? {})) for (const v of l) for (const g of groupsOfRow(v)) { const k = normGroup(g); if (!seen.has(k)) { seen.add(k); out.push(g); } }
    return out;
  }, [groups, allBooks, keptData]);
  // The filter is applied BEFORE mergeRows, so the run rows and the "Show all" fold are computed over what
  // is shown: a filter that hid 40 of 50 capped ghosts and still said "Show all 120" would be lying.
  // Whole chapters only, unless the reader flips "Show .5 & extras": chapter 0 and numbers like 12.5 or 956.99 are
  // what sources list beyond the canonical run, and they inflate the list and its count.
  // This device's "Hide read chapters" (lib/hideRead.ts), read after mount like the layout. A finished chapter (and a ghost the
  // viewer marked read) leaves the list; a part-read one stays, and so does everything unread.
  const [hideRead, setHideRead] = useState(false);
  useEffect(() => { setHideRead(hideReadOn()); }, []);
  // Read chapters fold away by default (a "Show N read chapters" key at the read end of the list) once the series is part read, so a
  // long series opens on what is left to read. Not this device's "Hide read" choice above: that one stays hidden until undone.
  const [readOpen, setReadOpen] = useState(false);
  useEffect(() => { setReadOpen(false); }, [id]);
  const readBooks = useMemo(() => rowBooks.filter((b) => b.readProgress?.completed === true).length, [rowBooks]);
  const canFoldRead = !hideRead && readBooks > 0 && readBooks < rowBooks.length;
  const hideReadNow = hideRead || (canFoldRead && !readOpen);
  const [fractions, setFractions] = useState(false);
  const wholeOnly = useCallback((n: number) => fractions || (Number.isInteger(n) && n > 0), [fractions]);
  const hasFractions = useMemo(() => allBooks.some((b) => !Number.isInteger(b.number) || b.number <= 0) || ghosts.some((g) => !Number.isInteger(g.number) || g.number <= 0), [allBooks, ghosts]);
  // A chapter matches a group when its endorsed copy or any copy kept beside it is that group's (lib/chapterCopies.ts).
  const keptMatches = useCallback((n: number) => (keptData?.held?.[String(n)] ?? []).some((v) => matchesGroup(v, group)), [keptData, group]);
  // The chapter-number box (lib/chapterNumberFilter.ts): while it holds a number, the list is the chapters it names -- read ones and extras
  // included, since a number asked for by hand is wanted whatever the other filters would hide.
  const [chNum, setChNum] = useState('');
  useEffect(() => { setChNum(''); }, [id]);
  const numMatch = useMemo(() => chapterNumberMatcher(chNum), [chNum]);
  const filteredBooks = useMemo(() => rowBooks.filter((b) => (numMatch ? numMatch(b.number) : wholeOnly(b.number) && !(hideReadNow && b.readProgress?.completed === true))
    && (group === ALL_GROUPS || matchesGroup(b, group) || keptMatches(b.number))), [rowBooks, group, wholeOnly, hideReadNow, keptMatches, numMatch]);
  // A followed source's copy (not an import, not a colored edition kept under its own key): what can be endorsed or read the series from.
  const followedSource = (sid: string | null) => !!sid && !sid.startsWith('@');
  const setMySource = async (sid: string | null) => {
    try {
      await api(`/api/series/${encodeURIComponent(id)}/my-source`, { method: 'PUT', json: { sourceId: sid } });
      void applyChange(qc, { kind: 'chapters', seriesId: id });
      toast(sid ? tr('Reading this series from {source}', { source: copyNames[sid] ?? sid }) : tr('Reading the endorsed copies'), 'success');
    } catch (e) { toast(actionFailure(e, tr('Could not save')), 'error'); }
  };
  // The version rows' menu (lib/chapterCopies.ts). Admin items: endorse, back to the main source, delete a kept copy.
  /**
   * A press on an ignored version (2026-12-21, Tim): never its file. Another copy on the server is read instead (the first the
   * accordion lists); a copy a source lists but the server does not hold yet is left to the accordion, opened, to pick; with
   * neither, a notice says there is no other copy yet.
   */
  const pressIgnored = (b: Book, copies: ChapterCopy[], accordion = false) => {
    const other = copies.find((c) => !c.ignored && c.held);
    if (other) { void readCopy(b, other); return; }
    if (accordion && copies.some((c) => !c.ignored && !c.held)) {
      setOpenCopies((prev) => new Set(prev).add(b.id));
      toast(tr('This version of chapter {number} is ignored. Another source lists the chapter: pick its copy below to download it.', { number: b.number }), 'info');
      return;
    }
    toast(tr('This version of chapter {number} is ignored, and there is no other copy of it yet. A new version downloads by itself once its source posts one.', { number: b.number }), 'info');
  };
  const copyMenu = (b: Book, c: ChapterCopy): MenuItem[] => {
    // The ignored version's own row: nothing to read or endorse; Un-ignore, for an admin, is what there is to do.
    if (c.ignored) {
      const block = blockAt.get(b.number);
      return isAdmin && block
        ? [{ label: tr('Un-ignore this version'), hook: 'unignore-version', onSelect: () => void unignoreVersion(block) }]
        : [{ label: ignoredWhy(), onSelect: () => pressIgnored(b, copiesFor(b)) }];
    }
    const mine = keptData?.mySource ?? null;
    const manual = keptData?.endorsements?.[String(b.number)] ?? null;
    const name = c.sourceName ?? tr('This server');
    return [
      c.held
        ? { label: tr('Read this version'), onSelect: () => void readCopy(b, c) }
        : { label: tr('Download and read'), onSelect: () => void readCopy(b, c) },
      { label: tr('Open in a new tab'), onSelect: () => void readCopy(b, c, { newTab: true }) },
      ...(!c.held && c.sourceId ? [{ label: tr('Download only'), onSelect: () => void readCopy(b, c, { read: false }) }] : []),
      ...(isAdmin && !c.endorsed && followedSource(c.sourceId) && (series?.sources ?? []).some((x) => x.sourceId === c.sourceId)
        ? [{ label: tr('Endorse this version'), divider: true, hook: 'endorse', title: tr('Make this copy the chapter’s file: what everyone reads unless they picked another'), onSelect: () => void endorse(b.number, c.sourceId) }] : []),
      ...(isAdmin && c.endorsed && manual
        ? [{ label: tr('Endorse the main source again'), divider: true, hook: 'endorse-main', onSelect: () => void endorse(b.number, null) }] : []),
      ...(c.held && followedSource(c.sourceId) && !c.endorsed
        ? [mine === c.sourceId
          ? { label: tr('Stop reading the series from {source}', { source: name }), divider: true, onSelect: () => void setMySource(null) }
          : { label: tr('Read the whole series from {source}', { source: name }), divider: true, onSelect: () => void setMySource(c.sourceId) }] : []),
      ...(c.endorsed && mine ? [{ label: tr('Read the endorsed copies'), divider: true, onSelect: () => void setMySource(null) }] : []),
      // One group for the filter: a joint release ("A & B") filters by its first, the way the group select lists them.
      ...((() => { const g = c.group ? groupsOfRow({ scanlator: c.group })[0] : null; return g
        ? [group !== ALL_GROUPS && normGroup(group) === normGroup(g)
          ? { label: tr('Show every group'), divider: true, onSelect: () => setGroup(ALL_GROUPS) }
          : { label: tr('Show only {group}', { group: g }), divider: true, onSelect: () => setGroup(g) }] : []; })()),
      ...(isAdmin && c.held && !c.endorsed && c.sourceId ? [{
        label: tr('Delete this copy'), divider: true, danger: true, hook: 'drop-copy',
        onSelect: async () => {
          try {
            await api(`/api/admin/series/${encodeURIComponent(id)}/versions/drop`, { method: 'POST', json: { number: b.number, sourceId: c.sourceId } });
            void applyChange(qc, { kind: 'chapters', seriesId: id });
            toast(tr('Copy deleted'), 'success');
          } catch (e) { toast(actionFailure(e, tr('Could not delete this copy')), 'error'); }
        },
      }] : []),
    ];
  };
  const filteredGhosts = useMemo(() => visibleGhosts.filter((g) => (numMatch ? numMatch(g.number) : wholeOnly(g.number) && !(hideReadNow && g.read === true))
    && (group === ALL_GROUPS || matchesGroup(g, group))), [visibleGhosts, group, wholeOnly, hideReadNow, numMatch]);
  // The list, in the list's direction: chapters on disk and, between them, the ghosts (see chapterRows.ts).
  // The chapters on the server, and apart from them what is only listed by a source ("Not downloaded yet", a group of its own under the
  // list): mixed in, the grey rows made the list longer and shifted it as the sources' listing arrived.
  const rows = useMemo(() => mergeRows(filteredBooks, [], asc, showAll || everything, runsOpen), [filteredBooks, asc, showAll, everything, runsOpen]);
  const ghostRows = useMemo(() => mergeRows([], filteredGhosts, asc, showAll || everything, runsOpen), [filteredGhosts, asc, showAll, everything, runsOpen]);
  const [ghostsOpen, setGhostsOpen] = useState(false);
  useEffect(() => { setGhostsOpen(false); }, [id]);
  // A series with no chapters at all (a "Nothing yet" add) has one thing to show: the run of older chapters
  // under its floor, which is every number the source lists. It opens unfolded, once per series AND
  // direction -- a ref, not an effect on `rows`, or Hide would be undone by the next listing refetch.
  // ⚠️ Keyed by `asc` too: the effect above folds every run on Newest/Oldest, and a key of `id` alone let
  // it re-open nothing, so one tap on the sort left the page with a single folded run row and no other
  // content until the reader found Show.
  const defaultedRun = useRef<string | null>(null);
  useEffect(() => {
    const key = `${id}:${asc}`;
    if (!series || series.booksCount !== 0 || !ghosts.length || defaultedRun.current === key) return;
    defaultedRun.current = key;
    setExpandedRuns(new Set(mergeRows([], ghosts, true, true).filter((r) => r.kind === 'run').map((r) => (r as Extract<typeof r, { kind: 'run' }>).from)));
  }, [series, ghosts, id, asc]);
  // For the per-chapter `via {source}` caption: which source each id is, and which one is the series' own.
  // A chapter fetched through "Find missing chapters" carries the adapter it came from without that source
  // being followed, so the names come from the full source list too -- never the raw id, which for an
  // extension is a nineteen-digit number nobody can read. ⚠️ Only for a viewer who may download: the route
  // answers 403 to everyone else, which was one failed request per visit for a member without download
  // rights; their names come from `series.sources` and the listing's `sourceName`.
  const { data: allSources } = useQuery({
    queryKey: ['sources'],
    queryFn: () => api<{ content: { id: string; name: string }[] }>('/api/sources'),
    staleTime: 60_000,
    enabled: canDownload(user) && (books?.content ?? []).some((b) => !!b.sourceId),
  });
  const sourceNames = useMemo(() => ({
    ...Object.fromEntries((allSources?.content ?? []).map((s) => [s.id, s.name])),
    ...Object.fromEntries((series?.sources ?? []).map((s) => [s.sourceId, s.name])),
  }), [series, allSources]);
  const primarySource = series?.sources?.find((s) => s.primary)?.sourceId;

  // The copies of each chapter (lib/chapterCopies.ts) -- held, and listed by a source but not here yet -- drawn as an accordion under a
  // chapter with two or more. Folded by default, so the list stays one line a chapter; `{n} versions` at the row's end unfolds it.
  // Per visit, by book id. `fetchingCopy`: the listed copy being downloaded to read, `${bookId}|${sourceId}`.
  const [openCopies, setOpenCopies] = useState<Set<string>>(() => new Set());
  useEffect(() => { setOpenCopies(new Set()); }, [id]);
  const [fetchingCopy, setFetchingCopy] = useState<string | null>(null);
  const copyNames = useMemo((): Record<string, string> => ({ '@imported': tr('Imported file'), ...Object.fromEntries((keptData?.sources ?? []).map((x) => [x.sourceId, x.name])), ...sourceNames }), [keptData, sourceNames]);
  const stampedSet = useMemo(() => new Set(keptData?.stampedEndorsed ?? []), [keptData]);
  const copiesFor = (b: Book): ChapterCopy[] => copiesOf(b, keptData?.held?.[String(b.number)], {
    names: copyNames, coloredSource: keptData?.coloredSource ?? null, coloredName: keptData?.coloredRef?.sourceName ?? null,
    mySource: keptData?.mySource ?? null, pick: keptData?.picks?.[b.id] ?? null, stampedEndorsed: stampedSet.has(b.number),
  }, versionsOf.get(b.number));
  // Read one copy: this account's pick for the chapter is saved first (PUT /api/books/:id/my-version), so the reader -- and OPDS and
  // Mihon after it -- are served that copy; then the reader opens.
  const readCopy = async (b: Book, c: ChapterCopy, opts: { read?: boolean; newTab?: boolean } = {}) => {
    // A new tab is opened now, on the click itself, so a popup blocker lets it through; it is pointed at the reader once the pick is saved.
    const tab = opts.newTab ? window.open('about:blank', '_blank') : null;
    const sent = { to: false };
    try { await readCopyIn(b, c, opts, tab, sent); } finally { if (tab && !sent.to) tab.close(); }
  };
  const readCopyIn = async (b: Book, c: ChapterCopy, opts: { read?: boolean }, tab: Window | null, sent: { to: boolean }) => {
    const kept = (keptData?.held?.[String(b.number)] ?? []).map((v) => v.sourceId);
    // A copy a source lists and the server does not hold: download it beside the endorsed one first (POST versions/fetch), then read it.
    if (!c.held && c.sourceId) {
      if (fetchingCopy) return;
      setFetchingCopy(`${b.id}|${c.sourceId}`);
      try {
        toast(tr('Downloading this copy…'), 'info', { busy: true, key: 'fetch-copy' });
        const r = await api<{ result: string }>(`/api/series/${encodeURIComponent(id)}/versions/fetch`, { method: 'POST', json: { number: b.number, sourceId: c.sourceId } });
        await applyChange(qc, { kind: 'chapters', seriesId: id });
        if (r.result === 'is_endorsed') { toast(tr('This copy is the one on the server'), 'info', { key: 'fetch-copy' }); c = { ...c, held: true, endorsed: true, sourceId: null }; }
        else if (r.result !== 'kept' && r.result !== 'already') { toast(tr('Could not download this copy'), 'error', { key: 'fetch-copy' }); return; }
        else { toast(tr('Copy downloaded'), 'success', { key: 'fetch-copy' }); kept.push(c.sourceId!); }
      } catch (e) { toast(actionFailure(e, tr('Could not download this copy')), 'error', { key: 'fetch-copy' }); return; }
      finally { setFetchingCopy(null); }
    }
    if (opts.read === false) return;
    const want = pickFor(c, keptData?.mySource ?? null, kept);
    if ((keptData?.picks?.[b.id] ?? null) !== want) {
      try {
        await api(`/api/books/${encodeURIComponent(b.id)}/my-version`, { method: 'PUT', json: { sourceId: want } });
        void applyChange(qc, { kind: 'chapters', seriesId: id });
      } catch (e) { toast(actionFailure(e, tr('Could not open this copy')), 'error'); return; }
    }
    if (tab) { tab.opener = null; tab.location.href = `/reader/?book=${b.id}`; sent.to = true; return; }
    router.push(`/reader/?book=${b.id}`);
  };
  // The supply line's facts. `checkedAt`: the groups route's, or the listing's when the route did not send
  // one, or the source row's -- all the same `series_listing` check. `notHere` counts what the sweep would
  // take (the old "behind" semantics); the older run under the floor is the run row's to say, and a covered
  // number is another split of a chapter that is here (v0.50.0). Settled =
  // the three queries behind it have answered or failed, so the line does not rewrite itself as they land.
  const supplyChecked = groupsCheckedAt ?? listing?.checkedAt ?? series?.sources?.find((s) => s.primary)?.checkedAt ?? null;
  const supplyLoaded = !!series && !!listingSettled && !groupsLoading;
  const supplyInput = useMemo(() => ({
    sources: series?.sources ?? [],
    groups: groups.map((g) => g.name),
    notHere: ghosts.filter((g) => countsAsBehind(g) && !haveNumbers.has(g.number)).length,
    listedTotal: ghosts.length,
    booksCount: series?.booksCount ?? 0,
    checkedAt: supplyChecked,
    autoUpdate: series?.autoUpdate !== false,
    groupsError: !!groupsError,
    isAdmin,
  }), [series, groups, ghosts, haveNumbers, supplyChecked, groupsError, isAdmin]);
  const supplyPhone = useMemo(() => supplyLine(supplyInput, false), [supplyInput]);
  const supplyWide = useMemo(() => supplyLine(supplyInput, true), [supplyInput]);

  // The reading button's one choice (lib/continueLabel.ts, v0.60.0): the chapter part-read, the next one after the
  // highest finished, the first -- or nothing to read. It opened the lowest unfinished chapter under "Start reading"
  // even after chapters 1 to 10 were read. A chapter the server deleted has no pages to open -- unless this device
  // saved a copy, in which case that copy is the last one and opening it is right. Without this, "Continue" on a
  // series whose next unread chapter was pruned opened straight onto "Chapter deleted".
  const reading = useMemo(() => {
    const openable = (b: Book) => !b.pruned || downloaded.has(b.id);
    // Ongoing by the status, or -- with no status saying either way -- by a chapter out in the last half year (lib/activity.ts).
    const newest = (books?.content ?? []).reduce<string | null>((m, b) => { const d = b.metadata?.releaseDate; return d && (!m || d > m) ? d : m; }, null);
    const opts = { ongoing: seriesLikelyOngoing(series?.metadata?.status, newest) };
    // Continue follows the list's "Show .5 & extras" (2026-11-18): with extras hidden it never sends the reader to a chapter 8.16 the list
    // does not show. A series of nothing but extras still has something to continue with.
    const shown = continueChoice(books?.content ?? [], (b: Book) => openable(b) && wholeOnly(b.number), opts);
    // Keep reading's pick for this series first (review #10, lib/continueLabel.ts continueWithPick): one resolver for both.
    // An extra the list hides is not offered here either (the 2026-11-18 rule above): the list then decides.
    return continueWithPick(books?.content ?? [], series?.continueBookId, (b: Book) => openable(b) && wholeOnly(b.number),
      () => (shown.kind !== 'none' ? shown : continueChoice(books?.content ?? [], openable, opts)));
  }, [books, downloaded, series?.metadata?.status, series?.continueBookId, wholeOnly]);
  const resumeBook = reading.book;
  // Caught up on an ongoing series, and no source lists anything past it yet: one dashed row for the chapter that is not out, at the newest
  // end of the list, with the Notify me key (2026-11-18; the owner: never while anything is left to read).
  const nextNumber = reading.kind === 'caughtup' && reading.book ? Math.floor(Math.max(...(books?.content ?? []).map((b) => b.number), reading.book.number)) + 1 : null;
  const nextPlaceholder = nextNumber !== null && !ghosts.some((g) => g.number >= nextNumber) && !numMatch ? (
    <div data-next-placeholder className="flex items-center gap-3 border-b border-ink-800/70 py-2.5 lg:-mx-2 lg:px-2">
      <div aria-hidden className="h-14 w-10 shrink-0 rounded-lg border border-dashed border-ink-600" />
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full border border-dashed border-ink-500" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-fog-300">{tr('Ch. {n}', { n: nextNumber })}</p>
        <p className="text-xs text-fog-500">{tr('Not out yet')}</p>
      </div>
      <FollowButton inline seriesId={id} favorite={series?.yomi?.favorite} />
    </div>
  ) : null;
  // The list and Continue follow the device filter. Downloads still target the whole series.
  const pickerReading = useMemo(() => choosingOffline && onDevice && books
    ? deviceDownloadChoice(allBooks, books.content)
    : reading, [choosingOffline, onDevice, books, allBooks, reading]);

  // The list a page at a time (lib/chapterPages.ts). It opens on the page holding `resumeBook`, so a reader
  // on chapter 956 lands among the 900s, and then STAYS there: the page is decided once per series, sort and
  // filter, when the chapters and the sources' listing have both arrived (its ghost rows land between
  // chapters and would shift a page picked before them). Following Continue live made the list jump away
  // from what the reader was doing -- expanding an older-chapters run or "Show all" inserts rows ahead of
  // it, and "Mark all read" sends Continue back to chapter 1.
  // This device's choice of the compact chapter list (lib/compactChapters.ts), read after mount: the static
  // export renders without localStorage, and the default row is the one to render until we know.
  const [compact, setCompact] = useState(true);
  useEffect(() => { setCompact(compactChaptersOn()); }, []);
  // This device's chapter layout (#214, lib/chapterView.ts), read after mount: the static export renders
  // without localStorage, and the default is the one to render until the client knows.
  const [view, setView] = useState<ChapterView>('list');
  useEffect(() => { setView(chapterViewOn()); }, []);
  const [chapterPage, setChapterPage] = useState<number | null>(null);
  // A long list shows its first FOLD_SHOW rows and a "Show N more" key; anything that needs a row further down (Jump to, a link to a
  // chapter, a chip in Sources) opens it first. Per visit: a series opens folded again.
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => { setListOpen(false); }, [id]);
  useEffect(() => { setChapterPage(null); }, [id, asc, group, showGhosts, hideRead, onDevice]);
  // Every row on one page when the account asked for the whole list (pageSizeFor): the pager then has one page and
  // is not drawn, and every turn-to-a-page below lands on page 0.
  const pageSize = pageSizeFor(everything, rows.length);
  const autoPage = useMemo(() => (resumeBook ? pageOf(rows, (r) => r.kind === 'book' && r.book.id === resumeBook.id, pageSize) : 0), [rows, resumeBook, pageSize]);
  useEffect(() => { if (chapterPage === null && books && listingSettled) setChapterPage(autoPage); }, [chapterPage, books, listingSettled, autoPage]);
  // A link to ONE chapter -- Health's Open (lib/healthLinks.ts) -- turns the list to that chapter's page, brings
  // the row into view and lights it for a moment. A number the library does not hold (a gap) lands on the chapter
  // just before it, where the gap begins. Once, when the chapters and the sources' listing have both arrived --
  // declared after the effect above, so its page wins over Continue's -- and `ch` then leaves the URL (the
  // router's own history state kept), so a reload or Back does not jump again.
  const [litCh, setLitCh] = useState<number | null>(null);
  const jumpedTo = useRef<string | null>(null);
  useEffect(() => {
    if (wantCh === null || !ghostsRead || !books || !listingSettled) return;
    const key = `${id}:${wantCh}`;
    if (jumpedTo.current === key) return;
    jumpedTo.current = key;
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('ch');
      window.history.replaceState(window.history.state, '', `${u.pathname}${u.search}${u.hash}`);
    } catch { /* the jump happens regardless */ }
    const held = rows.flatMap((r) => (r.kind === 'book' ? [r.book.number] : []));
    const n = landingNumber(held, wantCh);
    const i = n === null ? -1 : rows.findIndex((r) => r.kind === 'book' && r.book.number === n);
    if (n === null || i < 0) return;
    setChapterPage(Math.floor(i / pageSize));
    setListOpen(true);
    setLitCh(n);
    const still = effectsReduced() || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Two frames: the page switch renders first, then the row exists to scroll to. getElementById, not a
    // selector: `ch-12.5` is not a valid one.
    requestAnimationFrame(() => requestAnimationFrame(() =>
      document.getElementById(`ch-${n}`)?.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' })));
  }, [wantCh, ghostsRead, id, books, listingSettled, rows, pageSize]);
  useEffect(() => {
    if (litCh === null) return;
    const t = setTimeout(() => setLitCh(null), 2600);
    return () => clearTimeout(t);
  }, [litCh]);
  const shownPage = clampPage(chapterPage ?? autoPage, rows.length, pageSize);
  const pages = pageCount(rows.length, pageSize);
  const listedChapters = useMemo(() => [...rows, ...ghostRows].filter((r) => r.kind === 'book' || r.kind === 'ghost').length, [rows, ghostRows]);
  const pageRows = useMemo(() => pageSlice(rows, shownPage, pageSize), [rows, shownPage, pageSize]);
  // The columns' width, from the titles on THIS page (lib/chapterColumns.ts): a series of short names keeps its many
  // columns, long names get fewer, wider ones, up to a limit. Measured after mount and once the fonts are in, because
  // the static export has no canvas and the first measure may be in the fallback font; null is the old fixed 250 px.
  const [colW, setColW] = useState<number | null>(null);
  useEffect(() => {
    if (view !== 'columns') { setColW(null); return; }
    let dead = false;
    const measure = () => {
      let widest = 0;
      for (const r of pageRows) {
        let title = '';
        let caption = '';
        if (r.kind === 'book') {
          const n = chapterName(r.book);
          title = chapterLabel(r.book) + (n ? ` · ${n}` : '');
          caption = r.book.scanlator ?? '';
        } else if (r.kind === 'ghost') {
          const t = r.ghost.title?.trim() ?? '';
          title = chapterLabel({ number: r.ghost.number, numberEnd: r.ghost.numberEnd }) + (t && !/^(ch(apter)?\.?\s*)?[\d.]+$/i.test(t) ? ` · ${t}` : '');
          caption = r.ghost.scanlator ?? '';
        } else continue;
        widest = Math.max(widest, textWidth(title, 14), textWidth(caption, 11));
      }
      const pointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches === true;
      if (!dead) setColW(chapterColumnWidth(widest, rowChrome(compact && pointer)));
    };
    measure();
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fonts && fonts.status !== 'loaded') void fonts.ready.then(() => { resetTextWidth(); if (!dead) measure(); });
    return () => { dead = true; };
  }, [pageRows, view, compact]);
  // A chip in Sources & translations jumps to a chapter's row, which may be on another page: turn to it
  // first. A number with no row (folded into a run, or filtered out) leaves the page as it is.
  const showChapter = (n: number) => {
    const i = rows.findIndex((r) => (r.kind === 'book' && r.book.number === n) || (r.kind === 'ghost' && r.ghost.number === n));
    if (i >= 0) { setChapterPage(Math.floor(i / pageSize)); setListOpen(true); }
    else if (ghostRows.some((r) => r.kind === 'ghost' && r.ghost.number === n)) setGhostsOpen(true);
  };
  const chaptersTop = useRef<HTMLDivElement>(null);
  const goPage = (p: number, scroll: boolean) => {
    setChapterPage(clampPage(p, rows.length, pageSize));
    if (scroll) chaptersTop.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  // Filed into an 18+ library with Show 18+ off: the series is hidden from every listing now, so leave its page too.
  const back = () => window.history.length > 1 ? router.back()
    : router.push(onDevice ? deviceLibraryHref(undefined, undefined, params.get('returnTo') ?? '') : '/');

  const saveGenres = async (genres: string[]) => {
    if (!series || !isAdmin) return;
    try {
      await api(`/api/admin/series/${id}/meta`, { method: 'PUT', json: metaBody({ ...seedMeta(series), genres }) });
      void applyChange(qc, { kind: 'series', seriesId: id });
    } catch (e) { toast(msgOf(e, tr('Could not save that')), 'error'); }
  };

  const showOfflineDownloads = () => router.push('/downloads/');

  const saveOffline = async (bookIds: string[]) => {
    if (!ownerId || getCurrentUser() !== ownerId || !series || !bookIds.length) return false;
    try {
      await queueOfflineChapters(ownerId, id, series.metadata?.title || series.name, bookIds);
      return true;
    } catch {
      if (getCurrentUser() === ownerId) toast(tr('Could not queue these chapters'), 'error');
      return false;
    }
  };

  const toggleDownload = async (bookId: string) => {
    if (!ownerId || getCurrentUser() !== ownerId) return;
    if (downloaded.has(bookId)) {
      await deleteDownload(bookId, ownerId);
      if (getCurrentUser() === ownerId) await refreshDownloaded();
    } else if (queuedBookIds.has(bookId)) {
      showOfflineDownloads();
    } else {
      await saveOffline([bookId]);
    }
  };

  // Manual read marks (lib/liveUpdates.ts markBooks): the rows darken, the counts and Continue move at once; the writes go
  // through the progress endpoint the reader uses, `silent` so a backlog marked by hand is not "read this week", a few at a
  // time; anything refused is put back; then every place that draws read state is refreshed (Tim, 2026-12-21: Mark previous
  // as read showed nothing until a reload).
  const setRead = async (targets: Book[], completed: boolean) => {
    const actor=user?.id;if(!actor || getCurrentUser()!==actor)return;
    const failed = await markBooks(qc, id, targets, completed, actor);
    if (failed) toast(tr('Could not mark — try again when online'), 'error');
    // The device reader opens the saved copy, including its progress.
    if (onDevice) {
      for (const b of targets) {
        if (getCurrentUser() !== actor) break;
        await noteOfflineProgress(b.id, completed ? b.media.pagesCount || 1 : 0, completed, actor).catch(() => {});
      }
      if (getCurrentUser() === actor) void refreshDownloaded();
    }
  };
  /**
   * The same for chapters the server does not hold (#69): they have no book id for the progress endpoint,
   * so they go by number to their own route, in chunks of its cap (MARK_CHUNK). Neither writes a reading
   * event. ⚠️ No offline outbox: the outbox replays `/api/books/:id/progress` and a ghost has no book, so a
   * failure says so instead of pretending it will sync later. The caches are invalidated either way -- a
   * chunk that landed before a failure is still a change -- the books' too, because a number that landed
   * since the page loaded is marked on its chapter row by the server. Resolves to whether every chunk was
   * accepted.
   */
  const markGhosts = async (numbers: number[], completed: boolean): Promise<boolean> => {
    let ok = true;
    try {
      for (const chunk of chunkNumbers(numbers, MARK_CHUNK)) {
        await api(`/api/series/${id}/listing-progress`, { method: completed ? 'POST' : 'DELETE', json: { numbers: chunk } });
      }
    } catch {
      ok = false;
      toast(tr('Could not mark — try again when online'), 'error');
    }
    void applyChange(qc, { kind: 'read', seriesId: id });
    return ok;
  };
  const markGhost = async (ghost: Ghost, completed: boolean) => {
    // A deliberate tombstone still has its original book row and progress. Keep duplicate chapter numbers
    // distinct by writing through that stable id; source-only ghosts have no book and keep the number route.
    if (ghost.bookId) {
      const book = allBooks.find((b) => b.id === ghost.bookId);
      if (!book) return;
      await setRead([book], completed);
      toast(completed ? tr('Marked read') : tr('Marked unread'), 'success');
      return;
    }
    if (await markGhosts([ghost.number], completed)) toast(completed ? tr('Marked read') : tr('Marked unread'), 'success');
  };
  const markChapter = async (b: Book, mode: 'read' | 'unread' | 'previous') => {
    if (mode === 'previous') {
      // Every chapter before this one, a file holding a range only when ALL of it is (its end, v0.55.2): marking
      // before chapter 5 must not mark a `03-07` file's 5 to 7 read.
      const prev = (books?.content ?? []).filter((x) => lastOf(x) < b.number && !x.readProgress?.completed);
      if (!prev.length) { toast(tr('Nothing before this chapter is unread')); return; }
      // One card, in one language: the result takes the busy card's place (the same key), so both are translated.
      toast(markingText(prev.length), 'info', { busy: true, key: 'mark-read' });
      await setRead(prev, true);
      toast(tr('Marked {n} read', { n: prev.length }), 'success', { key: 'mark-read' });
    } else {
      await setRead([b], mode === 'read');
      toast(mode === 'read' ? tr('Marked read') : tr('Marked unread'), 'success');
    }
  };
  // Deliberately the WHOLE list, not the group filter's subset: "Mark all read" is a statement about the
  // series, and a reader who filtered to one group to look at it did not thereby decide the other groups'
  // chapters are unread. Select mode is the way to mark a subset.
  // ⚠️ And the chapters on this server ONLY, never the grey rows (#69): a series listing 800 chapters would
  // otherwise tick all 800 with one tap -- and a contiguous run of ticks is exactly what the trackers are
  // told. Marking chapters the server does not hold is a choice made row by row or in select mode.
  // Reintroduce by adding the ghosts to `todo`: "Mark all read never touches the grey rows" in
  // seriesPage.test.ts fails.
  const markAllRead = async () => {
    const todo = (books?.content ?? []).filter((b) => !b.readProgress?.completed);
    if (!todo.length) { toast(tr('Everything is already read'), 'success'); return; }
    toast(markingText(todo.length), 'info', { busy: true, key: 'mark-read' });
    await setRead(todo, true);
    toast(todo.length === 1 ? tr('Marked 1 chapter read') : tr('Marked {n} chapters read', { n: todo.length }), 'success', { key: 'mark-read' });
  };
  // "Fetch names" (admin): the dialog (components/ChapterNamesDialog.tsx) -- which sources carry this series, a preview of the names
  // each would give, and a tick per chapter. `false` is closed, `null` is the whole series, a list is the chapters selected.
  const [namesFor, setNamesFor] = useState<number[] | null | false>(false);
  // Review #9: the chapter bar's ⋯ on a phone -- the list actions the bar leaves out there (sm:hidden keys above).
  const listMenu = useContextMenu(() => [
    { label: tr('Mark all read'), onSelect: () => { void markAllRead(); } },
    ...((hideRead || readCount.read > 0) ? [{ label: hideRead ? tr('Show read') : tr('Hide read'), onSelect: () => { const next = !hideRead; setHideRead(next); setHideReadOn(next); } }] : []),
    ...(isAdmin ? [{ label: tr('Fetch names'), divider: true, onSelect: () => setNamesFor(null) }] : []),
  ], { label: tr('More list actions') });
  // "Mark all unread" (More, v0.60.0): the request a series card's menu makes (components/SeriesMenu.tsx), so the two say
  // the same. The route deletes this reader's progress on every chapter of the series, and the marks on its grey rows
  // with it -- unread means those too -- and tells no tracker: a tracker left ahead is the safe direction.
  const markAllUnread = async () => {
    if (onDevice) {
      if (!books?.content.length) return;
      await setRead(books.content, false);
      toast(tr('Marked unread'), 'success');
      return;
    }
    try {
      const { applied } = await api<{ applied: number }>('/api/library/bulk/read', { json: { seriesIds: [id], completed: false } });
      if (applied) toast(tr('Marked unread'), 'success');
      else toast(tr('That series is no longer in the library'), 'error');
    } catch (error) { toast(requestFailure(error) ?? tr('Could not mark this series as unread.'), 'error'); }
    void applyChange(qc, { kind: 'read', seriesId: id });
  };

  const openOfflinePicker = () => setChoosingOffline(true);
  // ⚠️ The Offline key's tap is still "Save all offline", as it was before the chapter picker: one tap saves every
  // chapter this device lacks. The picker is an addition, under More → Chapters → Choose chapters to save offline.
  // Making the key open the picker would turn a one-tap save into a dialog for everyone who already uses it.
  // A pruned chapter has no pages left on the server, so it is skipped silently, as it always was.
  const saveAllOffline = async () => {
    if (!catalog || !savedChapters) return;
    const todo = inReadingOrder(catalog.content).filter(b => !b.pruned && !downloaded.has(b.id) && !queuedBookIds.has(b.id));
    if (!todo.length) { toast(tr('Everything is already saved offline'), 'success'); return; }
    await saveOffline(todo.map(b => b.id));
  };

  // ---- select mode -------------------------------------------------------------------------------
  const ghostKey = (g: Ghost) => g.bookId ? `book:${g.bookId}` : `number:${g.number}`;
  // Shift+click ticks (or unticks, as the clicked row is not yet / already ticked) every row between the last one
  // clicked and this one, on the rows the person can see: the filtered list, in the order it is drawn. A ghost is
  // held by its own key, not its number, so two tombstones sharing a number stay separate picks.
  const lastPick = useRef<string | null>(null);
  const pickRow = (key: string, shift: boolean) => {
    const keys = rows.flatMap((r) => (r.kind === 'book' ? [`b:${r.book.id}`] : r.kind === 'ghost' ? [`g:${ghostKey(r.ghost)}`] : []));
    const isOn = (k: string) => (k[0] === 'b' ? pickedBooks.has(k.slice(2)) : pickedGhosts.has(k.slice(2)));
    const a = shift && lastPick.current ? keys.indexOf(lastPick.current) : -1;
    const z = keys.indexOf(key);
    const span = a >= 0 && z >= 0 ? keys.slice(Math.min(a, z), Math.max(a, z) + 1) : [key];
    const on = !isOn(key);
    setPickedBooks((p) => { const n = new Set(p); for (const k of span) if (k[0] === 'b') on ? n.add(k.slice(2)) : n.delete(k.slice(2)); return n; });
    setPickedGhosts((p) => { const n = new Set(p); for (const k of span) if (k[0] === 'g') on ? n.add(k.slice(2)) : n.delete(k.slice(2)); return n; });
    lastPick.current = key;
  };
  const selectBooks = (ids: string[], ghostsToo: boolean) => {
    setPickedBooks(new Set(ids));
    setPickedGhosts(ghostsToo ? new Set(filteredGhosts.map(ghostKey)) : new Set());
  };
  const toggleGhosts = () => {
    const next = !showGhosts;
    setShowGhosts(next);
    try { localStorage.setItem(SHOW_GHOSTS_KEY, next ? 'on' : 'off'); } catch { /* private mode: the session still has it */ }
    // Rows that are no longer on screen cannot stay picked, or Fetch would act on what nobody can see.
    if (!next) setPickedGhosts(new Set());
  };
  // From the FILTERED lists: a pick the group filter has hidden is neither counted nor acted on, so the
  // toolbar's "{n} selected" is the number of rows the person can see ticked. The pick itself survives in
  // its set, and comes back when the filter is widened again.
  const pickedBookList = useMemo(() => filteredBooks.filter((b) => pickedBooks.has(b.id)), [filteredBooks, pickedBooks]);
  const pickedGhostList = useMemo(() => filteredGhosts.filter((g) => pickedGhosts.has(ghostKey(g))), [filteredGhosts, pickedGhosts]);
  // Each action's eligible subset. A button acts on its subset, never on the whole selection, and is
  // disabled when the subset is empty -- so picking three chapters and a ghost never makes Fetch try the
  // chapters. Mark read / Mark unread are the two that take BOTH kinds since #69 (bulkMark).
  const saveable = pickedBookList.filter((b) => !b.pruned && !downloaded.has(b.id) && !queuedBookIds.has(b.id));
  const fetchable = pickedGhostList.filter((g) => g.why !== 'blocked');
  const refetchable = pickedBookList.filter((b) => b.owned);
  // ⚠️ NOT filtered by `owned`. The server classifies each id and answers with a reason per skip, and the
  // toast below repeats it -- "3 skipped: not downloaded by Uchiyomi" is the one line that explains why a
  // hand-assembled library (86 % of the chapters on a real install) cannot be deleted from here. Filtering
  // here made that toast dead code: the ids never reached the server, and picking only such chapters
  // greyed the button out with no hint at all. Only tombstones are dropped, since there is no file to
  // delete and the server would say `already_pruned` for every one of them. Reintroduce by adding
  // `b.owned &&` back: pick a /library chapter and the delete says "0 deleted" -- or nothing.
  const deletable = pickedBookList.filter((b) => !b.pruned);
  // Block & remove (#396): what the purge may take -- single-chapter files Uchiyomi downloaded, deleted ones too.
  // Chapters not downloaded too: a wrong number whose download keeps failing has no file, only its listing.
  const blockable = pickedBookList.filter((b) => b.owned && b.numberEnd == null);
  const blockableGhosts = pickedGhostList.filter((g) => g.numberEnd == null);
  // #240: the picked chapters' and grey rows' numbers, each once -- a hide is by number -- never a file holding a range.
  const hideable = useMemo(() => [...new Set([
    ...pickedBookList.filter((b) => b.numberEnd == null).map((b) => b.number),
    ...pickedGhostList.filter((g) => g.numberEnd == null).map((g) => g.number),
  ])].sort((a, b) => a - b), [pickedBookList, pickedGhostList]);
  const pickedCount = pickedBookList.length + pickedGhostList.length;
  const allPicked = pickedCount > 0 && pickedCount === filteredBooks.length + filteredGhosts.length;
  const selectAllChapters = () => {
    if (allPicked) { clearPicks(); return; }
    // The active group filter and the Show chapters not on the server switch define the selection,
    // across every chapter page. Collapsed missing-chapter runs represent selectable chapters too.
    setPickedBooks(new Set(filteredBooks.map((b) => b.id)));
    setPickedGhosts(new Set(filteredGhosts.map(ghostKey)));
  };
  // The select bar on the notices' layer stack (lib/layers.ts), measured: it wraps to three rows at 390 px,
  // and a notice has to rise above whichever height it has.
  const toolbarRef = useRef<HTMLDivElement>(null);
  useLayer('toolbar', selecting, { ref: toolbarRef });

  const [extrasBusy, setExtrasBusy] = useState(false);
  const setExtras = async (show: boolean) => {
    setExtrasBusy(true);
    try {
      await api(`/api/admin/series/${encodeURIComponent(id)}`, { method: 'PATCH', json: { hideNotices: !show } });
      invalidateChapters();
      toast(show ? tr('Notice chapters shown') : tr('Notice chapters hidden'), 'success');
    } catch (e) { toast(msgOf(e, tr('Could not save')), 'error'); }
    setExtrasBusy(false);
  };
  const invalidateChapters = () => {
    void applyChange(qc, { kind: 'chapters', seriesId: id });
  };
  // Ignore this version (bff lib/versionBlocks.ts): the file goes aside with Undo, and the version stays out until its source
  // publishes another. Un-ignore puts the file back while Undo still can, else lets the next check fetch it again.
  const ignoreVersion = async (b: Book) => {
    setActing(true);
    try {
      const r = await api<{ ok: boolean; undo?: { runId: string; done: number } }>(
        `/api/admin/series/${encodeURIComponent(id)}/chapters/ignore-version`, { method: 'POST', json: { bookId: b.id } });
      undoNotice(tr('Chapter {number}: this version is ignored until its source publishes a different one', { number: b.number }), handUndoOf(r));
    } catch (e) { toast(msgOf(e, tr('Could not ignore this version')), 'error'); }
    invalidateChapters();
    setActing(false);
    setIgnoring(null);
  };
  const unignoreVersion = async (v: VersionBlock) => {
    try {
      const r = await api<{ ok: boolean; restored: boolean }>(
        `/api/admin/series/${encodeURIComponent(id)}/chapters/unignore-version`, { method: 'POST', json: { blockId: v.id } });
      toast(r.restored ? tr('Chapter {number} is back', { number: v.number }) : tr('Chapter {number} is no longer ignored: the next check fetches it if its source still lists it', { number: v.number }), 'success');
    } catch (e) { toast(msgOf(e, tr('Could not un-ignore this version')), 'error'); }
    invalidateChapters();
  };
  // The picked chapters AND the picked grey rows (#69): select mode is how a reader who reads elsewhere ticks
  // a stretch of chapters this server never fetched. Two requests, one per kind, and one toast that counts
  // what was asked. A ghost failure has already said so (markGhosts), so only a clean run toasts success.
  // Reintroduce by marking `pickedBookList` alone: "select mode marks the grey rows too" in
  // seriesPage.test.ts fails.
  const bulkMark = async (completed: boolean) => {
    setActing(true);
    const n = pickedBookList.length + pickedGhostList.length;
    const tombstones = pickedGhostList.flatMap((g) => g.bookId ? allBooks.filter((b) => b.id === g.bookId) : []);
    if (pickedBookList.length || tombstones.length) await setRead([...pickedBookList, ...tombstones], completed);
    const listed = pickedGhostList.filter((g) => !g.bookId);
    const ok = listed.length ? await markGhosts(listed.map((g) => g.number), completed) : true;
    if (ok) toast(completed ? tr('Marked {n} read', { n }) : tr('Marked {n} unread', { n }), 'success');
    setActing(false);
    leaveSelect();
  };
  // #519: at most 25 in one ask (the route's cap): the first 25 in reading order, the rest left for another ask.
  const translatable = useMemo(() => pickedBookList.filter((b) => !b.pruned).sort((a, b) => a.number - b.number).slice(0, 25), [pickedBookList]);
  const bulkTranslate = async () => {
    setActing(true);
    await ahead.queue(translatable.map((b) => b.id));
    setActing(false);
    leaveSelect();
  };
  const bulkSave = async () => {
    setActing(true);
    const queued = await saveOffline(saveable.map(book => book.id));
    setActing(false);
    if (queued) leaveSelect();
  };
  // Fetch and Fetch again start a server job and return at once; the rows appear as the job lands them,
  // which is what the polling below is for.
  const startJob = async (path: string, body: Record<string, unknown>): Promise<boolean> => {
    let ok = false;
    setActing(true);
    try {
      const res = await api<{ folder: string; total: number }>(path, { method: 'POST', json: body });
      setStarted({ folder: res.folder, at: Date.now() });
      // Ask for the jobs now: the answer carries this job, and with it the poll's 2.5 s pace (AppShell's
      // poller reads its interval off each answer) -- otherwise the band and the ring wait out a 30 s idle poll.
      void kickDownloads(qc);
      toast(fetchingToast(res.total), 'info', { busy: true });
      invalidateChapters();
      leaveSelect();
      ok = true;
    } catch (e) {
      toast(actionFailure(e, tr('Could not start fetching chapters.')), 'error');
    }
    setActing(false);
    setConfirming(null);
    return ok;
  };
  // The grey rows, and the deleted chapters the listing has a copy of, as one Fetch of numbers; each other deleted chapter
  // restored by its own row (fetchPlan, #437). `versionsOf` is the listing's copies, the tombstones' numbers included:
  // the listing route leaves those out of `ghosts`, since a tombstone holds its number.
  const trackFetch = async (numbers: number[], run: () => Promise<boolean>) => {
    setFetching((f) => new Set([...f, ...numbers]));
    if (!(await run())) setFetching((f) => new Set([...f].filter((n) => !numbers.includes(n))));
  };
  const bulkFetch = async () => trackFetch(fetchable.map((g) => g.number), async () => {
    const plan = fetchPlan(fetchable, versionsOf, allBooks);
    const requests: Array<{ path: string; body: Record<string, unknown> }> = [
      ...chunkNumbers(plan.numbers).map((numbers) => ({ path: '/api/sources/fetch', body: { seriesId: id, numbers } })),
      ...plan.bookIds.map((bookId) => ({ path: `/api/books/${bookId}/refetch`, body: {} })),
    ];
    if (!requests.length) return false;
    setActing(true);
    let ok = true;
    try {
      for (const [i, request] of requests.entries()) {
        const res = await api<{ folder: string; total: number }>(request.path, { method: 'POST', json: request.body });
        setStarted({ folder: res.folder, at: Date.now() });
        void kickDownloads(qc);
        if (i === 0) {
          toast(fetchingToast(fetchable.length), 'info', { busy: true });
          invalidateChapters();
          leaveSelect();
        }
        if (i < requests.length - 1) {
          const ended = await awaitJob(res.folder);
          // Said here, as postInChunks says it: thrown, it reached msgOf, which reads only a refused request's body, and
          // a job that stopped for a reason read "Could not start." (#437).
          if (ended?.status === 'error') { toast(reasonText(ended) || tr('Fetch stopped. Try another source or wait.'), 'error'); break; }
        }
      }
    } catch (e) { toast(actionFailure(e, tr('Could not start fetching chapters.')), 'error'); ok = false; }
    setActing(false);
    return ok;
  });
  // The fetch icon on one ghost row: the bar's Fetch for a list of one, same request, same toast, same
  // polling -- so a chapter arrives the same way whether it was picked alone or with twenty others.
  const fetchOne = (number: number) => trackFetch([number], () => startJob('/api/sources/fetch', { seriesId: id, numbers: [number] }));
  const fetchDeleted = (bookId: string) => startJob(`/api/books/${bookId}/refetch`, {});
  /**
   * Poll the shared jobs key until the job for `folder` is no longer downloading; the job as last seen, or
   * null when the list no longer has it (over and aged out -- or, past the same five seconds `jobDone`
   * allows, never listed) or the server could not be asked three times running. Through `fetchQuery` so
   * the Library ring, the band and this wait read the same answer and the requests are deduped.
   */
  const awaitJob = async (folder: string): Promise<SourceJob | null> => {
    const at = Date.now();
    let misses = 0;
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const list = await qc.fetchQuery({ queryKey: ['source-jobs'], queryFn: () => api<{ content: SourceJob[] }>('/api/sources/jobs'), staleTime: 0 }).catch(() => null);
      if (!list) { if (++misses >= 3) return null; continue; }
      misses = 0;
      const job = list.content?.find((j) => j.folder === folder);
      if (job ? job.status !== 'downloading' : Date.now() - at > 5000) return job ?? null;
    }
  };
  // One run of requests for this series, in chunks of at most FETCH_CHUNK (the routes' FILL_MAX_CHAPTERS), each
  // posted only after the previous chunk's job has ENDED. ⚠️ `startJob` returns when a job has started, not when it
  // is done, and the routes answer 409 `busy` while the series' job runs: the first cut posted the chunks back to
  // back, so on a run past 300 the reader saw "Fetching 300 chapters…" and then one error toast per further chunk,
  // and the rest was never fetched. One toast for the whole run; the run stops at the first chunk that fails to start
  // or whose job ends in error, with that message. `acting` holds for the whole run, so the chip cannot be tapped
  // into a 409 of its own meanwhile.
  const postInChunks = async <T,>(items: T[], post: (chunk: T[]) => Promise<{ folder: string; total: number }>) => {
    const chunks = chunkNumbers(items);
    setActing(true);
    try {
      for (const [i, chunk] of chunks.entries()) {
        const res = await post(chunk);
        setStarted({ folder: res.folder, at: Date.now() });
        void kickDownloads(qc);
        if (i === 0) {
          toast(fetchingToast(items.length), 'info', { busy: true });
          invalidateChapters();
          leaveSelect();
        }
        if (i === chunks.length - 1) break;
        const ended = await awaitJob(res.folder);
        if (ended?.status === 'error') { toast(reasonText(ended) || tr('Fetch stopped. Try another source or wait.'), 'error'); break; }
      }
    } catch (e) {
      toast(actionFailure(e, tr('Could not start fetching chapters.')), 'error');
    }
    setActing(false);
  };
  // "Fetch all {n}" on an older-chapters run: the same request for the run's numbers.
  const fetchMany = (numbers: number[]) => postInChunks(numbers, (chunk) =>
    api<{ folder: string; total: number }>('/api/sources/fetch', { method: 'POST', json: { seriesId: id, numbers: chunk } }));
  // The wrong-language notice's Fetch them again (v0.62.0, components/LanguageNotice.tsx): Fetch again for its chapters,
  // each file replaced in place by the copy in the series' language.
  const refetchMany = (bookIds: string[]) => postInChunks(bookIds, (chunk) =>
    api<{ folder: string; total: number }>(`/api/admin/series/${id}/chapters/refetch`, { method: 'POST', json: { bookIds: chunk } }));
  const refetchBooks = (picked: Book[]) => refetchMany(picked.map((b) => b.id));
  // "Fetch" on one copy in the chapter sheet. A pick names the copy by source and the source's own id (`copySourceId`, never
  // a split on ':'), and the server takes it as an explicit choice: the group rules, blocklist included, do
  // not apply to it. On a ghost row the copy lands as the chapter; on an on-disk row the file is replaced,
  // which is asked about first below.
  const pickGhost = (number: number, copy: VersionCopy) =>
    startJob('/api/sources/fetch', { seriesId: id, picks: [{ number, source: copy.source, sourceId: copySourceId(copy) }] });
  // "Fetch and read": the copy is fetched into the library like any Fetch, then the reader opens on it. Nothing is
  // streamed unsaved -- the reader only ever opens a file the library holds. If the reader has left this page
  // by the time the file lands, it stays a plain Fetch rather than pulling them back into a chapter.
  const fetchAndRead = async (number: number, copy?: VersionCopy) => {
    setActing(true);
    try {
      const res = await api<{ folder: string; total: number }>('/api/sources/fetch', {
        method: 'POST',
        json: copy ? { seriesId: id, picks: [{ number, source: copy.source, sourceId: copySourceId(copy) }] } : { seriesId: id, numbers: [number] },
      });
      setStarted({ folder: res.folder, at: Date.now() });
      setFetching((f) => new Set(f).add(number));
      void kickDownloads(qc);
      toast(tr('Fetching the chapter to read it…'), 'info', { busy: true });
      invalidateChapters();
      const ended = await awaitJob(res.folder);
      if (ended?.status === 'error') { toast(reasonText(ended) || tr('Fetch stopped. Try another source or wait.'), 'error'); return; }
      invalidateChapters();
      const here = window.location.pathname.includes('/series') && new URLSearchParams(window.location.search).get('id') === id;
      const book = (await fetchAllBooks(id)).content.find((b) => b.number === number);
      if (book && here) router.push(`/reader/?book=${book.id}`);
      else if (!book) toast(tr('Fetched, but the chapter is not listed yet'), 'info');
    } catch (e) {
      toast(msgOf(e, tr('Could not start.')), 'error');
    } finally {
      setActing(false);
    }
  };
  const [coverPicker, setCoverPicker] = useState(false);
  // Endorse one source's copy of a chapter (admin; bff lib/endorse.ts): it becomes the chapter's file, for everyone who has not picked
  // another. `null` goes back to the main source's copy. The copy endorsed until now stays as a version. It took over from the row
  // menu's old replace-and-compare (2026-11-18).
  const endorse = async (number: number, sourceId: string | null) => {
    try {
      toast(tr('Endorsing…'), 'info', { busy: true, key: 'endorse' });
      const r = await api<{ started: number; already: boolean }>(`/api/admin/series/${encodeURIComponent(id)}/endorse`, { method: 'PUT', json: { number, sourceId } });
      void applyChange(qc, { kind: 'chapters', seriesId: id });
      if (r.started) { toast(tr('The endorsed copy is downloading'), 'info', { key: 'endorse' }); invalidateChapters(); }
      else toast(r.already ? tr('Endorsed') : tr('That copy could not be fetched right now'), r.already ? 'success' : 'error', { key: 'endorse' });
    } catch (e) { toast(actionFailure(e, tr('Could not endorse this copy')), 'error', { key: 'endorse' }); }
  };
  // Every source with files on this series, for "select by source" and the cull button. Over ALL books, not the
  // filtered ones: a group filter must not hide that a source is here.
  const sourcesHere = useMemo(() => {
    const n = new Map<string, number>();
    for (const b of allBooks) if (b.sourceId) n.set(b.sourceId, (n.get(b.sourceId) ?? 0) + 1);
    return [...n].map(([sid, count]) => ({ id: sid, count })).sort((a, b) => b.count - a.count);
  }, [allBooks]);
  const hasForeign = !!primarySource && foreignSources(allBooks, primarySource).length > 0;
  const applyCull = async (plan: CullPlan) => {
    setActing(true);
    try {
      if (plan.deleteIds.length) {
        for (let i = 0; i < plan.deleteIds.length; i += 500) {
          await api(`/api/admin/series/${id}/chapters/delete`, { method: 'POST', json: { bookIds: plan.deleteIds.slice(i, i + 500) } });
        }
      }
      if (plan.swaps.length) {
        await startJob(`/api/admin/series/${id}/chapters/refetch`, { picks: plan.swaps.map((x) => ({ bookId: x.bookId, source: x.copy.source, sourceId: copySourceId(x.copy) })) });
      }
      invalidateChapters();
      setCulling(false);
    } catch (e) {
      toast(msgOf(e, tr('Could not remove those chapters')), 'error');
      invalidateChapters();
    }
    setActing(false);
  };

  // Hide (#240, bff lib/hiddenChapters.ts): the numbers leave every surface for everyone, and nothing is deleted. In the
  // route's chunks of 500, as Delete from server is.
  const hideChapters = async (numbers: number[]) => {
    setActing(true);
    try {
      for (let i = 0; i < numbers.length; i += 500) {
        await api(`/api/admin/series/${id}/chapters/hide`, { method: 'POST', json: { numbers: numbers.slice(i, i + 500) } });
      }
      // What is true now: every number asked about is hidden, whether this press hid it or an earlier one did.
      toast(numbers.length === 1 ? tr('1 chapter is hidden.') : tr('{n} chapters are hidden.', { n: numbers.length }), 'success');
      invalidateChapters();
      leaveSelect();
    } catch (e) {
      toast(msgOf(e, tr('Could not hide that')), 'error');
    }
    setActing(false);
    setHiding(null);
  };
  // Fork: Remove from series (bff lib/removedChapters.ts) -- the hide AND the files, by Delete from server's rules. A number
  // with a bookmarked chapter or a file in a library you assembled yourself is not removed, and the toast says so.
  const removeFromSeries = async (numbers: number[]) => {
    setActing(true);
    const res = { removed: [] as number[], skipped: [] as { number: number; reason: string }[] };
    try {
      for (let i = 0; i < numbers.length; i += 500) {
        const r = await api<typeof res>(`/api/admin/series/${id}/chapters/remove`, { method: 'POST', json: { numbers: numbers.slice(i, i + 500) } });
        res.removed.push(...r.removed);
        res.skipped.push(...r.skipped);
      }
      const n = res.removed.length;
      if (n) toast(n === 1 ? tr('1 chapter removed from the series.') : tr('{n} chapters removed from the series.', { n }), 'success');
      const bookmarked = res.skipped.filter((x) => x.reason === 'bookmarked').length;
      const notOwned = res.skipped.filter((x) => x.reason === 'not_owned').length;
      const other = res.skipped.length - bookmarked - notOwned;
      if (bookmarked) toast(tr('{n} kept: somebody bookmarked a page in it. Hide chapter number hides it without deleting.', { n: bookmarked }), 'info');
      if (notOwned) toast(tr('{n} kept: its file is in a library you assembled yourself. Hide chapter number hides it without deleting.', { n: notOwned }), 'info');
      if (other) toast(tr('{n} could not be removed.', { n: other }), 'error');
      invalidateChapters();
      leaveSelect();
    } catch (e) {
      toast(msgOf(e, tr('Could not remove that')), 'error');
      invalidateChapters();
    }
    setActing(false);
    setRemoving(null);
  };
  const deleteBooks = async (picked: Book[]) => {
    setActing(true);
    const res = { applied: 0, skipped: [] as { id: string; reason: string }[] };
    try {
      for (const chunk of chunkNumbers(picked, 500)) {
        const result = await api<typeof res>(`/api/admin/series/${id}/chapters/delete`, {
          method: 'POST', json: { bookIds: chunk.map((b) => b.id) },
        });
        res.applied += result.applied;
        res.skipped.push(...result.skipped);
      }
      // Say what was skipped rather than silently deleting fewer than were selected, one line per reason
      // present: `not_owned` (the file is in a library the admin built, not one Uchiyomi fetched) and
      // `bookmarked` (a reader's bookmark names a page inside it) are the two a person can act on; the
      // rest -- `unlink_failed`, `outside_root`, `already_pruned` after a race -- are one line, because
      // the fix for all of them is the server log, not this page.
      const count = (reason: string) => res.skipped.filter((x) => x.reason === reason).length;
      const notOwned = count('not_owned');
      const bookmarked = count('bookmarked');
      const other = res.skipped.length - notOwned - bookmarked;
      const lines = [
        { n: notOwned, text: skippedNotOursText(notOwned) },
        { n: bookmarked, text: skippedBookmarkedText(bookmarked) },
        { n: other, text: other === 1 ? tr('1 chapter could not be deleted') : tr('{n} chapters could not be deleted', { n: other }) },
      ].filter((l) => l.n > 0);
      if (res.applied === 0 && lines.length) {
        // ⚠️ A delete that deleted nothing is not a success. A green "0 deleted" over unchanged rows was
        // what an unlink failure looked like; the dominant reason, in red, is what it looks like now.
        // Reintroduce by toasting "{n} deleted" unconditionally: pick a bookmarked chapter and delete it.
        // The other reasons still get their line (the docs promise one per reason), just not in red.
        const [head, ...rest] = lines.sort((a, b) => b.n - a.n);
        toast(head.text, 'error');
        for (const l of rest) toast(l.text, 'info');
      } else {
        toast(deletedText(res.applied), 'success');
        for (const l of lines) toast(l.text, 'info');
      }
      invalidateChapters();
      leaveSelect();
    } catch (e) {
      toast([res.applied ? deletedText(res.applied) : '', msgOf(e, tr('Could not delete those'))].filter(Boolean).join(' · '), 'error');
      invalidateChapters();
    }
    setActing(false);
    setConfirming(null);
  };

  // While the job this page started is downloading, read the shared jobs key and refresh the chapter queries
  // when it stops, so ghosts turn into rows without a reload. No poll of its own (v0.49.0): AppShell's one
  // poller asks every 2.5 s while a job downloads, and startJob kicks it the moment the job exists. A second
  // observer with its own interval would double the requests. ⚠️ `dataUpdatedAt` is compared against the
  // moment the job started: the key is shared with the Library ring, so the first render after the POST sees
  // its CACHED list -- from before the job existed -- and "the job is not in the list" would otherwise read as
  // "the job has finished".
  const jobs = useQuery({
    queryKey: ['source-jobs'],
    queryFn: () => api<{ content: SourceJob[] }>('/api/sources/jobs'),
    enabled: !!started,
  });
  const job = started ? jobs.data?.content?.find((j) => j.folder === started.folder) : undefined;
  const jobFresh = !!started && jobs.dataUpdatedAt >= started.at;
  // A fresh list without the job means it is over and has aged out -- or a poll that was already in flight
  // when the POST landed answered without it. Five seconds tells those apart: a job that has not appeared
  // by then is not going to. (`Date.now()` here is re-evaluated on every poll, which is what makes it a
  // clock rather than a constant.)
  const jobDone = jobFresh && (job ? job.status !== 'downloading' : Date.now() - started.at > 5000);
  useEffect(() => {
    if (!jobDone) return;
    setStarted(null);
    // The versions' `onDisk` marker and the groups' `{n} on this server` both count the files that just landed.
    void applyChange(qc, { kind: 'chapters', seriesId: id });
    // What did not land (a failed chapter) stops spinning once the refreshed lists have been drawn.
    setTimeout(() => setFetching((f) => (f.size ? new Set() : f)), 1500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobDone]);
  useEffect(() => {
    const arrived = [...fetching].filter((n) => haveNumbers.has(n));
    if (!arrived.length) return;
    setFetching((f) => new Set([...f].filter((n) => !arrived.includes(n))));
    setLanded((l) => new Set([...l, ...arrived]));
    setTimeout(() => setLanded((l) => new Set([...l].filter((n) => !arrived.includes(n)))), 6000);
  }, [fetching, haveNumbers]);

  const meta = series?.metadata;
  const summary = meta?.summary || series?.booksMetadata?.summary;
  const title = meta?.title || series?.name || '…';
  const author = meta?.author || meta?.publisher || '';
  // "Updated {X ago}" from the newest chapter's date (always available; a real publish date exists for only some series)
  const updatedAt = useMemo(() => {
    const ts = (catalog?.content ?? [])
      .map((b) => b.metadata?.releaseDate)
      .filter(Boolean)
      .map((d) => new Date(d as string).getTime())
      .filter((n) => !Number.isNaN(n));
    return ts.length ? new Date(Math.max(...ts)).toISOString() : null;
  }, [catalog]);
  // volume-based series (old manga stored as tomes) get "volumes" wording instead of "chapters"
  const mostlyVolumes = useMemo(() => {
    const c = catalog?.content ?? [];
    return c.length > 0 && c.filter((b) => isVolumeName(b.name || b.metadata?.title)).length > c.length / 2;
  }, [catalog]);

  // shared blocks (rendered once)
  const [deleting, setDeleting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moveBusy, setMoveBusy] = useState(false);
  const [busyAdmin, setBusyAdmin] = useState(false);
  // A language edition (v0.52.0): the add dialog's "Add a language", and the unlink an admin confirms. `lang` and
  // `source` when a follow was refused for its language ("Add it as an edition"): the dialog opens on that language.
  const [addingLang, setAddingLang] = useState<{ lang?: string; source?: string } | null>(null);
  const [unlinking, setUnlinking] = useState<EditionRow | null>(null);
  const editions = (series?.edition?.editions?.length ?? 0) > 1 ? series!.edition!.editions! : null;
  const addLanguage = canDownload(user) ? () => setAddingLang({}) : undefined;
  // The work's own edition when it may follow the refused source already ("Open the Spanish edition"): its page, not a
  // second edition. The sheet or dialog the key sits in has closed itself (the wrappers below).
  const addEdition = canDownload(user) ? (o: { lang: string; source: string; existing?: { id: string } }) => (o.existing
    ? router.push(`/series/?id=${encodeURIComponent(o.existing.id)}`)
    : setAddingLang({ lang: o.lang, source: o.source })) : undefined;
  const unlink = async () => {
    if (!unlinking) return;
    setBusyAdmin(true);
    try {
      await api(`/api/admin/series/${encodeURIComponent(unlinking.seriesId)}/edition`, { method: 'DELETE' });
      toast(tr('Unlinked: it is a series of its own now'), 'success');
      void applyChange(qc, { kind: 'library', seriesIds: [id, unlinking.seriesId] });
      setUnlinking(null);
    } catch (e) { toast(msgOf(e, tr('Could not change that')), 'error'); }
    setBusyAdmin(false);
  };

  // A new automatic banner (v0.51.0): other chapters, other pages. The server makes it before switching, so a failure
  // leaves the banner as it was; the payload's new seed is what changes the hero's URL.
  const newBanner = async () => {
    setBusyAdmin(true);
    try {
      const r = await api<{ ok: boolean; same?: boolean }>(`/api/admin/series/${encodeURIComponent(id)}/hero/shuffle`, { method: 'POST', json: {} });
      // v0.52.0: the series' pages give no other banner (a short series whose few good crops are all on it). Said, rather
      // than "Banner changed" over the same picture.
      if (r.ok && r.same) toast(tr('This is the only banner this series’ pages give.'), 'info');
      else if (r.ok) { await qc.invalidateQueries({ queryKey: ['series', id] }); toast(tr('Banner changed'), 'success'); }
      else toast(tr('Could not make a new banner'), 'error');
    } catch {
      toast(tr('Could not make a new banner'), 'error');
    }
    setBusyAdmin(false);
  };

  const doDelete = async () => {
    setBusyAdmin(true);
    try {
      await api(`/api/admin/series/${id}`, { method: 'DELETE' });
      for (const k of [['library'], ...HOME_KEYS, ['collection']]) qc.invalidateQueries({ queryKey: k });
      toast(tr('Series removed from the library'), 'success');
      router.push('/library');
    } catch (e) {
      toast(msgOf(e, tr('Could not remove it')), 'error');
    }
    setBusyAdmin(false);
  };

  // A "Nothing yet" series: added with no chapters, the older run under its floor is the page's only
  // content and the ☁ on those rows the call to action. Nothing to read, nothing to save offline.
  const nothingYet = !!series && series.booksCount === 0;
  // "Archive slowly" (#117): the rest of the series fetched a chapter at a time, over nights or days. Offered
  // while the listing has something the archive could take and no archive is on it; this page only starts
  // one -- its progress, Pause and Stop are the band's, above the chapter list.
  const archiveEnqueue = useArchiveEnqueue();
  const mayArchive = canDownload(user) && !!listing && !listing.archive
    && ghosts.some((g) => (g.why === 'floor' || g.why === 'missing') && !haveNumbers.has(g.number));
  const archiveSlowly = async () => {
    setActing(true);
    await archiveEnqueue([id], title);
    setActing(false);
  };
  // ---- the reading button, the four keys and More (v0.60.0) ----------------------------------------------------
  // Under the cover there were up to twelve stacked buttons, and on a 768-px-tall screen an admin's last ones ran past
  // the bottom of the sticky column. Now: one button that says what it opens, how far the reader is, and four keys --
  // Favourite, Offline, List, More. More holds the rest, grouped (lib/seriesActions.ts decides who sees what): a menu
  // from lg up, a sheet below, where a thumb is (`wide`, above).
  const seriesHref = `/series/?id=${encodeURIComponent(id)}`;
  const notesHref = `/moments/?series=${encodeURIComponent(id)}`;
  const openChapter = (book: Book) => {
    if (!onDevice) return router.push('/reader/?book=' + encodeURIComponent(book.id));
    router.push(deviceReaderHref(book.id, book.readProgress ?? null));
  };
  const openReader = () => { if (resumeBook) openChapter(resumeBook); };
  // While the chapters load the button waits with no words rather than guessing them; a series with none says so at once.
  const ctaText = books || nothingYet ? continueText(reading) : { label: '', caption: '' };
  // How far through the series: the chapters on the list once they are here (the list the button chose from), the
  // series' own counts until then. Nothing on a series with no chapters.
  const readCount = useMemo(() => (books
    ? { read: books.content.filter((b) => b.readProgress?.completed).length, total: books.content.length }
    : { read: series?.booksReadCount ?? 0, total: series?.booksCount ?? 0 }), [books, series]);
  const readLine = readCountText(readCount.read, readCount.total);
  // v0.61.0: what comes next -- the release radar's estimate, as an estimate (lib/radar.ts): "Next chapter ~Friday ·
  // usually Fridays", "Next chapter due any day", "Running late · last release 12d ago"; nothing for a series that is
  // quiet, ended, on hiatus, undated or not monitored. Before it, how long the chapters left take at this reader's own
  // pace (lib/readingTime.ts, "Catch up in ~2 hr"), asked only when it can be said: some read, some left.
  const unreadCount = Math.max(0, readCount.total - readCount.read);
  const { data: pace } = useQuery({
    queryKey: ['reading-pace', id],
    queryFn: () => api<{ perChapterMs: number | null; from: 'series' | 'all' | null }>(`/api/series/${id}/reading-pace`),
    enabled: !!id && readCount.read > 0 && unreadCount > 0,
    staleTime: 300_000,
  });
  const outlook = [
    catchUpText({ read: readCount.read, unread: unreadCount, perChapterMs: pace?.perChapterMs }),
    radarText(series?.yomi?.radar, { autoUpdate: series?.autoUpdate !== false }),
  ].filter(Boolean).join(' · ');
  // Check for new chapters, the Sources sheet's and Edit details' own: the same notices, the same polling.
  const { checking, checkNow } = useCheckNow(id, () => {
    void applyChange(qc, { kind: 'chapters', seriesId: id });
  });
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicServerURL(seriesHref, window.location.href));
      toast(tr('Link copied'), 'success');
    } catch { toast(tr('Could not copy the link'), 'error'); }
  };
  const moreGroups = seriesActionGroups({
    mayTranslate: ahead.available && aheadUnread.length > 0,
    isAdmin, mayDownload: canDownload(user), mayUpload: isAdmin || user?.perms?.canUploadManually === true, booksCount: series?.booksCount ?? 0, mayArchive,
    autoHero: !!series?.autoHero, hasFolder: !!series?.folder, hasForeign, offline: authStatus === 'offline', notes: notesCounts,
    hiddenChapters: series?.hiddenChapters ?? 0,
    removedChapters: series?.removedChapters ?? 0,
    mayChooseOffline: offlineKeyShown({ nothingYet, desktop: isDesktop() }),
    busy: { checkNew: checking, archive: acting, newBanner: busyAdmin, chooseOffline: !catalog || !savedChapters },
  });
  const runAction = (a: SeriesActionId) => {
    switch (a) {
      case 'notes': router.push(notesHref); break;
      case 'markAllRead': void markAllRead(); break;
      case 'markAllUnread': void markAllUnread(); break;
      case 'translateAhead': setTranslatingNext(true); break;
      case 'upload': router.push(`/upload/?seriesId=${encodeURIComponent(id)}`); break;
      case 'chooseOffline': openOfflinePicker(); break;
      case 'findMissing': setFindingMissing(true); break;
      case 'hidden': setShowHidden(true); break;
      case 'removed': setShowRemoved(true); break;
      case 'archive': void archiveSlowly(); break;
      case 'checkNew': void checkNow(); break;
      case 'copyLink': void copyLink(); break;
      case 'openTab': window.open(seriesHref, '_blank', 'noopener'); break;
      case 'edit': setEditing('details'); break;
      // Change cover (#242): an admin's, from More -- never a key under the art, where a phone reads Continue first.
      case 'cover': setCoverPicker(true); break;
      case 'newBanner': void newBanner(); break;
      case 'move': setMoving(true); break;
      case 'panels': setReviewingPanels(true); break;
      case 'rename': setRenaming(true); break;
      case 'remove': setDeleting(true); break;
      case 'cull': setCulling(true); break;
    }
  };
  // ⚠️ The sheet closes BEFORE its row's action runs (SeriesMoreSheet's onPick): Edit details, Rename folder, Remove's
  // typed-title confirmation and Find missing chapters are dialogs, and a dialog opened under a Sheet cannot be tapped.
  const [moreSheet, setMoreSheet] = useState(false);
  // Panel detection's review sheet (components/PanelReview.tsx), from More.
  const [reviewingPanels, setReviewingPanels] = useState(false);
  useEffect(() => { setReviewingPanels(false); }, [id]);
  useEffect(() => { setMoreSheet(false); }, [id]);
  const more = useContextMenu(() => moreMenuItems(moreGroups, runAction), { label: title });
  const openMore = (el: HTMLElement) => {
    setAskedNotes(true);
    if (wide) more.openFrom(el);
    else setMoreSheet(true);
  };
  const moreOpen = wide ? more.open : moreSheet;
  // The phone's bar (components/ContinueBar.tsx): once the button is out of view -- under the top bar, or below the
  // band the bottom nav and the bar itself take -- a compact copy of it, the heart and More. Never in Select mode, whose
  // bar takes the same place, and never from lg up.
  const ctaRef = useRef<HTMLDivElement>(null);
  // The bottom 160 px are the phone's nav and this bar: a button there is hidden. The iOS side layout (the Duo) has no
  // bottom nav, so there the button is out of view only once it scrolls off the top; with the phone's band the bar came
  // up on load half over the button it copies. Reintroduce the one band: "the Duo's series page shows one reading
  // button" in nativeLayout.test.ts.
  const nativeSide = useNativeSidebar();
  const ctaOut = useOutOfView(ctaRef, nativeSide ? '-64px 0px 0px 0px' : '-64px 0px -160px 0px');
  const barShown = !wide && ctaOut && !selecting && !!series;

  const Actions = (
    <div className="mt-4 flex flex-col gap-2.5">
      {/* The one reading button. It names the chapter it opens -- "Continue · Ch. 12", "Next · Ch. 11" -- and the line
          under it says what the label does not: the chapter's own name and how far into it the reader is, or which
          chapter "Start reading" and "Read again" open. */}
      <div ref={ctaRef}>
        {reading.kind === 'caughtup' && reading.book
          ? <FollowButton seriesId={id} favorite={series?.yomi?.favorite} waitingFor={Math.floor(reading.book.number) + 1} />
          : <ContinueButton label={ctaText.label} disabled={!resumeBook} onOpen={openReader} />}
      </div>
      {ctaText.caption && <p data-continue-caption className="-mt-1 truncate text-center text-xs text-fog-500">{ctaText.caption}</p>}
      {readLine && <ReadProgress read={readCount.read} total={readCount.total} text={readLine} />}
      {outlook && <p data-series-outlook className="-mt-1 text-start text-xs leading-snug text-fog-500">{outlook}</p>}
      {/* Four keys -- Follow, Offline, List, More -- or three where there is nothing to save offline. Equal widths, whatever
          their number. Follow (components/Follow.tsx, 2026-12-02) is what Favourite and Subscribe were, as one key. */}
      <div data-series-keys className="mt-0.5 grid auto-cols-fr grid-flow-col gap-1.5">
        <FollowKey seriesId={id} favorite={series?.yomi?.favorite} />
        {/* "Save all offline", not "Download all": this copies to THIS DEVICE; the server side is Fetch (☁). Never on
            Uchiyomi Desktop, where this device IS the server (lib/desktop.ts). The key's word is "Offline", its name the
            whole action. While a save for this series is queued it shows the count and opens the Offline page. */}
        {offlineKeyShown({ nothingYet, desktop: isDesktop() }) && (
          <SeriesKey icon={offlineTotal > 0
            ? <span aria-hidden className="flex h-6 max-w-full flex-col items-center justify-center tabular-nums">
                <bdi dir="ltr" className="text-sm font-semibold leading-3 text-accent">{offlineSaved}/{offlineTotal}</bdi>
                {currentChapter && <span title={pageProgress} className="max-w-full truncate text-xs leading-3 text-fog-400">
                  {tr('p.{n}', { n: `\u2068${currentChapter.pagesDone}/${currentChapter.pagesTotal}\u2069` })}
                </span>}
              </span>
            : <IcDownload width={20} height={20} aria-hidden />}
            label={tr('Offline')}
            name={offlineTotal > 0 ? [tr('View offline downloads'), offlineSavedCount(offlineSaved, offlineTotal), pageProgress].filter(Boolean).join(' ') : tr('Save all offline')}
            onClick={offlineTotal > 0 ? showOfflineDownloads : () => void saveAllOffline()} />
        )}
        <SeriesKey icon={<IcListAdd />} label={tr('List')} title={tr('Add to list')} onClick={() => setCollecting(true)}
          attrs={{ 'aria-haspopup': 'dialog' }} />
        <MoreKey onOpen={openMore} open={moreOpen} menu={wide} />
      </div>
      {series && <SeriesPrivacyControls id={series.id} isPrivate={series.isPrivate === true} />}
    </div>
  );

  // Match the list and Continue button. Avoid flashing full-series totals while local copies load.
  const headerCount = onDevice ? books?.content.length : series?.booksCount;
  const headerUnread = onDevice ? (books ? unreadCount : 0) : (series?.yomi?.unread ?? series?.booksUnreadCount ?? 0);
  const span = books && headerCount && !mostlyVolumes ? numberingSpan(books.content, headerCount) : null;
  const libraryName = libraries?.find((l) => l.id === series?.libraryId)?.name;
  const metaBits: ReactNode[] = [
    // Which library this series is in, at a glance; it opens the Library filtered to that one.
    libraryName ? <Link href={`/library/?lib=${encodeURIComponent(series!.libraryId)}`} data-series-library className="pointer-events-auto relative rounded-md bg-white/10 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wide text-fog-100 hover:bg-white/20 rtl:tracking-normal">{libraryName}</Link> : null,
    // v0.100.0 (#338): each name on the author line opens the Library showing that person's series. Only the author's: the
    // publisher shown in its place when there is none names no one the Library could list.
    meta?.author ? <AuthorLinks line={meta.author} />
      : author ? <span className="text-fog-300">{tr('by {author}', { author: `\u2068${author}\u2069` })}</span> : null,
    meta?.status ? <span className="capitalize">{statusText(meta.status)}</span> : null,
    headerCount !== undefined ? <>{bookCountText(headerCount, mostlyVolumes)}</> : null,
    // Their numbers, when they do not run 1 to the count (half chapters, a chapter 0, gaps): "149 chapters · Ch. 0–129".
    span ? <>{tr('Ch. {a}–{b}', span)}</> : null,
    headerUnread > 0 ? <span className="text-accent">{tr('{n} unread', { n: headerUnread })}</span> : null,
    // "{n} behind" used to sit here; the supply line under the title carries that count now ("4 not here
    // yet"), with the source and the groups beside it, and one line saying it is enough.
    updatedAt ? <>{tr('Updated {ago}', { ago: relativeTime(updatedAt) })}</> : null,
    // The reader's stars and AniList's score were here as well, and over the banner, and under the stars (v0.58.0):
    // the ratings panel says them once now (components/RatingsPanel.tsx, v0.60.0).
  ].filter(Boolean);
  const Meta = <SeriesMeta metaBits={metaBits} />;

  const Genres = !!meta?.genres?.length && (
    // One row a phone swipes (UI refresh, phone): wrapped, eight genres took three lines before the summary.
    <div data-lenis-prevent-horizontal className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
      {/* Each genre opens the Library filtered by it (UI refresh): a filter, so it keeps the filter chip's shape. */}
      {meta.genres.slice(0, 8).map((g) => (
        <Link key={g} href={`/library/?genres=${encodeURIComponent(g)}`} data-series-genre className="chip shrink-0 text-xs transition hover:border-accent/50 hover:text-fog-100">{g}</Link>
      ))}
    </div>
  );

  const Summary = summary && (
    <p className={`max-w-3xl text-sm leading-relaxed text-fog-300 ${showSummary ? '' : 'line-clamp-3 lg:line-clamp-4'}`} role="button" tabIndex={0} aria-expanded={showSummary}
      onClick={() => setShowSummary((s) => !s)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowSummary((s) => !s); } }}>
      {summary}
    </p>
  );

  // How many of the Filter sheet's two choices are off their default; the chip wears the number.
  const activeFilters = (group !== ALL_GROUPS ? 1 : 0) + (showGhosts || onDevice ? 0 : 1);
  const hasGhosts = !onDevice && (ghosts.length > 0 || deletedGhosts.length > 0);
  const toggleDevice = () => {
    const next = new URLSearchParams(params);
    if (onDevice) next.delete('device');
    else next.set('device', '1');
    router.replace('/series/?' + next, { scroll: false });
  };
  // One row of either list (the chapters, and the not-yet-downloaded group): a chapter, a ghost, a run of ghosts, or the "Show all" fold.
  const listReady = !!books && listingSettled;
  const renderRow = (r: Row) => {
          if (r.kind === 'book') {
            const b = r.book;
            // An ignored version keeps its accordion (2026-12-21): its other copies are where its readers go now.
            const all = b.pruned && !isIgnoredVersion(b) ? [] : copiesFor(b);
            // Under a group filter the copies are that group's; a listed copy is offered only to someone who may download.
            const copies = all.length > 1 ? copiesForGroup(all, group).filter((c) => c.held || canDownload(user)) : [];
            const accordion = copies.length > 1;
            const open = accordion && openCopies.has(b.id);
            return (
              <ChapterRow key={b.id} book={b} compact={compact} lit={litCh === b.number} downloaded={downloaded.has(b.id)} queued={queuedBookIds.has(b.id)} sourceNames={sourceNames} primarySource={primarySource}
                group={endorsedOrigin(b, versionsOf.get(b.number)).group}
                endorsedSource={endorsedSourceTag(endorsedOrigin(b, versionsOf.get(b.number)).sourceId, primarySource, sourceNames)}
                thumbKey={`${b.sourceId ?? ''}~${all.find((c) => c.reading)?.sourceId ?? ''}`}
                expanded={accordion ? open : undefined}
                onToggleCopies={accordion ? () => setOpenCopies((prev) => { const next = new Set(prev); if (next.has(b.id)) next.delete(b.id); else next.add(b.id); return next; }) : undefined}
                below={accordion ? <CopyRows copies={copies} fetching={fetchingCopy?.startsWith(`${b.id}|`) ? fetchingCopy.slice(b.id.length + 1) : null} onRead={(c) => (c.ignored ? pressIgnored(b, all) : void readCopy(b, c))} onReadNewTab={(c) => (c.ignored ? pressIgnored(b, all) : void readCopy(b, c, { newTab: true }))} menuFor={(c) => copyMenu(b, c)} /> : undefined}
                onReader={() => openChapter(b)}
                onIgnoredPress={() => pressIgnored(b, all, accordion)}
                onToggleDownload={() => toggleDownload(b.id)}
                onMark={(mode) => markChapter(b, mode)}
                starred={stars.has(b.id)} onStar={() => void toggleStar(b.id)}
                fresh={landed.has(b.number)}
                onEdit={isAdmin ? () => setEditChapter(b) : undefined}
                onCopyPath={isAdmin && b.path ? () => void copyPath(b.path!, toast) : undefined}
                onHide={isAdmin && b.numberEnd == null ? () => setHiding([b.number]) : undefined}
                onRemove={isAdmin && b.numberEnd == null ? () => setRemoving([b.number]) : undefined}
                onRefetch={isAdmin && b.owned ? () => setConfirming({ what: 'refetch', books: [b] }) : undefined}
                onDelete={isAdmin && b.owned && !b.pruned ? () => setConfirming({ what: 'delete', books: [b] }) : undefined}
                onBlock={isAdmin && b.owned && b.numberEnd == null ? () => setBlocking({ books: [b], ghosts: [] }) : undefined}
                onTranslate={ahead.available && !b.pruned && authStatus !== 'offline' ? () => void ahead.queue([b.id]) : undefined}
                onIgnoreVersion={isAdmin && b.owned && !b.pruned && b.numberEnd == null ? () => setIgnoring(b) : undefined}
                onUnignoreVersion={isAdmin && blockAt.has(b.number) ? () => void unignoreVersion(blockAt.get(b.number)!) : undefined}
                selectable={selecting} selected={pickedBooks.has(b.id)} onToggle={(shift) => pickRow(`b:${b.id}`, shift)}
                versions={accordion ? copies.length : versionsOf.get(b.number)?.length}
                onVersions={versionsOf.has(b.number) ? () => setChapterSheet({ number: b.number, book: b }) : undefined}
                talk={talkOn ? talkOf.get(b.id) : null} onTalk={talkOn ? () => setTalkFor(b.id) : undefined} />
            );
          }
          if (r.kind === 'ghost') {
            return (
              <GhostRow key={`g:${r.ghost.bookId ?? r.ghost.number}`} ghost={r.ghost} compact={compact} sourceNames={sourceNames} primarySource={primarySource}
                wholeHere={haveWholes.has(Math.floor(r.ghost.number))}
                selectable={selecting} selected={pickedGhosts.has(ghostKey(r.ghost))} onToggle={(shift) => pickRow(`g:${ghostKey(r.ghost)}`, shift)}
                onOpen={() => setChapterSheet({ number: r.ghost.number, ghost: r.ghost })}
                // Same audience and same exclusion as the bar's Fetch (`fetchable`): a row only blocked
                // groups released cannot be fetched while the block stands, so it gets no button.
                onFetch={canDownload(user) && r.ghost.why !== 'blocked'
                  ? async () => { await (r.ghost.bookId ? fetchDeleted(r.ghost.bookId) : fetchOne(r.ghost.number)); }
                  : undefined}
                fetching={fetching.has(r.ghost.number)}
                onMark={(completed) => markGhost(r.ghost, completed)}
                onHide={isAdmin && r.ghost.numberEnd == null ? () => setHiding([r.ghost.number]) : undefined}
                onBlock={isAdmin && r.ghost.numberEnd == null ? () => setBlocking(blockGhosts([r.ghost])) : undefined} />
            );
          }
          if (r.kind === 'run') {
            // One line for the whole stretch below the Latest-N floor, with Show/Hide to unfold it into
            // ordinary ghost rows (each with its ☁ and its sheet) and, for a viewer who may download,
            // "Fetch all {n}" for the whole stretch at once -- Find missing chapters is refused below three
            // chapters, so a "Nothing yet" series had no bulk way to its older chapters. The sentence
            // itself (range or single number, plural or singular) is `runLabel`'s, where a test can reach
            // it. `lg:col-span-full` because on a desktop the list is an auto-fill grid and a sentence in
            // one 250 px cell wrapped to two lines while the "Show all" row below it already spanned the row.
            const { key, args } = runLabel(r, { paused: archivePaused });
            // The run's own numbers, from the same filtered list the row was built from, so "Fetch all 5"
            // fetches the five the sentence counts and not a sixth the group filter hid.
            const runGhosts = filteredGhosts.filter((g) => g.why === r.why && g.number >= r.from && g.number <= r.to && !haveNumbers.has(g.number));
            const numbers = runGhosts.map((g) => g.number);
            const keys = runGhosts.map(ghostKey);
            // A run the slow archive is fetching (#117) says how far it has got and offers nothing but Show:
            // its Pause and Stop are the band's. An older-chapters run may start one instead.
            const archiving = r.why === 'archive';
            return (
              <div key={`run${r.from}`} data-run={r.why} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-ink-800/70 py-2.5 text-xs text-fog-500 lg:col-span-full">
                <span className="me-auto">{archiving ? [tr(key, args), listingArchiveLine(listing?.archive)].filter(Boolean).join(' · ') : tr(key, args)}</span>
                {/* The two chips travel together: when the sentence leaves no room they wrap as one pair to
                    the end of the next line, not one chip after the sentence and one orphaned below. */}
                <span className="ms-auto flex shrink-0 gap-1.5">
                  <button type="button" onClick={() => toggleRun(r.from, keys)} aria-expanded={r.open} className={`chip shrink-0 px-2.5 py-1 text-xs ${r.open ? 'chip-active' : ''}`}>
                    {r.open ? tr('Hide') : tr('Show')}
                  </button>
                  {!archiving && canDownload(user) && numbers.length > 0 && (
                    <button type="button" onClick={() => fetchMany(numbers)} disabled={acting} className="chip shrink-0 px-2.5 py-1 text-xs disabled:opacity-50">
                      <IcCloudDownload width={14} height={14} />{tr('Fetch all {n}', { n: numbers.length })}
                    </button>
                  )}
                  {!archiving && mayArchive && numbers.length > 0 && (
                    <button type="button" onClick={archiveSlowly} disabled={acting} data-archive-slowly title={archiveWhy()} className="btn-key h-7 shrink-0 px-2.5 text-xs pointer-coarse:h-10">
                      <IcHourglass width={14} height={14} />{tr('Archive slowly')}
                    </button>
                  )}
                </span>
              </div>
            );
          }
          return (
            <div key="more" className="flex items-center justify-center py-2.5 lg:col-span-full">
              <button type="button" onClick={() => setShowAll(true)} className="chip text-xs">{tr('Show all {n}', { n: r.hidden + GHOST_CAP })}</button>
            </div>
          );
  };
  // Open when there is nothing else to show (a series with no chapter yet), while choosing chapters, or when asked.
  const ghostsShown = ghostsOpen || rows.length === 0 || selecting;
  // Folded while the list is long, not while choosing chapters (Select all must mean all of them) and not once opened.
  const foldList = !listOpen && !selecting && pageRows.length > FOLD_AFTER;
  const shownRows = foldList ? pageRows.slice(0, FOLD_SHOW) : pageRows;
  const ReadFold = canFoldRead && (
    <div data-read-fold className="my-2 flex justify-center">
      <button type="button" onClick={() => setReadOpen((o) => !o)} aria-expanded={readOpen} className="chip text-xs">
        {readOpen ? tr('Hide read chapters') : tr('Show {n} read chapters', { n: readBooks })}
      </button>
    </div>
  );
  const Chapters = (
    <div ref={chaptersTop} className="scroll-mt-20">
      {/* How the chapters are numbered, when that needs saying (#116): above the band, which it can hold. */}
      <NumberingNotice seriesId={id} numbering={listing?.numbering} isAdmin={isAdmin} onReview={setNumberingSheet} />
      {/* Chapters here in another language than the series' (v0.62.0): the admin's, who can fetch them again. */}
      {isAdmin && <LanguageNotice notice={versionsData?.otherLanguage} busy={acting || !!started} onFetch={(ids) => void refetchMany(ids)} />}
      {/* What the server is fetching for this series, whoever started it (v0.49.0): above the list it fills. */}
      <SeriesServerDownloads seriesId={id} folder={series?.folder} />
      {/* #519: the chapters asked to be translated ahead, while any of them still waits. */}
      <TranslateAheadBand status={ahead.status} onCancel={() => void ahead.cancel()} />
      {/* Western comics (fork): a followed run's issues, release dates and searches (components/ComicRun.tsx). */}
      {isAdmin && <ComicRunBar seriesId={id} />}
      {/* The heading on its own line and ONE row of four short, text-only chips under it. Measured at
          390 px: with icons and the two long chips this was five chips on two rows plus two sentences;
          the four fit one row in English, and `flex-wrap` (never nowrap) is the safety valve for German
          -- a nowrap row past the viewport is the 1-pixel horizontal scroll the layout check flags. */}
      <div className="mb-2 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        {/* Fork: Chapters and Volumes are two views of the same chapters, so they are tabs beside the heading rather than a
            button in the toolbar. Without volumes the heading is plain. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {volumesOffered ? (
          <div role="tablist" aria-label={tr('Chapter views')} data-chapter-tabs className="flex items-end gap-5">
            {([['chapters', tr('Chapters'), false], ['volumes', tr('Volumes'), true]] as const).map(([key, label, vol]) => (
              <button key={key} type="button" role="tab" aria-selected={byVolume === vol} tabIndex={byVolume === vol ? 0 : -1}
                {...(vol ? { 'data-by-volume': true } : { 'data-by-chapters': true })}
                onClick={() => { if (byVolume !== vol) { setByVolume(vol); setVolumeView(id, vol); } }}
                onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setByVolume(!vol); setVolumeView(id, !vol); } }}
                className={`border-b-2 pb-1 font-display text-lg font-semibold transition-colors ${byVolume === vol ? 'border-accent text-fog-50' : 'border-transparent text-fog-500 hover:text-fog-200'}`}>
                {label}
              </button>
            ))}
          </div>
        ) : <h2 className="font-display text-lg font-semibold">{tr('Chapters')}</h2>}
        {/* On this device (upstream v0.115): only the chapters saved here, beside the heading. */}
        {(onDevice || downloaded.size > 0) && <DeviceFilter active={onDevice} onToggle={toggleDevice} />}
        </div>
        {/* Keys, not chips (UI refresh, noPills.test.ts): these act on the list rather than filter it -- even Filter
            opens a sheet -- and they sat in a row of capsules right under the squared four keys. */}
        <div data-chapter-toolbar className="flex flex-wrap items-center gap-1.5">
          {/* Review #9 (2026-12-21): on a phone Mark all read, Fetch names, Hide read and the group list move into the bar's ⋯
              (the group is also in Filter): eight keys on three rows pushed the first chapter past the second screen. */}
          <button onClick={markAllRead} className="btn-key max-sm:hidden">{tr('Mark all read')}</button>
          <button onClick={flipOrder} className="btn-key">{asc ? tr('Oldest') : tr('Newest')}</button>
          {isAdmin && <button onClick={() => setNamesFor(null)} data-fetch-names className="btn-key max-sm:hidden">{tr('Fetch names')}</button>}
          {/* Hide what is finished: this device's choice, kept (lib/hideRead.ts). Only offered once something is read. */}
          {(hideRead || readCount.read > 0) && (
            <button onClick={() => { const next = !hideRead; setHideRead(next); setHideReadOn(next); }} aria-pressed={hideRead} data-hide-read
              className={`btn-key whitespace-nowrap ${hideRead ? 'btn-key-accent' : 'max-sm:hidden'}`}>
              {hideRead ? tr('Show read') : tr('Hide read')}
            </button>
          )}
          {/* Jump to a chapter by its number: the list narrows as it is typed (lib/chapterNumberFilter.ts); × or Escape clears it. */}
          <span className="relative inline-flex items-center">
            <input value={chNum} onChange={(e) => setChNum(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && chNum) { e.stopPropagation(); setChNum(''); } }}
              inputMode="decimal" placeholder={tr('Ch. #')} aria-label={tr('Chapter number')} data-chapter-number-filter
              className={`field w-24 py-1.5 pe-6 text-xs ${numMatch ? 'border-accent/60' : ''}`} />
            {chNum && (
              <button type="button" onClick={() => setChNum('')} aria-label={tr('Clear')} className="absolute end-1.5 text-fog-500 hover:text-fog-100">×</button>
            )}
          </span>
          {/* The phone's ⋯ sits beside Oldest and Ch. #, so the first row holds all three whatever follows. */}
          <button type="button" onClick={(e) => listMenu.openFrom(e.currentTarget)} aria-label={tr('More list actions')} aria-haspopup="menu" aria-expanded={listMenu.open}
            data-chapter-toolbar-more className="btn-key !px-2.5 sm:hidden">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
          </button>
          {listMenu.element}
          {/* Which source's copies this account reads, always in view, changed or undone from its menu (components/KeptVersions.tsx). */}
          <ReadFromPicker id={id} names={copyNames} />
          {/* The group filter, on the bar itself (mangadot's way): every group that released a chapter here or on a source, its
              endorsed copy or one kept beside it. The Filter sheet still holds the same choice. */}
          {groupNames.length > 1 && (
            <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label={tr('Group')} data-group-filter
              className={`field w-auto max-w-[12rem] py-1.5 text-xs ${group !== ALL_GROUPS ? 'border-accent/60 text-accent' : 'max-sm:hidden'}`}>
              <option value={ALL_GROUPS}>{tr('All groups')}</option>
              {[...groupNames].sort((a, b) => a.localeCompare(b)).map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          )}
          {/* The group filter and the ghost switch live in a sheet; the count of active choices is a tiny
              badge on the chip, not ` · {n}` text, which is what pushed the row past 358 px. Rendered only
              when there is something to filter by. */}
          {(groupNames.length > 0 || hasGhosts) && (
            <button onClick={() => setFilterOpen(true)} aria-haspopup="dialog" className={`btn-key relative ${activeFilters > 0 ? 'btn-key-accent' : ''}`}>
              {tr('Filter')}
              {activeFilters > 0 && (
                <span data-testid="filter-count" className="absolute -end-1.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-[4px] bg-accent px-[3px] text-[10px] font-bold leading-none text-black">{activeFilters}</span>
              )}
            </button>
          )}
          {/* A mode, not a filter: the library's chip, so the two select modes are one habit. */}
          <button onClick={() => { setSelecting((v) => !v); clearPicks(); }} className={`btn-key whitespace-nowrap ${selecting ? 'btn-key-accent' : ''}`}>
            {selecting ? tr('Done') : tr('Select')}
          </button>
          {/* #214: the rows in columns, or one list the page's width so a long title is read whole. From lg up, where the
              columns are; the Library's own Layout control, so the two read as one habit (lib/chapterView.ts). */}
          <div className="ms-auto hidden lg:block" data-chapter-view={view}>
            <Segmented square label={tr('Layout')} value={view} onChange={(v) => { setView(v); setChapterView(v); }}
              options={[
                { value: 'columns', label: tr('Columns'), icon: <IcGrid aria-hidden width={15} height={15} /> },
                { value: 'list', label: tr('List'), icon: <IcRows aria-hidden width={15} height={15} /> },
              ]} />
          </div>
        </div>
      </div>
      {onDevice && books?.content.length === 0 && <p className="py-3 text-sm text-fog-400">{tr('No downloads yet')}</p>}
      {(group !== ALL_GROUPS || numMatch) && (
        <p role="status" className="mb-2 text-xs text-fog-500">
          {tr('{n} of {m} chapters match', { n: filteredBooks.length + filteredGhosts.length, m: rowBooks.length + visibleGhosts.length })}
        </p>
      )}
      {/* Everything read and "Hide read" on: a notice the size of the list it replaces, with the way back, rather than an empty list and
          a footnote (2026-11-18). Otherwise the one-line count, as before. */}
      {hideRead && readCount.read > 0 && rows.length === 0 && !numMatch && (
        <div role="status" data-all-read-notice className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-ink-800 bg-ink-900/40 px-4 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-fog-100">{readCount.read === 1 ? tr('You’ve read all 1 chapter') : tr('You’ve read all {n} chapters', { n: readCount.read })}</p>
            <p className="mt-0.5 text-xs text-fog-500">{tr('Read chapters are hidden. Show them to see the whole list.')}</p>
          </div>
          <button type="button" className="btn-key" data-show-read onClick={() => { setHideRead(false); setHideReadOn(false); }}>{tr('Show read chapters')}</button>
        </div>
      )}
      {hideRead && readCount.read > 0 && rows.length > 0 && (
        <p role="status" data-hide-read-note className="mb-2 text-xs text-fog-500">{tr('{n} read chapters hidden', { n: readCount.read })}</p>
      )}
      {byVolume ? (
        <VolumeList seriesId={id} books={books?.content ?? []} isAdmin={isAdmin}
          onRead={(b) => router.push(`/reader/?book=${b.id}`)}
          onMarkRead={async (list) => {
            if (!list.length) return;
            toast(markingText(list.length), 'info', { busy: true, key: 'mark-read' });
            await setRead(list, true);
            toast(tr('Marked {n} read', { n: list.length }), 'success', { key: 'mark-read' });
          }} />
      ) : (<>
      {pages > 1 && <ChapterPager page={shownPage} pages={pages} rows={rows} asc={asc} onPage={(p) => goPage(p, false)} />}
      {pages <= 1 && rows.length > JUMP_AFTER && <ChapterJump rows={rows} asc={asc} onOpen={() => setListOpen(true)} />}
      {asc && ReadFold}
      <div className={`${chapterRowsClass(view)}${pageRows.length > 120 ? ' chapter-rows-long' : ''}`} data-chapter-rows={view} style={colW && colW > CHAPTER_COL_MIN ? ({ '--chap-col': `${colW}px`, ...(colW > CHAPTER_COL_STRETCH ? { '--chap-max': `${Math.round(colW * 1.15)}px` } : {}) } as React.CSSProperties) : undefined}>
        {listReady && !asc && nextPlaceholder}
        {listReady && shownRows.map(renderRow)}
        {listReady && asc && nextPlaceholder}
        {!listReady && Array.from({ length: 8 }).map((_, i) => <div key={i} className="skeleton my-3 h-6 rounded" />)}
      </div>
      {listReady && foldList && (
        <div data-list-fold className="relative -mt-20 flex justify-center bg-gradient-to-t from-ink-950 via-ink-950/90 to-transparent pb-3 pt-20">
          <button type="button" onClick={() => setListOpen(true)} className="chip text-xs">{tr('Show {n} more', { n: pageRows.length - FOLD_SHOW })}</button>
        </div>
      )}
      {listReady && listOpen && pageRows.length > FOLD_AFTER && (
        <div className="my-2 flex justify-center">
          <button type="button" onClick={() => { setListOpen(false); chaptersTop.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }} className="chip text-xs">{tr('Show fewer')}</button>
        </div>
      )}
      {pages > 1 && <ChapterPager page={shownPage} pages={pages} rows={rows} asc={asc} onPage={(p) => goPage(p, true)} />}
      {!asc && ReadFold}
      {listReady && ghostRows.length > 0 && (
        <section data-ghost-group className="mt-5">
          <button type="button" onClick={() => setGhostsOpen((o) => !o)} aria-expanded={ghostsShown} className="chip text-xs">
            {ghostsShown && rows.length > 0 ? tr('Hide chapters not downloaded yet') : tr('Not downloaded yet · {n}', { n: filteredGhosts.length })}
          </button>
          {ghostsShown && <div className={`mt-2 ${chapterRowsClass(view)}${ghostRows.length > 120 ? ' chapter-rows-long' : ''}`} data-chapter-rows={view}>{ghostRows.map(renderRow)}</div>}
        </section>
      )}
      </>)}
    </div>
  );

  // The library's toolbar, verbatim in shape: fixed ABOVE the bottom nav, safe-area padded, one row that
  // wraps. Every button is disabled when its subset is empty rather than hidden, so the row does not
  // reflow as the selection changes; the two admin buttons and Fetch are hidden outside their audience.
  //
  // ⚠️ `bottom-0` here puts the bar UNDER the phone nav, not over it. This renders inside AppShell's
  // `<main class="relative z-[1]">`, which is its own stacking context, while <BottomNav> is main's sibling
  // at z-40 in the root context -- so whatever z-index this div carries, the nav paints on top of it. With
  // seven chips wrapping to three rows at 390 px, Fetch, Fetch again, Delete from server and Cancel all sat
  // behind the nav and elementFromPoint returned the nav for every one of them. On phones the bar therefore
  // sits at the nav's top edge: 5.75rem plus the safe-area inset (the nav measures 92 px at 390 px, also
  // cleared by Sheet's `overBottomNav` padding). From lg up the nav is hidden and the bar goes back to
  // the bottom. Reintroduce by changing the
  // bottom class back to `bottom-0` and picking every row on a phone: only the first row of chips is
  // tappable.
  //
  // v0.52.0 (discussion #72): the bar is up from the moment Select is, saying what it acts on -- chapters. Its Remove
  // was a greyed "Delete from server" until something was ticked, and was read as the way to remove the SERIES (p3t3t3):
  // it reads "Remove 3 chapters" now, and with nothing ticked says how to use it and where the series' own Remove is.
  // UI refresh: keys, as the Library's select bar has been since v0.60.0 -- they act on the picked chapters.
  const Toolbar = selecting && (
    <div ref={toolbarRef} className="fixed inset-x-0 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-40 max-h-[45dvh] overflow-y-auto overscroll-contain lg:max-h-none lg:overflow-visible border-t border-ink-700 bg-ink-950/95 px-4 pb-3 pt-3 backdrop-blur-xl lg:bottom-0 lg:start-[var(--rail-w)] lg:pb-[max(0.75rem,env(safe-area-inset-bottom))]" data-selection-toolbar data-lenis-prevent>
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2">
        <span className="me-auto text-sm font-medium text-fog-100">{acting ? '…' : selectedText(pickedCount)}</span>
        <button disabled={acting || filteredBooks.length + filteredGhosts.length === 0} onClick={selectAllChapters}
          data-select-all-chapters className="btn-key">{allPicked ? tr('Clear selection') : tr('Select all')}</button>
        <button disabled={acting || !pickedCount} onClick={() => bulkMark(true)} className="btn-key">{tr('Mark read')}</button>
        <button disabled={acting || !pickedCount} onClick={() => bulkMark(false)} className="btn-key">{tr('Mark unread')}</button>
        {/* The two icons say which side each acts on: ⬇ this device, ☁ the server. */}
        {!isDesktop() && <button disabled={acting || !saveable.length} onClick={bulkSave} className="btn-key"><IcDownload width={14} height={14} />{tr('Save offline')}</button>}
        {/* The fork's own two: a zip of the chosen chapters, and the stronger remove that also stops them being listed. */}
        {canDownload(user) && <button disabled={acting || !fetchable.length} onClick={bulkFetch} className="btn-key"><IcCloudDownload width={14} height={14} />{tr('Fetch')}</button>}
        {/* #519: the picked chapters translated ahead, in reading order. */}
        {ahead.available && <button disabled={acting || !translatable.length} onClick={bulkTranslate} data-translate-chapters className="btn-key">{tr('Translate')}</button>}
        {isAdmin && <button disabled={acting || !refetchable.length} onClick={() => setConfirming({ what: 'refetch', books: refetchable })} className="btn-key"><IcCloudDownload width={14} height={14} />{tr('Fetch again')}</button>}
        {isAdmin && <button disabled={acting || !pickedCount} onClick={() => setNamesFor([...pickedBookList.map((b) => b.number), ...pickedGhostList.map((g) => g.number)])} data-fetch-names-selected className="btn-key">{tr('Fetch names')}</button>}
        {/* #240: hidden for everyone, nothing deleted -- beside the server keys, and never the red one, which deletes. */}
        {isAdmin && (
          <button disabled={acting || !hideable.length} onClick={() => setHiding(hideable)} data-hide-chapters className="btn-key">
            {hideable.length === 1 ? tr('Hide 1 chapter') : hideable.length ? tr('Hide {n} chapters', { n: hideable.length }) : tr('Hide chapters')}
          </button>
        )}
        {/* Fork: the hide AND the files, by number like the hide -- red, it deletes. */}
        {isAdmin && (
          <button disabled={acting || !hideable.length} onClick={() => setRemoving(hideable)} data-remove-from-series className="btn-key text-rose-300">
            {hideable.length === 1 ? tr('Remove 1 from series') : hideable.length ? tr('Remove {n} from series', { n: hideable.length }) : tr('Remove from series')}
          </button>
        )}
        {isAdmin && (
          <button disabled={acting || (!blockable.length && !blockableGhosts.length)} data-block-chapters className="btn-key text-rose-300"
            onClick={() => { const g = blockGhosts(blockableGhosts); setBlocking({ books: [...blockable, ...g.books], ghosts: g.ghosts }); }}>
            {tr('Block group and remove…')}
          </button>
        )}
        {isAdmin && (
          <button disabled={acting || !deletable.length} onClick={() => setConfirming({ what: 'delete', books: deletable })} data-remove-chapters className="btn-key btn-key-danger text-rose-300">
            {deletable.length === 1 ? tr('Remove 1 chapter') : deletable.length ? tr('Remove {n} chapters', { n: deletable.length }) : tr('Remove chapters')}
          </button>
        )}
        <button disabled={acting} onClick={leaveSelect} className="btn-key text-fog-400">{tr('Cancel')}</button>
      </div>
      <div className="mx-auto mt-2 flex max-w-3xl flex-wrap items-center gap-1.5 text-xs" data-select-helpers>
        <button type="button" disabled={acting} onClick={() => selectBooks(filteredBooks.map((b) => b.id), true)} className="btn-key">{tr('Select all')}</button>
        <button type="button" disabled={acting || !pickedCount} onClick={clearPicks} className="btn-key">{tr('Select none')}</button>
        {sourcesHere.length > 1 && (
          <>
            <span className="ms-1 text-fog-500">{tr('Select by source')}</span>
            {sourcesHere.map((x) => (
              <button key={x.id} type="button" disabled={acting} data-select-source={x.id}
                onClick={() => selectBooks(filteredBooks.filter((b) => b.sourceId === x.id).map((b) => b.id), false)} className="btn-key max-w-48 truncate">
                {sourceNames[x.id] ?? x.id} · {x.count}
              </button>
            ))}
          </>
        )}
      </div>
      {/* Nothing to remove ticked: how to, and the whole series' Remove, which this bar is not. Reintroduce by dropping
          this line: "the bar says how to remove chapters, and where the series' own Remove is" in seriesPage.test.ts. */}
      {isAdmin && !deletable.length && (
        <p className="mx-auto mt-2 flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fog-500" data-remove-hint>
          <span>{tr('Tick chapters to remove them')}</span>
          <button type="button" onClick={() => { leaveSelect(); setDeleting(true); }} className="text-rose-300 underline underline-offset-2">
            {tr('Remove the whole series')}
          </button>
        </p>
      )}
    </div>
  );

  // 2026-12-02: a series that will not load -- removed, merged away, or in a library this account no longer sees -- says so,
  // with the way back, instead of a page of skeletons that never fill. Offline is the offline copy's business, not this.
  if (seriesFailed && !series && authStatus !== 'offline') return <SeriesGone onBack={back} />;

  // Room under the last rows while the bar is up: on a phone that is the bar (three rows of chips at
  // 390 px) plus the nav it now sits on, so pb-24 left the last two chapters unreachable. SelectBarRoom, at the end.
  return (
    <div className="relative min-h-screen-d">
      <SeriesBanner id={id} title={title} series={series} wide={wide} back={back} Meta={Meta} editions={editions} addLanguage={addLanguage} />

      {/* content */}
      <div className="px-4 lg:grid lg:grid-cols-[260px_1fr] lg:gap-8 lg:px-0">
        {/* cover + actions */}
        <div className="relative z-10 lg:-mt-48 lg:sticky lg:top-[calc(var(--topbar-h)+1rem)] lg:self-start">
          {/* The poster, a desktop's: a phone's hero is the cover itself (UI refresh, phone). */}
          <motion.div initial={{ opacity: 0, y: 18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.5, ease: [0.22, 0.61, 0.36, 1] }}
            className="hidden overflow-hidden rounded-2xl border border-ink-600 shadow-lift lg:block lg:w-full">
            {series && wide && (isAdmin ? (
              <button type="button" onClick={() => setCoverPicker(true)} aria-label={tr('Change cover')} title={tr('Change cover')} data-cover-button
                className="group relative block h-full w-full focus-visible:outline-2 focus-visible:outline-accent">
                <Img src={img.seriesThumb(id, series.artVersion, 800)} alt="" className="aspect-[2/3] h-full w-full" />
                <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 pb-2 pt-6 text-center text-xs font-medium text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">{tr('Change cover')}</span>
              </button>
            ) : <Img src={img.seriesThumb(id, series.artVersion, 800)} alt={series.name} className="aspect-[2/3] h-full w-full" />)}
          </motion.div>
          {/* On a phone the reading button and the four keys come first, right under the art (UI refresh, phone); the
              ratings, the languages and the supply line follow. A desktop's left column is the poster and these. */}
          {Actions}
          {/* The ratings, phone form. The desktop form is the first row of the right column. */}
          {series && <div className="mt-4 lg:hidden"><RatingsPanel anilist={series.yomi?.anilist} rating={rating} onRate={rate} /></div>}
          {/* Full width: beside a cover a 390-px screen left the chips ~210 px. */}
          {editions && <EditionChips editions={editions} onAdd={addLanguage} className="mt-3 lg:hidden" />}
          {/* The supply line, phone form. The desktop form is the first row of the right column (the title block over the
              banner is `pointer-events-none`, so a button cannot live there). */}
          <div className="mt-3 lg:hidden pointer-coarse:[&>button]:min-h-10"><SupplyLine parts={supplyPhone} loaded={supplyLoaded} wide={false} onOpen={() => setSourcesOpen(true)} /></div>
          <ColorToggle id={id} className="mt-3 lg:hidden" />
        </div>

        {/* info + chapters */}
        <div className="mt-7 flex flex-col gap-4 lg:mt-4">
          {/* The ratings, desktop form: the top of this column, where the sticky one beside it has no room left -- and
              no wider than its two tiles need. */}
          {series && <div className="hidden lg:block"><RatingsPanel anilist={series.yomi?.anilist} rating={rating} onRate={rate} className="max-w-[440px]" /></div>}
          <div className="hidden lg:block"><SupplyLine parts={supplyWide} loaded={supplyLoaded} wide onOpen={() => setSourcesOpen(true)} /></div>
          <ColorToggle id={id} className="hidden lg:block" />
          {Genres}
          {series && <OtherTitles seriesId={id} shown={title} />}
          {Summary}
          {Chapters}
        </div>
      </div>

      {/* The sheets. One at a time (see the state above); each closes itself before anything else opens. */}
      {isAdmin && namesFor !== false && (
        <ChapterNamesDialog seriesId={id} books={books?.content ?? []} ghosts={ghosts} scope={namesFor} onClose={() => setNamesFor(false)}
          onApplied={(n) => {
            toast(n === 1 ? tr('Saved 1 chapter name') : tr('Saved {n} chapter names', { n }), 'success');
            void applyChange(qc, { kind: 'chapters', seriesId: id });
            if (selecting) leaveSelect();
          }} />
      )}
      {sourcesOpen && (
        <SourcesSheet id={id} title={title} series={series} groups={groups} admin={adminGroups} error={groupsError} isLoading={groupsLoading} haveNumbers={liveNumbers}
          checkedAt={supplyChecked}
          onSaved={() => { void applyChange(qc, { kind: 'series', seriesId: id }, { kind: 'chapters', seriesId: id }); }}
          onClose={() => setSourcesOpen(false)}
          onExplain={() => { setSourcesOpen(false); setExplaining(true); }}
          onFindMissing={() => { setSourcesOpen(false); setFindingMissing(true); }}
          // v0.52.0, the Languages section. Each closes the sheet first: a dialog opened under a Sheet cannot be tapped.
          onAddLanguage={addLanguage ? () => { setSourcesOpen(false); setAddingLang({}); } : undefined}
          onAddEdition={addEdition ? (o) => { setSourcesOpen(false); addEdition(o); } : undefined}
          onChangeLanguage={isAdmin ? () => { setSourcesOpen(false); setEditing('reading'); } : undefined}
          onUnlink={isAdmin ? (e) => { setSourcesOpen(false); setUnlinking(e); } : undefined}
          onShowChapter={showChapter} />
      )}
      {explaining && <SourcesExplainer onClose={() => { setExplaining(false); setSourcesOpen(true); }} />}
      {filterOpen && (
        <ChapterFilterSheet groupNames={groupNames} group={group} onGroup={setGroup} hasGhosts={hasGhosts}
          showGhosts={showGhosts} onToggleGhosts={toggleGhosts} onClose={() => setFilterOpen(false)} />
      )}
      {previewing && (
        <PreviewReader source={previewing.source} sourceName={previewing.sourceName} sourceId={previewing.sourceId} title={title}
          initialNumber={previewing.number} onClose={() => setPreviewing(null)} />
      )}
      {reviewingPanels && <PanelReview seriesId={id} title={title} rtl={series?.metadata?.readingDirection === 'RIGHT_TO_LEFT'} onClose={() => setReviewingPanels(false)} />}
      {chapterSheet && (
        <ChapterVersionsSheet number={chapterSheet.number} ghost={chapterSheet.ghost} book={chapterSheet.book}
          copies={versionsOf.get(chapterSheet.number) ?? []} sourceNames={sourceNames} isAdmin={isAdmin}
          // A chapter on the server: the accordion's rows, word for word (lib/chapterCopies.ts sheetCopies, 2026-12-14). A press on Read is a
          // press on its accordion row, and Endorse is the copy menu's.
          held={chapterSheet.book ? sheetCopies(copiesFor(chapterSheet.book), versionsOf.get(chapterSheet.number),
            { names: copyNames, coloredSource: keptData?.coloredSource ?? null }) : undefined}
          onReadHeld={chapterSheet.book ? (c) => { const b = chapterSheet.book!; setChapterSheet(null); if (c.ignored) pressIgnored(b, copiesFor(b)); else void readCopy(b, c); } : undefined}
          onEndorse={chapterSheet.book && isAdmin && chapterSheet.book.owned !== false
            ? (sid) => { const n = chapterSheet.number; setChapterSheet(null); void endorse(n, sid); } : undefined}
          canEndorse={(sid) => followedSource(sid) && (series?.sources ?? []).some((x) => x.sourceId === sid)}
          mayFetch={!!chapterSheet.ghost && canDownload(user)}
          // Replacing a file on the server is an admin's call: it changes what everyone reads -- and only a
          // file Uchiyomi downloaded can be replaced (`refetchable` above draws the same line): the server
          // answers `not_owned` for a /library file, so offering the button on one meant a danger dialog
          // followed by "none of those chapters can be fetched again". `!== false`, not `=== true`: `owned`
          // is absent on a server older than the field, and absent is not "no".
          mayReplace={!!chapterSheet.book && isAdmin && chapterSheet.book.owned !== false}
          onFetch={(copy) => {
            const { number: n, ghost } = chapterSheet;
            setChapterSheet(null);
            // The copy the person picked is the one fetched, on a deleted chapter too (#437): the server takes a pick of a
            // tombstone's number as it takes any pick, and lands it on the deleted row. It used to restore the tombstone's
            // own copy whatever was picked -- the copy from the source the series had moved away from. With no copy to
            // name (nothing lists the number, or a listing from before v0.33.0), a deleted chapter is restored by its row --
            // the copy stamped on it, when no followed source has one -- and a grey row is fetched by number.
            void (copy ? pickGhost(n, copy) : ghost?.bookId ? fetchDeleted(ghost.bookId) : fetchOne(n));
          }}
          onFetchRead={(copy) => { const n = chapterSheet.number; setChapterSheet(null); void fetchAndRead(n, copy); }}
          // An admin keeps another source's copy beside the endorsed one (bff lib/bookVersions.ts): fetched in the background, so the
          // sheet stays open and the row says Kept once it has landed.
          onKeep={isAdmin && chapterSheet.book ? async (copy) => {
            try {
              toast(tr('Keeping this copy…'), 'info', { busy: true, key: 'keep-copy' });
              const r = await api<{ result: string }>(`/api/admin/series/${encodeURIComponent(id)}/versions/keep`, { method: 'POST', json: { number: chapterSheet.number, sourceId: copy.source } });
              void applyChange(qc, { kind: 'chapters', seriesId: id });
              toast(r.result === 'kept' || r.result === 'already' ? tr('Copy kept') : tr('Could not keep this copy'), r.result === 'kept' || r.result === 'already' ? 'success' : 'error', { key: 'keep-copy' });
            } catch (e) { toast(actionFailure(e, tr('Could not keep this copy')), 'error'); }
          } : undefined}
          keptSources={new Set((keptData?.held?.[String(chapterSheet.number)] ?? []).map((v) => v.sourceId))}
          // ⚠️ The sheet closes FIRST, then the confirm opens: a Modal under a Sheet cannot be tapped.
          onReplace={(copy) => { const n = chapterSheet.number; setChapterSheet(null); void endorse(n, copy.source); }}
          // Delete the server's file for this chapter: the same confirm as the row menu's, opened after the sheet closes.
          onDelete={chapterSheet.book && isAdmin && chapterSheet.book.owned && !chapterSheet.book.pruned
            ? () => { const b = chapterSheet.book!; setChapterSheet(null); setConfirming({ what: 'delete', books: [b] }); } : undefined}
          // Read a version: the file on the server in the real reader, any other copy previewed from its source (read-only).
          canRead={(copy) => (copy.onDisk && !!chapterSheet.book && !chapterSheet.book.pruned) || (!copy.onDisk && !!copy.source && !!series?.sources?.some((x) => x.sourceId === copy.source))}
          onRead={(copy) => {
            const { number: n, book } = chapterSheet;
            if (copy.onDisk && book) { router.push(`/reader/?book=${book.id}`); return; }
            const src = series?.sources?.find((x) => x.sourceId === copy.source);
            if (!src) return;
            setChapterSheet(null);
            setPreviewing({ source: src.sourceId, sourceName: copy.sourceName || src.name, sourceId: src.sourceSeriesId, number: n });
          }}
          // Sheet for sheet, never stacked: the versions sheet closes and the plan opens.
          // Not while a change waits for review (a remap, an undo): the notice above the list offers that plan, and
          // confirming posting order here would overwrite it with a plan built on the wrong numbers. Nor on a series
          // numbered by its chapter titles (#379): its versions are other sources' copies of one chapter.
          onNumbering={isAdmin && listing?.numbering?.mode !== 'posting_order' && listing?.numbering?.mode !== 'titles' && !listing?.numbering?.pending
            ? () => { setChapterSheet(null); setNumberingSheet('posting_order'); } : undefined}
          onClose={() => setChapterSheet(null)} />
      )}
      {numberingSheet && isAdmin && <NumberingSheet seriesId={id} mode={numberingSheet} onClose={() => setNumberingSheet(null)} />}

      {deleting && series && (
        <ConfirmDialog
          title={tr('Remove from library?')}
          danger
          busy={busyAdmin}
          confirmLabel={tr('Remove')}
          confirmText={series.name}
          body={
            <>
              {/* An edition goes on its own: the work's other languages stay, and the Library's card shows them. */}
              {editions && series.lang && (
                <p className="mb-2">{tr('This removes the {language} edition. The other editions stay.', { language: languageName(series.lang) })}</p>
              )}
              <p><strong className="text-fog-100">{tr('No files are deleted.')}</strong>{' '}{tr('The chapters stay exactly where they are on disk, and nothing in your library folder is touched.')}</p>
              <p className="mt-2">{tr('Everyone’s reading progress, history, favourites and ratings are kept, so you can put it back at any time from Admin → Library, or just add it again.')}</p>
            </>
          }
          onConfirm={doDelete}
          onClose={() => setDeleting(false)}
        />
      )}
      {moving && (
        <MoveToLibrary n={1} busy={moveBusy} current={series ? { libraryId: series.libraryId } : undefined} onClose={() => setMoving(false)} onPick={async (libraryId, options) => {
          setMoveBusy(true);
          try {
            const result = await moveSeriesToLibrary([id], libraryId, options);
            void applyChange(qc, { kind: 'library', seriesIds: [id] });
            for (const k of [['series-privacy'], ['content-privacy']]) void qc.invalidateQueries({ queryKey: k });
            return result;
          } finally { setMoveBusy(false); }
        }} />
      )}
      {renaming && series?.folder && (
        <RenameFolderModal
          id={id}
          folder={series.folder}
          title={series.metadata?.title || series.name}
          onClose={() => setRenaming(false)}
          onSaved={() => { void applyChange(qc, { kind: 'series', seriesId: id }, { kind: 'chapters', seriesId: id }); }}
        />
      )}
      {editing && series && (
        // Keyed by the series: its fields are seeded once, from the series it opened on.
        <SeriesEditor key={id} id={id} series={series} tab={editing} onClose={() => setEditing(null)}
          onSaved={() => { void applyChange(qc, { kind: 'series', seriesId: id }, { kind: 'chapters', seriesId: id }); }}
          // Its Sources & translations link closes it first: one at a time, as the sheets above.
          onOpenSources={() => { setEditing(null); setSourcesOpen(true); }}
          onNewBanner={newBanner} />
      )}
      {editChapter && (
        <ChapterEditModal book={editChapter} onClose={() => setEditChapter(null)}
          onSaved={() => { void applyChange(qc, { kind: 'chapters', seriesId: id }); }} />
      )}
      {choosingOffline && catalog && (
        <OfflineSelectionSheet title={title} books={catalog.content} reading={pickerReading} saved={downloaded} queued={queuedBookIds}
          ascending={asc} onSave={saveOffline} onClose={() => setChoosingOffline(false)} />
      )}
      {collecting && <CollectionSheet seriesId={id} onClose={() => setCollecting(false)} />}
      {addingLang && series && (
        <AddSeriesDialog seed={{ kind: 'edition', of: id, title, ...addingLang }} sources={[]} mayFollow={isAdmin}
          onClose={() => setAddingLang(null)}
          // The new edition is in the work at once on a "Nothing yet" add, and once its first chapter lands otherwise.
          onAdded={() => { void applyChange(qc, { kind: 'series', seriesId: id }); }} />
      )}
      {unlinking && (
        <ConfirmDialog
          title={tr('Unlink the {language} edition?', { language: languageName(unlinking.lang) })}
          busy={busyAdmin}
          confirmLabel={tr('Unlink')}
          body={<p>{tr('It stays in your library as a series of its own, with its chapters and reading progress.')}</p>}
          onConfirm={unlink}
          onClose={() => setUnlinking(null)}
        />
      )}
      {findingMissing && (
        <FindMissingDialog seriesId={id} onClose={() => setFindingMissing(false)}
          onAddEdition={addEdition ? (o) => { setFindingMissing(false); addEdition(o); } : undefined} />
      )}
      {Toolbar}
      {/* After the select bar, which takes the same place and hides this one. */}
      <ContinueBar shown={barShown}>
        {reading.kind === 'caughtup' && reading.book
          ? <FollowButton compact seriesId={id} favorite={series?.yomi?.favorite} waitingFor={Math.floor(reading.book.number) + 1} />
          : <ContinueButton compact label={ctaText.label} disabled={!resumeBook} onOpen={openReader} />}
        <FollowKey compact seriesId={id} favorite={series?.yomi?.favorite} />
        <MoreKey compact onOpen={openMore} open={moreSheet} menu={false} />
      </ContinueBar>
      {more.element}
      {moreSheet && (
        <SeriesMoreSheet title={title} groups={moreGroups} notesHref={notesHref}
          onPick={(a) => { setMoreSheet(false); runAction(a); }} onClose={() => setMoreSheet(false)} />
      )}
      {confirming?.what === 'delete' && (
        <ConfirmDialog
          title={confirming.books.length === 1 ? tr('Delete 1 chapter from the server?') : tr('Delete {n} chapters from the server?', { n: confirming.books.length })}
          danger
          busy={acting}
          confirmLabel={tr('Delete from server')}
          body={
            <>
              <p>{confirming.books.length === 1
                ? tr('The file is deleted from the server. The chapter stays listed and everyone keeps their reading history, but anyone partway through it loses their place.')
                : tr('The files are deleted from the server. The chapters stay listed and everyone keeps their reading history, but anyone partway through one loses their place.')}</p>
              {/* The two skips the server applies for the same reasons the scheduled cleanup does, said
                  before the click rather than only in the toast after it. */}
              <p className="mt-2">{tr('A chapter somebody has bookmarked, and a chapter in a library you assembled yourself, is skipped.')}</p>
              <p className="mt-2">{tr('Fetch again brings a chapter back.')}</p>
              {(() => {
                const warn = unlistedWarning(confirming.books.length, unlisted?.unlisted.length ?? 0);
                return warn && <p role="alert" className="mt-2 text-amber-300" data-unlisted-warning>{warn}</p>;
              })()}
            </>
          }
          onConfirm={() => deleteBooks(confirming.books)}
          onClose={() => setConfirming(null)}
        />
      )}
      {culling && primarySource && (
        <CullSourcesDialog books={allBooks} primary={primarySource} sourceNames={sourceNames} busy={acting}
          mainCopy={(n) => versionsOf.get(n)?.find((c) => c.source === primarySource)}
          onApply={applyCull} onClose={() => setCulling(false)} />
      )}
      
      {ignoring && (
        <ConfirmDialog
          title={tr('Ignore this version of chapter {number}?', { number: ignoring.number })}
          danger
          busy={acting}
          confirmLabel={tr('Ignore this version')}
          body={
            <>
              <p>{tr('The file is removed from the server, and this source’s version of the chapter is not downloaded again, nor counted as missing or as a gap, until the source publishes a different version: then that one downloads as usual. Other sources’ copies are not affected.')}</p>
              <p className="mt-2">{tr('Undo is offered right after, and in Health → Recent repairs for two weeks. Un-ignore is on this chapter’s menu.')}</p>
            </>
          }
          onConfirm={() => void ignoreVersion(ignoring)}
          onClose={() => setIgnoring(null)}
        />
      )}
      {confirming?.what === 'refetch' && (
        <ConfirmDialog
          title={confirming.books.length === 1 ? tr('Fetch 1 chapter again?') : tr('Fetch {n} chapters again?', { n: confirming.books.length })}
          danger
          busy={acting}
          confirmLabel={tr('Fetch again')}
          body={<p>{tr('Each file is replaced with the copy the translation rules choose now. A different group’s copy may have a different page count, so reading positions inside the chapter may shift.')}</p>}
          onConfirm={() => refetchBooks(confirming.books)}
          onClose={() => setConfirming(null)}
        />
      )}
      {blocking && (
        <BlockGroupsDialog seriesId={id} books={blocking.books} ghosts={blocking.ghosts} copiesOf={(n) => versionsOf.get(n) ?? []}
          onClose={() => setBlocking(null)} onDone={() => { setBlocking(null); leaveSelect(); }} />
      )}
      {/* #240: a hide asks first -- it changes the series for everyone -- but it is no delete: the plain key, not the red. */}
      {hiding && (
        <ConfirmDialog
          title={hiding.length === 1 ? tr('Hide chapter {n}?', { n: hiding[0] }) : tr('Hide {n} chapters?', { n: hiding.length })}
          busy={acting}
          confirmLabel={hiding.length === 1 ? tr('Hide chapter {n}', { n: hiding[0] }) : tr('Hide {n} chapters', { n: hiding.length })}
          body={
            <>
              <p>{hiding.length === 1
                ? tr('Hidden for everyone: it leaves the chapter list, Continue, the unread counts, Updates and Health, and it is never downloaded again. For a chapter a source lists that is not part of this series.')
                : tr('Hidden for everyone: they leave the chapter list, Continue, the unread counts, Updates and Health, and they are never downloaded again. For chapters a source lists that are not part of this series.')}</p>
              <p className="mt-2">{hiding.length === 1
                ? tr('Nothing is deleted: Show hidden chapters, under More, brings it back as it was.')
                : tr('Nothing is deleted: Show hidden chapters, under More, brings them back as they were.')}</p>
            </>
          }
          onConfirm={() => void hideChapters(hiding)}
          onClose={() => setHiding(null)}
        />
      )}
      {translatingNext && (
        <TranslateAheadDialog unread={aheadUnread.length} all={ahead.all} onClose={() => setTranslatingNext(false)}
          onConfirm={(n, all) => {
            setTranslatingNext(false);
            if (all !== ahead.all) ahead.setAll(all);
            void ahead.queue(aheadUnread.slice(0, n).map((b) => b.id), all);
          }} />
      )}
      {showHidden && <HiddenChaptersDialog seriesId={id} onClose={() => setShowHidden(false)} onChanged={invalidateChapters} />}
      {/* Fork: Remove from series deletes, so the red key; it says how it differs from Hide and where the way back is. */}
      {removing && (
        <ConfirmDialog
          title={removing.length === 1 ? tr('Remove chapter {n} from the series?', { n: removing[0] }) : tr('Remove {n} chapters from the series?', { n: removing.length })}
          busy={acting}
          danger
          confirmLabel={tr('Remove from series')}
          body={
            <>
              <p>{removing.length === 1
                ? tr('Its file is deleted from the server, and the number is hidden for everyone and never listed or fetched again. For a chapter a source lists that is not part of this series. Hide chapter number does the same without deleting the file.')
                : tr('Their files are deleted from the server, and the numbers are hidden for everyone and never listed or fetched again. For chapters a source lists that are not part of this series. Hide chapter number does the same without deleting the files.')}</p>
              <p className="mt-2">{tr('A chapter somebody has bookmarked, and a chapter in a library you assembled yourself, is kept. Removed chapters, under More, brings a removed chapter back and lets the next check fetch it again.')}</p>
            </>
          }
          onConfirm={() => void removeFromSeries(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
      {showRemoved && <RemovedChaptersDialog seriesId={id} onClose={() => setShowRemoved(false)} onChanged={invalidateChapters} />}
      {coverPicker && <CoverPickerSheet seriesId={id} artVersion={series?.artVersion} onClose={() => setCoverPicker(false)} />}
      {talkFor && (() => {
        const b = books?.content.find((x) => x.id === talkFor);
        // A comment's "p. 12" opens the reader at that page.
        return (
          <ChapterTalkSheet bookId={talkFor} seriesId={id} title={b ? (b.metadata?.title || b.name || chapterLabel(b)) : tr('Comments')} subtitle={title}
            onPage={(n) => router.push(`/reader/?book=${talkFor}&page=${n}`)} onClose={() => setTalkFor(null)} overBottomNav />
        );
      })()}

      {/* v0.61.0: what AniList relates this series to -- sequels, prequels, side stories -- just above More like this. */}
      {/* The page's foot is asked for as it comes near (components/WhenNear.tsx, review #11), not with the first screen. */}
      <WhenNear key={id} ready={!!books && !!series}>
        <RelatedRail seriesId={id} />
        <MoreLikeThis seriesId={id} />
        {/* Fork: More like this, narrowed by the genres and tags a person picks (components/FindSimilar.tsx). */}
        <FindSimilar seriesId={id} />
      </WhenNear>
      {/* Room under the last rows for the phone's bar (ContinueBar), which can be up whenever the button has scrolled
          away; the select bar's own room takes over while Select is on. */}
      {!Toolbar && <div aria-hidden className="h-16 lg:hidden" />}
      {Toolbar && <SelectBarRoom />}
    </div>
  );
}

/**
 * Room under the last rows while the select bar is up, as tall as the bar is now: lib/layers.ts measures it for the
 * notices, and the room follows the same number. A fixed pb-40 fitted three rows of chips; v0.52.0's hint under the
 * bar adds a line with nothing ticked -- two in German, whose chips already wrap to four rows at 390 px -- and left
 * the last chapter half under the bar just as it is reached for. The fixed room stays until the bar is measured.
 * Its own component, so a bar that re-wraps re-renders this and not the page.
 */
/** The page of a series that is no longer there for this reader (2026-12-02). */
function SeriesGone({ onBack }: { onBack: () => void }) {
  return (
    <div role="status" data-series-gone className="flex min-h-screen-d flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="font-display text-xl font-semibold text-fog-100">{tr('No longer in your library')}</p>
      <p className="max-w-sm text-sm text-fog-400">{tr('This series was removed or moved somewhere you can’t see. Its reading history is kept.')}</p>
      <button type="button" onClick={onBack} className="btn-key mt-2">
        <IcChevronLeft width={16} height={16} aria-hidden className="rtl:-scale-x-100" />{tr('Back')}
      </button>
    </div>
  );
}

function SelectBarRoom() {
  const { toolbarHeight } = useLayers();
  return toolbarHeight
    ? <div aria-hidden style={{ height: `calc(${toolbarHeight}px + env(safe-area-inset-bottom) + 1rem)` }} />
    : <div aria-hidden className="h-40 lg:h-24" />;
}

// Keep the server-backed tree unmounted while offline, including all query and permission hooks.
// A restored connection gets one chance to load the full series. Missing entries fall back in place.
function SeriesEntry() {
  const params = useSearchParams();
  const id = params.get('id') || '';
  const { user } = useAuth();
  const offline = useOfflineStatus();
  // Navigating between two saved series changes only the query string. Reset the active group,
  // pager and any missing-catalog fallback before the new series paints.
  const key = JSON.stringify([user?.id, id]);
  if (offline) return user ? <OfflineSeries key={key} owner={user.id} id={id} canShowAll={false} /> : null;
  return <ConnectedSeries key={key} owner={user?.id} id={id} onDevice={params.get('device') === '1'} />;
}

function ConnectedSeries({ owner, id, onDevice }: { owner?: string; id: string; onDevice: boolean }) {
  const [missing, setMissing] = useState<'chapter' | 'series'>();
  const onUnavailable = useCallback((hasCatalog: boolean) => setMissing(hasCatalog ? 'chapter' : 'series'), []);
  useEffect(() => { if (!onDevice) setMissing(undefined); }, [onDevice]);
  if (owner && onDevice && missing) {
    return <OfflineSeries owner={owner} id={id} canShowAll={missing === 'chapter'} />;
  }
  return <SeriesInner onUnavailable={onUnavailable} />;
}

function OfflineSeries({ owner, id, canShowAll }: { owner: string; id: string; canShowAll: boolean }) {
  const params = useSearchParams();
  const { user } = useAuth();
  const backHref = deviceLibraryHref(undefined, undefined, params.get('returnTo') ?? '');
  const [asc, setAsc] = useState(() => chapterOrderAsc(user?.settings));
  const { data, refetch } = useQuery({
    queryKey: ['device-series-detail', owner, id], staleTime: 0, gcTime: 0, networkMode: 'always',
    queryFn: () => listSeriesDownloads(id, owner),
  });
  useEffect(() => {
    const refresh = () => { void refetch(); };
    window.addEventListener('uchiyomi-offline-chapters-changed', refresh);
    return () => window.removeEventListener('uchiyomi-offline-chapters-changed', refresh);
  }, [refetch]);
  const saved = useMemo(() => deviceSeries(data ?? [], owner, asc)[0], [data, owner, asc]);
  if (!saved) return (
    <div className="safe-top px-4 pt-6" data-device-detail>
      <Link prefetch={false} href={backHref} className="btn-key"><IcChevronLeft width={16} height={16} />{tr('Library')}</Link>
      {data && <p className="mt-6 text-fog-400">{tr('No downloads yet')}</p>}
    </div>
  );
  return <SavedSeriesDetail saved={saved} asc={asc} flipOrder={() => setAsc(!asc)} backHref={backHref} canShowAll={canShowAll} />;
}

function SavedSeriesDetail({ saved, asc, flipOrder, backHref, canShowAll }: {
  saved: DeviceSeries; asc: boolean; flipOrder: () => void; backHref: string; canShowAll: boolean;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const { id } = saved;
  const back = () => window.history.length > 1 ? router.back() : router.replace(backHref);
  const [group, setGroup] = useState(ALL_GROUPS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState(chapterViewOn);
  const [compact] = useState(compactChaptersOn);
  const [page, setPage] = useState<number | null>(null);
  const chaptersTop = useRef<HTMLDivElement>(null);
  const wide = useWideViewport();
  const nativeSide = useNativeSidebar();
  const ctaRef = useRef<HTMLDivElement>(null);
  const ctaOut = useOutOfView(ctaRef, nativeSide ? '-64px 0px 0px 0px' : '-64px 0px -160px 0px');

  const meta = saved.metadata;
  const { resume, title, chapters, unread } = saved;
  const read = chapters.length - unread;
  const progressText = readCountText(read, chapters.length);
  const openReader = () => { if (resume) router.push(deviceReaderHref(resume.bookId)); };
  const groupNames = useMemo(() => chapterGroups(chapters), [chapters]);
  const rows = useMemo(() => chapters.filter(c => matchesGroup(c, group)).map(copy => ({
    kind: 'book' as const, book: savedChapterBook(copy), copy,
  })), [chapters, group]);
  const size = pageSizeFor(showAllChaptersOn(user?.settings), rows.length);
  const pages = pageCount(rows.length, size);
  const start = pageOf(rows, row => row.book.id === resume?.bookId, size);
  const shownPage = clampPage(page ?? start, rows.length, size);
  const pager = pages > 1 && <ChapterPager page={shownPage} pages={pages} rows={rows} asc={asc}
    onPage={index => { setPage(index); chaptersTop.current?.scrollIntoView({ block: 'start' }); }} />;
  const author = meta?.author || meta?.publisher;
  const volumes = chapters.filter(c => isVolumeName(c.title)).length > chapters.length / 2;
  const bits = [
    author && <span className="text-fog-300">{tr('by {author}', { author: `\u2068${author}\u2069` })}</span>,
    meta?.status && <span className="capitalize">{statusText(meta.status)}</span>,
    bookCountText(chapters.length, volumes),
    unread > 0 && <span className="text-accent">{tr('{n} unread', { n: unread })}</span>,
  ].filter(Boolean);
  const disabled = () => {};
  const favourite = (compact: boolean) => <SeriesKey icon={<IcHeart width={20} height={20} />} label={tr('Favourite')} compact={compact} disabled onClick={disabled} />;
  const more = (compact: boolean) => <SeriesKey icon={<IcMore width={20} height={20} />} label={tr('More')} compact={compact} disabled onClick={disabled} />;

  return (
    <div data-device-detail className="relative min-h-screen-d">
      <SeriesBanner id={id} title={title} saved={saved} wide={wide} back={back} Meta={<SeriesMeta metaBits={bits} />} />
      <div className="px-4 lg:grid lg:grid-cols-[260px_1fr] lg:gap-8 lg:px-0">
        <div className="relative z-10 lg:-mt-48 lg:sticky lg:top-[calc(var(--topbar-h)+1rem)] lg:self-start">
          {wide && <DeviceCover chapter={saved.cover} online={false} className="aspect-[2/3] w-full rounded-2xl border border-ink-600 shadow-lift" />}
          <div className="mt-4 flex flex-col gap-2.5">
            <div ref={ctaRef}><ContinueButton label={resume?.label ?? tr('Nothing to read yet')} disabled={!resume} onOpen={openReader} /></div>
            {resume?.caption && <p data-continue-caption className="-mt-1 truncate text-center text-xs text-fog-500">{resume.caption}</p>}
            {progressText && <ReadProgress read={read} total={chapters.length} text={progressText} />}
            <div data-series-keys className="mt-0.5 grid auto-cols-fr grid-flow-col gap-1.5">
              {favourite(false)}
              <SeriesKey icon={<IcDownload width={20} height={20} />} label={tr('Offline')} name={tr('Manage downloads')} onClick={() => router.push('/downloads/')} />
              <SeriesKey icon={<IcListAdd />} label={tr('List')} disabled onClick={disabled} />
              {more(false)}
            </div>
          </div>
        </div>
        <div className="mt-7 flex min-w-0 flex-col gap-4 lg:mt-4">
          {!!meta?.genres?.length && (
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
              {meta.genres.slice(0, 8).map(g => <span key={g} className="chip shrink-0 text-xs" aria-disabled>{g}</span>)}
            </div>
          )}
          {meta?.summary && (
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)} className="max-w-3xl text-start text-sm leading-relaxed text-fog-300">
              <span className={expanded ? '' : 'line-clamp-3 lg:line-clamp-4'}>{meta.summary}</span>
            </button>
          )}
          <div ref={chaptersTop} className="scroll-mt-20">
            <ChapterToolbar onDevice offline={!canShowAll} toggleDevice={() => router.replace('/series/?id=' + encodeURIComponent(id))}
              asc={asc} flipOrder={() => { flipOrder(); setPage(null); }} hasFilters={groupNames.length > 0}
              activeFilters={group === ALL_GROUPS ? 0 : 1} openFilters={() => setFilterOpen(true)} view={view} setView={setView} />
            {group !== ALL_GROUPS && (
              <p className="mb-2 text-xs text-fog-500">{tr('{n} of {m} chapters match', { n: rows.length, m: chapters.length })}</p>
            )}
            {pager}
            <div className={chapterRowsClass(view)} data-chapter-rows={view}>
              {pageSlice(rows, shownPage, size).map(({ book, copy }) => (
                <ChapterRow key={book.id} book={book} localCopy={copy} downloaded queued={false} compact={compact} />
              ))}
            </div>
            {pager}
          </div>
        </div>
      </div>
      {filterOpen && <ChapterFilterSheet groupNames={groupNames} group={group}
        onGroup={value => { setGroup(value); setPage(null); setFilterOpen(false); }}
        hasGhosts={false} showGhosts={false} onToggleGhosts={disabled} onClose={() => setFilterOpen(false)} />}
      <ContinueBar shown={!wide && ctaOut}>
        <ContinueButton compact label={resume?.label ?? tr('Nothing to read yet')} disabled={!resume} onOpen={openReader} />
        {favourite(true)}{more(true)}
      </ContinueBar>
      <div aria-hidden className="h-20 lg:hidden" />
    </div>
  );
}

export default function SeriesPage() {
  return (
    <Suspense fallback={<div className="min-h-screen-d" />}>
      <SeriesEntry />
    </Suspense>
  );
}

/** More like this (GET /api/series/:id/similar), asked only once the page's foot is near (WhenNear above). */
function MoreLikeThis({ seriesId }: { seriesId: string }) {
  const { data: similar } = useQuery({ queryKey: ['similar', seriesId], queryFn: () => api<{ content: Series[] }>(`/api/series/${seriesId}/similar`), enabled: !!seriesId });
  if (!similar?.content?.length) return null;
  return (
    <section className="mt-10">
      <SectionTitle>{tr('More like this')}</SectionTitle>
      <ScrollRail label={tr('More like this')} className={CARD_RAIL}>{similar.content.map((s) => <SeriesCard key={s.id} series={s} />)}</ScrollRail>
    </section>
  );
}
