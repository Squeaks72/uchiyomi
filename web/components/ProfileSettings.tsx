'use client';
import { useEffect, useRef, useState } from 'react';
import { removalPolicy, setRemovalPolicy, type Retention } from '@/lib/offlineManagement';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { msgOf } from '@/components/ConfirmDialog';
import { NotificationsSection } from '@/components/AdminNotifications';
import { useAuth } from '@/lib/auth';
import { requestPersist, storageEstimate } from '@/lib/downloads';
import { deviceId } from '@/lib/device';
import { bytes } from '@/lib/format';
import { readShownOnce } from '@/lib/shownOnce';
import { setTypeToSearchOn, typeToSearchOn } from '@/lib/typeToSearch';
import { compactChaptersOn, setCompactChaptersOn } from '@/lib/compactChapters';
import { setTitleIgnored } from '@/lib/ignoredTitles';
import { keepAdultOn, setKeepAdultOn } from '@/lib/adult';
import { useBanners } from '@/lib/bannerPref';
import { useBlurAdult } from '@/lib/blurPref';
import { showAllChaptersOn } from '@/lib/showAllChapters';
import { notifyOnlyNextOn } from '@/lib/notifyOnlyNext';
import { contextMenusOn, setContextMenusOn } from '@/lib/contextMenus';
import { ReaderPrefs, loadPrefs, savePrefs, syncPrefsFromServer } from '@/lib/readerPrefs';
import { COLUMN_WIDTH, loadDevicePrefs, saveDevicePrefs, type ColorFilter, type DevicePrefs } from '@/lib/readerDevice';
import type { TapLayout } from '@/lib/readerGesture';
import { ReaderKeys } from '@/components/ReaderKeys';
import { Avatar, AVATAR_EMOJIS, AVATAR_COLORS, type AvatarData } from '@/components/Avatar';
import { FRAMES, badgeCaption, badgeEarned, badgeOfFrame, frameName, type AvatarFrame } from '@/lib/badges';
import type { Stats } from '@/components/ProfileYou';
import { ProgressBar } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { IcBell, IcCheck, IcChevronRight, IcDownload, IcLock, IcMoments, IcSliders, IcSparkle } from '@/components/icons';
import { t as tr, LOCALES, keys, type Locale } from '@/lib/i18n';
import { useT } from '@/lib/I18nProvider';
import {
  ChoiceRow, EditorSheet, LinkRow, MoreOptions, Row, RowBlock, RowGroup, RowSubgroup, SegmentedRow, SelectRow, SummaryRow, SwitchRow,
  useAutosave, useEditor,
} from '@/components/settings';
import type { PageView } from '@/components/ConsoleLayout';
import { ModeArt, RepeatedArt, ThemeArt, ToneArt, WideArt } from '@/components/settingsArt';
import { inDesktopWindow, isDesktop } from '@/lib/desktop';
import { hasNativeAppActions, requestNativeAppAction, usesNativeCache } from '@/lib/native';
import { useIncognito } from '@/components/IncognitoBanner';
import { INCOGNITO_TEXT } from '@/lib/incognito';
import { COMMENTS_TEXT, talkWantedOf } from '@/lib/comments';
import { TONES, toneOf, type Tone } from '@/lib/tone';
import { PrivateLibraryDefaults } from '@/components/ContentScopePicker';

/**
 * The profile's settings pages: General · Appearance · Reading · This device (v0.86.0), rows of the profile's one list
 * since v0.88.0 (components/ConsoleLayout.tsx), which app/profile/page.tsx draws with its other pages.
 *
 * Before v0.39.0 these lived as eleven cards across two tabs, and every card saved its own way; v0.39.0 made every row
 * save the moment it changes and say so beside the control (`SaveState`). Until v0.86.0 they were four cards of 31 rows
 * on one screen, with seventeen paragraphs of help: the language and four behaviour switches under Appearance, the
 * weekly goal and Incognito under Reading. Now each row is where its name says, a row's help folds to two lines, and a
 * category's line in the list says what is set in it.
 */
export function useProfileSettingsViews(): { views: Record<string, PageView>; pointer: boolean; nativeControls: boolean } {
  // Uchiyomi Desktop (lib/desktop.ts): no This device -- no offline copies (the chapters are already on this disk;
  // copying them into the window's storage would store every one twice), no push service, and the app is installed.
  const desktop = isDesktop();
  const pointer = useHoverPointer();
  const { user } = useAuth();
  const { lang } = useT();
  const incognito = useIncognito();
  const [nativeControls, setNativeControls] = useState(false);
  useEffect(() => { setNativeControls(hasNativeAppActions()); }, []);

  // The reader's defaults, held here for Reading's rows and the line that sums them up.
  const [prefs, setPrefs] = useState(loadPrefs);
  useEffect(() => {
    let live = true;
    syncPrefsFromServer().then((p) => { if (live) setPrefs(p); });
    return () => { live = false; };
  }, []);
  /** ⚠️ The one writer: `savePrefs`, local first with the server PUT debounced (ReadingSection says why). */
  const setReader = (p: Partial<ReaderPrefs>) => { const n = { ...prefs, ...p }; setPrefs(n); savePrefs(n); };

  const [usage, setUsage] = useState({ usage: 0, quota: 0 });
  useEffect(() => { if (!desktop) storageEstimate().then(setUsage); }, [desktop]);

  const so = (user?.settings?.smartOffline ?? {}) as { enabled?: boolean };
  const views: Record<string, PageView> = {
    general: {
      icon: <IcSliders width={18} height={18} />, tint: 'bg-slate-400/15 text-slate-200',
      summary: [LOCALES.find((l) => l.code === lang)?.name ?? lang, incognito.on ? tr(INCOGNITO_TEXT[0]) : null].filter(Boolean).join(' · '),
      pane: <GeneralPane pointer={pointer} />,
    },
    appearance: {
      icon: <IcSparkle width={18} height={18} />, tint: 'bg-violet-500/15 text-violet-300',
      summary: `${tr(TONES.find((t) => t.key === toneOf(user?.settings?.tone))!.label)} · ${colorName(user?.settings?.accent || DEFAULT_ACCENT)}`,
      pane: <AppearanceSection />,
    },
    reading: {
      icon: <IcMoments width={18} height={18} />, tint: 'bg-amber-500/15 text-amber-300',
      summary: `${prefs.mode === 'paged' ? tr('Paged (swipe)') : tr('Webtoon (scroll)')} · ${tr(THEME_LABEL[prefs.theme])}`,
      description: tr('These are your defaults for every series. In the reader, a change to the mode, page tone, pages per view or direction is kept for that series only, and the reader’s sheet can reset a series to these. Rows marked This device stay on this device.'),
      pane: <ReadingSection prefs={prefs} set={setReader} />,
    },
    notifications: {
      icon: <IcBell width={18} height={18} />, tint: 'bg-rose-500/15 text-rose-300',
      summary: notifyOnlyNextOn(user?.settings) ? tr('Only my next chapter') : undefined,
      pane: <NotificationsPane />,
    },
    device: {
      icon: <IcDownload width={18} height={18} />, tint: 'bg-sky-500/15 text-sky-300',
      summary: [usage.usage > 0 ? bytes(usage.usage) : null, so.enabled ? tr('Keep favorites offline') : null].filter(Boolean).join(' · ') || undefined,
      pane: <DevicePane usage={usage} nativeControls={nativeControls} />,
    },
  };
  return { views, pointer, nativeControls };
}

/**
 * Whether this device has a pointer that can hover -- a mouse or a trackpad -- rather than only a touchscreen. The
 * compact chapter list and type-to-search do nothing on a phone or a tablet held alone, so their rows are not drawn
 * there (v0.86.0). Read on the first render where there is a window (the page renders on the client), and followed: a
 * tablet that gains a trackpad gains the rows.
 */
function useHoverPointer(): boolean {
  const query = '(any-hover: hover)';
  const [on, setOn] = useState(() => typeof window === 'undefined' || !window.matchMedia || window.matchMedia(query).matches);
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(query);
    const read = () => setOn(m.matches);
    read();
    m.addEventListener?.('change', read);
    return () => m.removeEventListener?.('change', read);
  }, []);
  return on;
}

const THEME_LABEL = { amoled: 'Original', paper: 'Paper', sepia: 'Sepia', gray: 'Gray' } as const;

/* ============================== Notifications ============================== */

/**
 * Everything about being told things, on one page (2026-11-18): push on this device, which new chapters, the series subscribed to, and --
 * for admins -- the server-health alerts and where the server-wide targets (webhooks, email) are set up.
 */
function NotificationsPane() {
  const { user, setSettings, isAdmin } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  // Only tell this account about a new chapter when it is the one it would read next (bff lib/nextUp.ts). On the account
  // like the switch above; the server reads it when it sends a push or a person-aimed target's message.
  const notifyOnlyNext = notifyOnlyNextOn(user?.settings);
  const saveNotifyOnlyNext = async (next: boolean) => {
    const prev = notifyOnlyNext;
    setSettings({ notifyOnlyNext: next });
    try { await api('/api/settings', { method: 'PUT', json: { notifyOnlyNext: next } }); }
    catch (e) { setSettings({ notifyOnlyNext: prev }); throw e; }
  };
  // Health alerts on this admin's devices (2026-11-18, bff lib/push.ts notifyAdmins): the kinds turned off, by tag, on the account.
  const healthOff: string[] = Array.isArray(user?.settings?.healthPushOff) ? user!.settings.healthPushOff : [];
  const saveHealthPush = (tag: string) => async (on: boolean) => {
    const prev = healthOff;
    const next = on ? prev.filter((t) => t !== tag) : [...new Set([...prev, tag])];
    setSettings({ healthPushOff: next });
    try { await api('/api/settings', { method: 'PUT', json: { healthPushOff: next } }); }
    catch (e) { setSettings({ healthPushOff: prev }); throw e; }
  };
  const subs = useQuery({ queryKey: ['subscriptions'], queryFn: () => api<{ content: { id: string; title: string }[] }>('/api/subscriptions'), staleTime: 30_000 });
  const unsubscribe = async (id: string) => {
    try {
      await api(`/api/series/${encodeURIComponent(id)}/subscription`, { method: 'DELETE' });
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['subscription', id] });
    } catch { toast(tr('Could not save'), 'error'); }
  };
  const list = subs.data?.content ?? [];
  // Follow's notices (2026-12-02, bff lib/follow.ts): following a series tells you about its new chapters unless this is
  // off. Off unsubscribes every followed series (they stay followed: Updates and Home still show them); on subscribes them.
  const follow = useQuery({ queryKey: ['follow-notify'], queryFn: () => api<{ on: boolean; devices: number; push: boolean }>('/api/follow/notify'), staleTime: 30_000 });
  const saveFollowNotify = async (on: boolean) => {
    qc.setQueryData(['follow-notify'], (old: { on: boolean } | undefined) => (old ? { ...old, on } : old));
    try {
      await api('/api/follow/notify', { method: 'PUT', json: { on } });
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['subscription'] });
    } catch (e) { void qc.invalidateQueries({ queryKey: ['follow-notify'] }); throw e; }
  };
  return (
    <>
      {!isDesktop() && <DeviceSection only="push" />}
      <EmailSection />
      <QuietHoursSection />
      <NotificationsSection mine />
      <RowGroup title={tr('New chapters')}>
        <SwitchRow id="notify-only-next" label={tr('Only tell me about my next chapter')}
          help={tr('A new chapter notifies you only when it is the one you would read next: you are caught up, with nothing older unread or half read. A chapter replaced with a better copy tells you only when it is that chapter. Saved to your account.')}
          on={notifyOnlyNext} onChange={saveNotifyOnlyNext} />
        <SwitchRow id="follow-notify" label={tr('Notify me about series I follow')}
          help={tr('New chapters of the series you follow reach your devices and your email digest. Off, they still show in Updates and on Home. Saved to your account.')}
          on={follow.data?.on ?? true} disabled={!follow.data} onChange={saveFollowNotify} />
        <NotifyAdultRow />
        <Row stacked label={list.length === 1 ? tr('Notified about 1 series') : tr('Notified about {n} series', { n: list.length })}
          help={tr('You are told about every new chapter of these. Follow or unfollow with the heart on a series page.')}>
          {list.length > 0 && (
            <ul className="mt-1 max-h-72 divide-y divide-ink-800/70 overflow-y-auto rounded-lg border border-ink-800" data-lenis-prevent data-subscription-list>
              {list.map((s) => (
                <li key={s.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <Link href={`/series/?id=${s.id}`} dir="auto" className="min-w-0 flex-1 truncate text-fog-100 hover:text-accent">{s.title}</Link>
                  <button type="button" onClick={() => void unsubscribe(s.id)} className="btn-key shrink-0 text-xs" data-unsubscribe={s.id}>{tr('Stop notifying')}</button>
                </li>
              ))}
            </ul>
          )}
        </Row>
      </RowGroup>
      {isAdmin && (
        <RowGroup id="health-alerts" title={tr('Health alerts on your devices')}>

            {([
              ['sources', tr('Sources that stop working'), tr('A source failing its checks: searching, listing chapters, or downloading pages.')],
              ['extensions', tr('Extension problems'), tr('Extensions that could not update, are no longer offered, or whose repositories could not be read.')],
              ['solver', tr('Cloudflare helper'), tr('The Cloudflare helper needing attention, and recovering.')],
              ['autofix', tr('Nightly fixes that need you'), tr('The nightly Fix everything left cards only you can decide.')],
              ['notify', tr('Notification targets switched off'), tr('A webhook or email target turned off after failing.')],
              ['requests', tr('Series requests'), tr('A reader asked for a series the library does not have.')],
              ['health', tr('Health got worse'), tr('A Health check turned amber or red, or found clearly more than before.')],
              ['nightly', tr('Nightly run problems'), tr('The nightly repair failed, was interrupted, is overdue, or ran the safe repair because no backup was recent.')],
              ['engine', tr('Extension engine'), tr('The extension engine stopped answering, and when it is back.')],
            ] as const).map(([tag, label, help]) => (
              <SwitchRow key={tag} id={`health-push-${tag}`} label={label} help={help} on={!healthOff.includes(tag)} onChange={saveHealthPush(tag)} />
            ))}
        </RowGroup>
      )}
      {isAdmin && (
        <RowGroup title={tr('Server-wide')}>
          <LinkRow label={tr('Email provider and server-wide targets')} help={tr('The mail account everyone’s email is sent from, and targets for the whole server. Admin → Settings → Notifications.')}
            href="/admin/?tab=settings&section=notifications" />
        </RowGroup>
      )}
    </>
  );
}

/** bff routes/notifyPrefs.ts: quiet hours, 18+ in notifications, and the last email that could not be sent. */
interface NotifyPrefs {
  quietHours: { on: boolean; from: number; to: number; now: boolean };
  adult: boolean;
  timezone: string;
  emailError: { message: string; at: string } | null;
}
const useNotifyPrefs = () => useQuery({ queryKey: ['notify-prefs'], queryFn: () => api<NotifyPrefs>('/api/me/notify-prefs'), staleTime: 30_000 });
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }));

/**
 * Quiet hours (2026-12-02): push and this person's own email wait until the window ends, then come as one catch-up. Off by
 * default; the hours are the server's clock, whose time zone the help names.
 */
function QuietHoursSection() {
  const qc = useQueryClient();
  const prefs = useNotifyPrefs();
  const d = prefs.data;
  if (!d) return null;
  const save = async (next: Partial<NotifyPrefs['quietHours']>) => {
    const qh = { on: d.quietHours.on, from: d.quietHours.from, to: d.quietHours.to, ...next };
    await api('/api/me/notify-prefs', { method: 'PUT', json: { quietHours: qh } });
    await qc.invalidateQueries({ queryKey: ['notify-prefs'] });
  };
  return (
    <RowGroup title={tr('Quiet hours')}>
      <SwitchRow id="quiet-hours-on" label={tr('Quiet hours')}
        help={tr('No push or email during these hours. What arrives meanwhile is sent together when they end. Times are the server’s ({tz}).', { tz: d.timezone })}
        on={d.quietHours.on} onChange={(on) => save({ on })} />
      {d.quietHours.on && (
        <>
          <SelectRow label={tr('From')} value={String(d.quietHours.from)} options={HOUR_OPTIONS}
            onChange={(v) => save({ from: Number(v) })} />
          <SelectRow label={tr('Until')} value={String(d.quietHours.to)} options={HOUR_OPTIONS}
            onChange={(v) => save({ to: Number(v) })} />
        </>
      )}
    </RowGroup>
  );
}

/** 18+ series in this person's push and email (2026-12-02): hidden unless they choose to include them. */
function NotifyAdultRow() {
  const qc = useQueryClient();
  const prefs = useNotifyPrefs();
  if (!prefs.data) return null;
  return (
    <SwitchRow id="notify-adult" label={tr('Include 18+ series')}
      help={tr('Push and email name 18+ series only when this is on, so they never show on your lock screen or in your inbox unless you want them to.')}
      on={prefs.data.adult}
      onChange={async (adult) => { await api('/api/me/notify-prefs', { method: 'PUT', json: { adult } }); await qc.invalidateQueries({ queryKey: ['notify-prefs'] }); }} />
  );
}

/**
 * Email (2026-11-18, bff routes/readerEmail.ts): the reader's own address, confirmed with a code sent to it, then a test and an on/off. The
 * mail goes through the account the admin chose for readers; with none chosen the row says so.
 */
function EmailSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useQuery({ queryKey: ['me-email'], queryFn: () => api<{ address: string | null; verified: boolean; on: boolean; pending: boolean; available: boolean }>('/api/me/email'), staleTime: 30_000 });
  // The last email that could not be sent (2026-12-02): it used to fail without a word.
  const emailError = useNotifyPrefs().data?.emailError ?? null;
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const d = me.data;
  useEffect(() => { if (d?.address) setAddress(d.address); }, [d?.address]);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); if (ok) toast(ok, 'success'); await qc.invalidateQueries({ queryKey: ['me-email'] }); }
    catch (e) { toast(msgOf(e, tr('Could not save')), 'error'); } finally { setBusy(false); }
  };
  if (!d) return null;
  if (!d.available && !d.address) {
    return (
      <RowGroup title={tr('Email')}>
        <Row id="email-address" stacked label={tr('Email notifications')} help={tr('Email is not set up on this server. An admin can choose an email account for readers in Admin → Settings → Notifications.')} />
      </RowGroup>
    );
  }
  const changed = address.trim() !== (d.address ?? '');
  return (
    <RowGroup title={tr('Email')}>
      <Row id="email-address" stacked label={tr('Your email address')}
        help={d.verified ? tr('Confirmed. New chapters of the series you subscribe to, and answers to your requests, are emailed here.') : tr('We send a 6-digit code to confirm it is yours.')}>
        <div className="flex flex-wrap gap-2">
          <input type="email" value={address} onChange={(e) => setAddress(e.target.value)} placeholder={tr('you@example.com')} aria-label={tr('Your email address')}
            className="field min-w-0 flex-1" autoComplete="email" data-email-address />
          {(changed || (!d.verified && !d.pending)) && (
            <button type="button" className="btn-key btn-key-primary" disabled={busy || !address.trim()} data-email-send-code
              onClick={() => void run(() => api('/api/me/email', { method: 'PUT', json: { address: address.trim() } }), tr('Code sent. Check your inbox.'))}>
              {tr('Send code')}
            </button>
          )}
        </div>
        {d.pending && !changed && !d.verified && (
          <div className="mt-2 flex flex-wrap gap-2">
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="123456" aria-label={tr('Code')}
              className="field w-32" data-email-code />
            <button type="button" className="btn-key btn-key-primary" disabled={busy || code.length !== 6} data-email-verify
              onClick={() => void run(() => api('/api/me/email/verify', { json: { code } }), tr('Email confirmed'))}>{tr('Confirm')}</button>
            <button type="button" className="btn-key" disabled={busy}
              onClick={() => void run(() => api('/api/me/email', { method: 'PUT', json: { address: address.trim() } }), tr('Code sent. Check your inbox.'))}>{tr('Send again')}</button>
          </div>
        )}
        {d.verified && !changed && (
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn-key" disabled={busy} data-email-test
              onClick={() => void run(() => api('/api/me/email/test', { method: 'POST' }), tr('Test email sent'))}>{tr('Send a test')}</button>
            <button type="button" className="btn-key" disabled={busy}
              onClick={() => void run(() => api('/api/me/email', { method: 'DELETE' }), tr('Email removed'))}>{tr('Remove')}</button>
          </div>
        )}
      </Row>
      {d.verified && (
        <SwitchRow id="email-on" label={tr('Email notifications')} help={tr('Turn off to stop the emails without removing the address.')}
          on={d.on} onChange={async (on) => { await api('/api/me/email/on', { method: 'PUT', json: { on } }); await qc.invalidateQueries({ queryKey: ['me-email'] }); }} />
      )}
      {d.verified && emailError && (
        <Row stacked label={tr('The last email could not be sent')}
          help={tr('{when}: {why} Send a test to try again, or ask the admin to check the email account.', { when: new Date(emailError.at).toLocaleString(), why: emailError.message })} keepHelp />
      )}
    </RowGroup>
  );
}

/* ================================ General ================================ */

/** The language, how series pages list chapters, the shortcuts, and Incognito. */
function GeneralPane({ pointer }: { pointer: boolean }) {
  const { user, setSettings } = useAuth();
  const { lang, setLang } = useT();
  const incognito = useIncognito();
  // Read after mount: localStorage is not there during the static export's render.
  const [typeSearch, setTypeSearch] = useState(true);
  useEffect(() => { setTypeSearch(typeToSearchOn()); }, []);
  const [compactList, setCompactList] = useState(false);
  useEffect(() => { setCompactList(compactChaptersOn()); }, []);
  const [banners, setBanners] = useBanners();
  const [keepAdult, setKeepAdult] = useState(false);
  useEffect(() => { setKeepAdult(keepAdultOn()); }, []);
  const [contextMenus, setContextMenus] = useState(true);
  useEffect(() => { setContextMenus(contextMenusOn()); }, []);
  // Show all chapters at once (lib/showAllChapters.ts): on the account like Reduce effects, so every device the
  // reader signs in on opens the whole list; optimistic, and put back when the server refuses.
  const showAllChapters = showAllChaptersOn(user?.settings);
  const saveShowAllChapters = async (next: boolean) => {
    const prev = showAllChapters;
    setSettings({ showAllChapters: next });
    try { await api('/api/settings', { method: 'PUT', json: { showAllChapters: next } }); }
    catch (e) { setSettings({ showAllChapters: prev }); throw e; }
  };

  // ⚠️ Read at render time, not held in state. I18nProvider remounts its entire subtree on a language change,
  // so picking a language while a once-only secret is on screen -- the OPDS password, a fresh API token, the 2FA
  // recovery codes, all on other tabs -- destroys it permanently (the server keeps only a hash) and kills a
  // half-finished 2FA enrolment mid-QR-scan. Any tab switch re-renders this component, so the guard is
  // current by the time the menu can be reached. See lib/shownOnce.ts.
  const locked = !!readShownOnce('opds.link') || !!readShownOnce('apiToken.fresh') || !!readShownOnce('totp.recovery');

  return (
    <>
      {/* One group where there were three of one or two rows each (2026-11-16: "menus feel chaotic"). The duplicate
          Notifications group was a merge leftover: the same switch and id drawn twice. */}
      <RowGroup title={tr('Behaviour')}>
        <SwitchRow id="show-all-chapters" label={tr('Show all chapters at once')}
          help={tr('A series page lists every chapter, including those not here yet, on one page instead of a hundred at a time. Saved to your account.')}
          on={showAllChapters} onChange={saveShowAllChapters} />
        {/* This device only, and only a computer's rows change: lib/compactChapters.ts. Off by default -- the default
            chapter row is the deliberate look, and taking part of it away is the reader's choice. Not drawn where there
            is no pointer to point with. */}
        {pointer && (
          <SwitchRow id="compact-chapters" device label={tr('Compact chapter list')}
            help={tr('On a computer, chapter rows without thumbnails, and their buttons appear when you point at a row. Phones and tablets are unchanged. This device only.')}
            on={compactList} onChange={(next) => { setCompactChaptersOn(next); setCompactList(next); }} />
        )}
        {/* This device only (lib/typeToSearch.ts says why): single-key shortcuts must be possible to switch off. */}
        {pointer && (
          <SwitchRow id="type-to-search" device label={tr('Type anywhere to search')}
            help={tr('Start typing a title on any page to open search with it. This also switches the / shortcut, on this device only.')}
            on={typeSearch} onChange={(next) => { setTypeToSearchOn(next); setTypeSearch(next); }} />
        )}
        {/* This device only (lib/contextMenus.ts, #100). On by default: the menus only take the right-click where the
            browser's offers nothing worth keeping, and Shift+right-click still gets it. */}
        <SwitchRow id="context-menus" device label={tr('Right-click menus')}
          help={tr('Right-click a series or a chapter, or press and hold one on a touchscreen, for its actions. Shift+right-click still opens the browser’s own menu. This device only.')}
          on={contextMenus} onChange={(next) => { setContextMenusOn(next); setContextMenus(next); }} />
      </RowGroup>

      {/* Written to the server so it follows you to another device, and mirrored to localStorage so the login
          screen -- which nobody is signed in to -- is already translated. The note about machine assistance
          is shown rather than buried in a commit message: someone reading their own language deserves to
          know how it got there, and it is what makes "this is wrong" an invitation instead of a complaint. */}
      <RowGroup>
        <RowBlock id="language">
          <SelectRow<Locale> label={tr('Language')} value={lang} disabled={locked}
            help={tr('Translations other than English are machine-assisted and have not been checked by a native speaker. If something reads wrong, the language files are one JSON each — corrections are welcome.')}
            options={LOCALES.map((l) => ({ value: l.code, label: l.name }))} onChange={(code) => setLang(code)} />
          {locked && (
            <p className="mt-2 max-w-prose text-xs text-amber-300">
              {tr('Copy what is on screen first. Changing language reloads this page, and the code is shown only once.')}
            </p>
          )}
        </RowBlock>
      </RowGroup>

      <MoreOptions id="general-more">
      <RowGroup title={tr('Browsing')}>
        {/* Fork: the big banners on Home and Discover (lib/bannerPref.ts), off by default. The account's since 2026-12-02, the
            same switch as Home → Customize's. */}
        <SwitchRow id="big-banners" label={tr('Big banners')}
          help={tr('Shows the large banner at the top of Home (the daily pick) and of Discover (trending now). Off by default.')}
          on={banners} onChange={setBanners} />
        {/* This device only (lib/adult.ts keepAdultOn): Show 18+ lasts a year here instead of ending with the browser session. */}
        <SwitchRow id="remember-adult" device label={tr('Remember Show 18+ on this device')}
          help={tr('Show 18+ normally switches itself off when the browser session ends. With this on, turning it on stays on for a year on this device. Off by default; this device only.')}
          on={keepAdult} onChange={(next) => { setKeepAdultOn(next); setKeepAdult(next); }} />
      </RowGroup>
      </MoreOptions>
      <IgnoredTitles />

      {/* v0.61.0: the account's, not this device's (lib/incognito.ts); the reader's sheet has the same switch. */}
      <RowGroup title={tr('Privacy')}>
        <SwitchRow id="incognito" label={tr(INCOGNITO_TEXT[0])} help={tr(INCOGNITO_TEXT[1])} on={incognito.on} onChange={incognito.set} />
        <PrivateLibraryDefaults />
      </RowGroup>
    </>
  );
}

/** Fork: titles ignored from Discover's menu, each with the way back. Drawn only once there is something to take back. */
function IgnoredTitles() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({
    queryKey: ['ignored-titles-list'], staleTime: 60_000,
    queryFn: () => api<{ content: Array<{ key: string; title: string }> }>('/api/ignored-titles').then((r) => r.content),
  });
  if (!data?.length) return null;
  const restore = async (title: string) => {
    try { await setTitleIgnored(qc, title, false); }
    catch { toast(tr('Could not do that'), 'error'); }
  };
  return (
    <RowGroup title={tr('Ignored titles')}>
      <p className="px-1 pb-2 text-xs text-fog-500">{tr('These never show on Discover. Show again puts one back.')}</p>
      {data.map((m) => (
        <Row key={m.key} label={m.title}>
          <button type="button" onClick={() => restore(m.title)} className="btn-key text-xs">{tr('Show again')}</button>
        </Row>
      ))}
    </RowGroup>
  );
}

/* ============================== Appearance ============================== */

// Rendered as `tr(name)`, so the names are declared rather than inline. See lib/i18n.ts. The first six are
// the accent palette; the avatar palette adds two more.
const ACCENT_NAMES = keys(
  'Sky', 'Azure', 'Cobalt', 'Indigo', 'Violet', 'Purple', 'Fuchsia', 'Pink', 'Rose', 'Red', 'Orange', 'Amber',
  'Lime', 'Emerald', 'Teal', 'Cyan', 'Slate', 'White',
);
// Bright by design: accent is used as text and as fills on near-black, and lib/theme.ts readableAccent lifts any
// pick that would fall under 5:1, so even the deep ones stay legible. The default (first) is a bright azure.
const ACCENTS = [
  '#4aa3ff', '#60a5fa', '#2f6bff', '#6366f1', '#7c5cff', '#a855f7', '#e879f9', '#ff5cb8', '#fb7185', '#ef4444',
  '#fb923c', '#f59e0b', '#a3e635', '#34d399', '#2dd4bf', '#22d3ee', '#94a3b8', '#f1f5f9',
].map((hex, i) => ({ name: ACCENT_NAMES[i], hex }));
const DEFAULT_ACCENT = ACCENTS[0].hex;
const EXTRA_COLOR_NAMES = keys('Purple', 'Red');
// Keyed by hex rather than by position: `AVATAR_COLORS` is Avatar.tsx's list, and an index into a parallel
// array here would silently mislabel every dot the day someone reorders it. An unknown hex reads as itself.
const COLOR_NAMES: Record<string, string> = {
  ...Object.fromEntries(ACCENTS.map((a): [string, string] => [a.hex, a.name])),
  '#a855f7': EXTRA_COLOR_NAMES[0],
  '#ef4444': EXTRA_COLOR_NAMES[1],
};
const colorName = (hex: string): string => { const n = COLOR_NAMES[hex.toLowerCase()]; return n ? tr(n) : hex; };

function AppearanceSection() {
  const { user, setAvatar, setSettings } = useAuth();
  const qc = useQueryClient();
  const avatarSave = useAutosave();
  const frameSave = useAutosave();
  const accentSave = useAutosave();
  const [blurAdult, setBlurAdult] = useBlurAdult();
  const avatarEditor = useEditor('avatar');

  const av: AvatarData = user?.avatar ?? {};
  const saveAvatar = async (next: Partial<AvatarData>, saver = avatarSave) => {
    const merged = { ...av, ...next };
    // Optimistic: the avatar in the corner changes as you tap, and goes back to what it was (`av` is the
    // pre-tap value) when the PUT is refused -- the row says "Could not save", and a face the server never
    // accepted must not stay pressed beside that sentence. The leaderboard is refetched either way so it
    // never shows a stale face. The whole avatar is sent: the frame worn rides along with a new emoji, and a
    // frame left out (None) is taken off.
    setAvatar(merged);
    const ok = await saver.run(() => api('/api/settings', { method: 'PUT', json: { avatar: merged } }));
    if (!ok) setAvatar(av);
    qc.invalidateQueries({ queryKey: ['leaderboard'] });
  };

  // v0.89.0 (#267 part 3, CheetahDoesStuff): the frames the badges unlock (lib/badges.ts), measured on the profile's own
  // numbers -- the You tab's request, shared. A frame not earned yet is shown greyed with what it takes; the server
  // refuses it too (bff lib/badges.ts), and keeps the one already worn.
  const { data: stats } = useQuery({ queryKey: ['stats'], queryFn: () => api<Stats>('/api/stats'), enabled: avatarEditor.open });
  const [aboutFrame, setAboutFrame] = useState<AvatarFrame | null>(null);
  const mayWear = (fr: AvatarFrame) => av.frame === fr || (!!stats && badgeEarned(badgeOfFrame(fr), stats));
  const frameCaption = (fr: AvatarFrame | null): string => {
    if (!fr) return tr('Each badge you earn unlocks a frame. Everyone in your household sees the one you wear.');
    const badge = badgeOfFrame(fr);
    return mayWear(fr)
      ? `${frameName(fr)} · ${tr('Unlocked with {badge}', { badge: tr(badge.label) })}`
      : `${frameName(fr)} · ${tr('Unlocks with {badge}', { badge: tr(badge.label) })}${stats ? ` · ${badgeCaption(badge, stats)}` : ''}`;
  };

  const [accent, setAccent] = useState<string>(user?.settings?.accent || DEFAULT_ACCENT);
  const pickAccent = (hex: string) => {
    // The same optimistic-then-revert as the switches: `--accent` is applied at once through the auth
    // context, so a refused colour would otherwise stay applied and pressed until a reload.
    const prev = accent;
    setAccent(hex);
    setSettings({ accent: hex });
    void accentSave.run(() => api('/api/settings', { method: 'PUT', json: { accent: hex } }))
      .then((ok) => { if (!ok) { setAccent(prev); setSettings({ accent: prev }); } });
  };

  // The background tone (lib/tone.ts): on the account like the accent, applied the moment it is picked -- `setSettings`
  // puts it on <html> and the browser bar -- and put back if the server refuses, so the checked card is always the tone
  // the account holds.
  const tone = toneOf(user?.settings?.tone);
  const pickTone = async (next: Tone) => {
    if (next === tone) return;
    const prev = user?.settings?.tone ?? null;
    setSettings({ tone: next });
    try { await api('/api/settings', { method: 'PUT', json: { tone: next } }); }
    catch (e) { setSettings({ tone: prev }); throw e; }
  };

  return (
    <>
      <RowGroup>
        {/* Three curated tones, each drawn in its own colours whatever tone is on: the page, a card on it, and the accent.
            OLED black is first and the default. */}
        <ChoiceRow<Tone> id="background" label={tr('Background')}
          help={tr('True black suits OLED screens. Graphite and Midnight are softer on other displays.')}
          value={tone} onChange={pickTone} optionProps={(v) => ({ 'data-tone-choice': v })}
          options={TONES.map((t) => ({ value: t.key, label: tr(t.label), art: <ToneArt tone={t.key} /> }))} />
        <Row id="accent" stacked label={tr('Accent')} status={accentSave.status}>
          <div className="flex flex-wrap gap-3">
            {ACCENTS.map((a) => (
              <button key={a.hex} type="button" onClick={() => pickAccent(a.hex)} className="relative h-11 w-11 rounded-full"
                style={{ background: a.hex }} aria-label={tr(a.name)} aria-pressed={accent.toLowerCase() === a.hex.toLowerCase()}>
                {accent.toLowerCase() === a.hex.toLowerCase() && (
                  <span className="absolute inset-0 grid place-items-center text-black"><IcCheck width={18} height={18} /></span>
                )}
              </button>
            ))}
            {/* Any colour: the swatches are a shortcut, not a limit. Pressed when the pick is not one of them. */}
            <label className="relative grid h-11 w-11 cursor-pointer place-items-center overflow-hidden rounded-full border border-white/20"
              style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }} title={tr('Custom colour')}>
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(accent) ? accent : DEFAULT_ACCENT} onChange={(e) => pickAccent(e.target.value)}
                aria-label={tr('Custom colour')} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
              {!ACCENTS.some((a) => a.hex.toLowerCase() === accent.toLowerCase()) && (
                <span className="grid h-6 w-6 place-items-center rounded-full text-black" style={{ background: accent }}><IcCheck width={14} height={14} /></span>
              )}
            </label>
          </div>
        </Row>
      </RowGroup>

      <RowGroup>
        <SummaryRow id="avatar" ref={avatarEditor.row} label={tr('Avatar')} onClick={avatarEditor.show}
          value={<span className="inline-block align-middle"><Avatar avatar={av} size={30} /></span>} />
        {/* This device only (lib/blurPref.ts): an 18+ cover is blurred on its card until the card is pointed at or focused. */}
        <SwitchRow id="blur-adult" device label={tr('Blur 18+ covers')}
          help={tr('Covers of 18+ series are blurred on cards until you point at one. This device only.')}
          on={blurAdult} onChange={setBlurAdult} />
      </RowGroup>

      <EditorSheet title={tr('Avatar')} open={avatarEditor.open} onClose={avatarEditor.close}>
        <Row stacked label={tr('Avatar')} status={avatarSave.status}>
          <div className="flex items-center gap-4">
            <Avatar avatar={av} size={56} />
            <div className="flex flex-wrap gap-1.5">
              {/* The chosen dot is marked with a ring (a box-shadow), never with `outline`: an inline
                  `outline: none` on the seven unchosen dots removed the browser's focus ring from the first
                  eight tab stops, so keyboard focus was invisible until the emoji grid. */}
              {AVATAR_COLORS.map((c) => (
                <button key={c} type="button" onClick={() => saveAvatar({ color: c })} aria-label={colorName(c)} aria-pressed={av.color === c}
                  className={`h-7 w-7 rounded-full ${av.color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-ink-850' : ''}`}
                  style={{ background: c }} />
              ))}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {AVATAR_EMOJIS.map((e) => (
              <button key={e} type="button" onClick={() => saveAvatar({ emoji: e })} aria-label={e} aria-pressed={av.emoji === e}
                className={`grid h-10 w-10 place-items-center rounded-xl border text-xl ${av.emoji === e ? 'border-accent bg-accent-soft' : 'border-ink-700'}`}>
                {e}
              </button>
            ))}
          </div>
        </Row>
        {/* The frames, each on this face: None, then the badges' order. A locked one is a key too -- tapping it says
            what it takes, as a badge on the You tab does -- but it saves nothing. */}
        <Row id="avatar-frame" stacked label={tr('Frame')} status={frameSave.status}>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-7"
            onMouseLeave={() => setAboutFrame(null)}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAboutFrame(null); }}>
            <button type="button" aria-pressed={!av.frame} data-frame-choice="none" onClick={() => saveAvatar({ frame: undefined }, frameSave)}
              className={`grid justify-items-center gap-1.5 rounded-2xl border px-1 pb-2 pt-3 text-xs ${!av.frame ? 'border-accent bg-accent-soft text-accent' : 'border-ink-700 text-fog-300 hover:border-ink-600'}`}>
              <Avatar avatar={{ ...av, frame: undefined }} size={40} />
              <span>{tr('None')}</span>
            </button>
            {FRAMES.map((fr) => {
              const ok = mayWear(fr);
              const on = av.frame === fr;
              return (
                <button key={fr} type="button" aria-pressed={on} aria-disabled={!ok || undefined} data-frame-choice={fr}
                  title={frameCaption(fr)}
                  onMouseEnter={() => setAboutFrame(fr)} onFocus={() => setAboutFrame(fr)}
                  onClick={() => { setAboutFrame(fr); if (ok && !on) void saveAvatar({ frame: fr }, frameSave); }}
                  className={`relative grid justify-items-center gap-1.5 rounded-2xl border px-1 pb-2 pt-3 text-xs ${on ? 'border-accent bg-accent-soft text-accent' : ok ? 'border-ink-700 text-fog-200 hover:border-ink-600' : 'border-ink-800 text-fog-500'}`}>
                  <Avatar avatar={{ ...av, frame: fr }} size={40} frameLocked={!ok} />
                  <span className="truncate">{frameName(fr)}</span>
                  {!ok && <IcLock width={12} height={12} aria-hidden className="absolute end-1.5 top-1.5 text-fog-500" />}
                </button>
              );
            })}
          </div>
          <p data-frame-caption className="mt-2.5 text-xs text-fog-400">{frameCaption(aboutFrame)}</p>
        </Row>
      </EditorSheet>
    </>
  );
}

/* ================================ Reading ================================ */

/**
 * The reader's defaults, the same store the reader's own sheet edits (`lib/readerPrefs.ts`) -- before v0.39.0 they were
 * reachable only from inside a chapter, so "make every new series open paged" meant opening one first. ⚠️ Never write
 * `yomi_reader_prefs` or PUT `{reader}` from here: `savePrefs` (through `set`) is the one writer, local-first with the
 * server PUT debounced 1.5 s, and a second writer is how two devices start overwriting each other's row. The Saved ✓ is
 * honest because the local write IS the save the reader reads.
 *
 * Paged mode's rows are always drawn, in More options under their mode's name: until v0.86.0 they hid while the default
 * mode was Webtoon, though "Pick the mode for each series" opens manga paged whatever it is. Brightness, the page gap,
 * auto-scroll and the cover's colour at the edges are the reader's own sheet's: they are adjusted while looking at a
 * page, and the group says so.
 */
function ReadingSection({ prefs, set }: { prefs: ReaderPrefs; set: (p: Partial<ReaderPrefs>) => void }) {
  // v0.90.0: Comments and reactions (lib/comments.ts COMMENTS_TEXT), the account's like Show all chapters at once --
  // optimistic, put back when the server refuses -- and only where the household has talk (`talk` on /auth/me). The
  // talk already asked for is asked again, so a reader or a series page in another tab follows.
  const { user, setSettings } = useAuth();
  const qc = useQueryClient();
  const talkWanted = talkWantedOf(user?.settings);
  const saveTalk = async (next: boolean) => {
    setSettings({ comments: next });
    try { await api('/api/settings', { method: 'PUT', json: { comments: next } }); }
    catch (e) { setSettings({ comments: !next }); throw e; }
    // Every chapter's talk and every series' counts (lib/comments.ts talkKey, seriesTalkKey).
    void qc.invalidateQueries({ queryKey: ['comments'] });
    void qc.invalidateQueries({ queryKey: ['series-comments'] });
  };
  // This device's reader settings (lib/readerDevice.ts): the same store the reader's sheet writes, in this browser only.
  const [device, setDeviceState] = useState<DevicePrefs>(loadDevicePrefs);
  const setDevice = (p: Partial<DevicePrefs>) => setDeviceState((cur) => { const n = { ...cur, ...p }; saveDevicePrefs(n); return n; });
  return (
    <>
      <RowGroup title={tr('Reader')}>
        <ChoiceRow id="reader-mode" label={tr('Mode')} value={prefs.mode} onChange={(mode) => set({ mode })}
          options={[
            { value: 'vertical', label: tr('Webtoon (scroll)'), art: <ModeArt mode="vertical" /> },
            { value: 'paged', label: tr('Paged (swipe)'), art: <ModeArt mode="paged" /> },
          ]} />
        {/* v0.61.0: the mode above is then the default only for a title the pick cannot place. */}
        <SwitchRow id="auto-mode" label={tr('Pick the mode for each series')}
          help={tr('Long strips and webtoons open in Webtoon mode, manga and right-to-left series in Paged. A series or a source you have set yourself keeps its own.')}
          on={prefs.autoMode} onChange={(autoMode) => set({ autoMode })} />
        {/* Page tone: Original, Paper, Sepia, Gray -- the account's. Invert and E-ink are a device's (This device, below). */}
        <ChoiceRow id="reader-theme" label={tr('Page tone')} value={prefs.theme} onChange={(theme) => set({ theme })}
          options={(['amoled', 'paper', 'sepia', 'gray'] as const).map((t) => ({ value: t, label: tr(THEME_LABEL[t]), art: <ThemeArt theme={t} /> }))} />
        {!isDesktop() && user?.talk && (
          <SwitchRow id="comments" label={tr(COMMENTS_TEXT[0])} help={tr(COMMENTS_TEXT[1])} on={talkWanted} onChange={saveTalk} />
        )}
      </RowGroup>

      <RowGroup title={tr('Pages')}
        description={tr('Brightness, the gap between pages, auto-scroll and the cover’s colour at the edges are set in the reader, while you look at a page.')}>
        {/* The webtoon column's Fit (Fit width / Original) is gone (2026-12-02): it did nothing below 860 px, and Column width
            (This device, below) does what it did above. A stored choice is still read, harmlessly. */}
        <SegmentedRow id="paged-fit" label={tr('Page fit')} value={prefs.pagedFitWidth ? 'width' : 'whole'}
          options={[{ value: 'whole', label: tr('Whole page') }, { value: 'width', label: tr('Fit width') }]}
          onChange={(v) => set({ pagedFitWidth: v === 'width' })} />
        {/* v0.61.0: what a double-page spread becomes on a screen held upright. */}
        <ChoiceRow id="wide-pages" label={tr('Wide pages')} value={prefs.widePages} onChange={(widePages) => set({ widePages })}
          help={tr('On a screen held upright, a double-page spread can be split into its two pages, or turned on its side to fill the screen.')}
          options={[
            { value: 'whole', label: tr('Whole'), art: <WideArt how="whole" /> },
            { value: 'split', label: tr('Split'), art: <WideArt how="split" /> },
            { value: 'rotate', label: tr('Rotate'), art: <WideArt how="rotate" /> },
          ]} />
        {/* Set in both modes, but Collapse only does something in the webtoon column: a paged slide is a whole screen, so there a
            collapsed page is simply shown (the reader's sheet offers Paged only Show all and Hide). */}
        <ChoiceRow id="repeated-pages" label={tr('Repeated pages')} value={prefs.junkPages} onChange={(junkPages) => set({ junkPages })}
          help={tr('Credit pages and adverts repeat in every chapter. Collapse folds them down to a line you can scroll past or tap to open, in Webtoon mode (in Paged mode they are shown); hide takes them out of the chapter altogether.')}
          options={[
            { value: 'show', label: tr('Show all'), art: <RepeatedArt how="show" /> },
            { value: 'collapse', label: tr('Collapse'), art: <RepeatedArt how="collapse" /> },
            { value: 'hide', label: tr('Hide'), art: <RepeatedArt how="hide" /> },
          ]} />
        <MoreOptions id="reading-more">
          <RowSubgroup title={tr('Paged mode')}>
            <SegmentedRow id="reading-direction" label={tr('Reading direction')} value={prefs.pagedDirection}
              options={[{ value: 'series', label: tr('Series default') }, { value: 'ltr', label: tr('Left to right') }, { value: 'rtl', label: tr('Right to left') }]}
              onChange={(v) => set({ pagedDirection: v })} />
            <SegmentedRow id="pages-per-view" label={tr('Pages per view')} value={prefs.spread ? 'double' : 'single'}
              options={[{ value: 'single', label: tr('Single') }, { value: 'double', label: tr('Double spread') }]}
              onChange={(v) => set({ spread: v === 'double' })} />
            {/* #229: off until chosen; in Paged mode, whatever the default mode here, since a series can open paged anyway. */}
            <SwitchRow id="join-split" label={tr('Join split double pages')}
              help={tr('Shows two pages that a source cut from one double-page spread as that spread, in Paged mode. The server looks for them when a chapter is first opened, so they join a moment later. On a screen held upright, Wide pages applies to them.')}
              on={prefs.joinSplit} onChange={(joinSplit) => set({ joinSplit })} />
          </RowSubgroup>
          <SwitchRow id="crop-borders" label={tr('Crop page borders')}
            help={tr('Trims the blank margins around scanned pages. In Webtoon mode only the sides are trimmed, by the same amount for a whole chapter.')}
            on={prefs.cropBorders} onChange={(cropBorders) => set({ cropBorders })} />
        </MoreOptions>
      </RowGroup>

      {/* 2026-12-02: the reader's settings that belong to this device, reachable here too -- before, only from inside a
          chapter. The same store as the reader's sheet (lib/readerDevice.ts), never synced. */}
      <RowGroup title={tr('This device')}
        description={tr('Kept in this browser only: another phone or computer keeps its own. The reader’s sheet changes them too.')}>
        <MoreOptions id="reader-device-more">
        <SegmentedRow<ColorFilter> id="reader-device-tone" device label={tr('Page tone on this device')}
          help={tr('Invert or E-ink over the pages, on this device only, in place of the page tone above. E-ink also turns pages without sliding.')}
          value={device.colorFilter}
          options={[
            { value: 'none', label: tr('As above') },
            ...(device.colorFilter === 'grayscale' ? [{ value: 'grayscale' as const, label: tr('Gray') }] : []),
            { value: 'invert', label: tr('Invert') },
            { value: 'eink', label: tr('E-ink') },
          ]}
          onChange={(colorFilter) => setDevice({ colorFilter })} />
        <SegmentedRow<TapLayout> id="reader-tap-zones" device label={tr('Tap zones')}
          help={tr('Where a tap turns the page. Automatic turns pages in Paged mode only; Panel view follows it too.')}
          value={device.tapLayout}
          options={[
            { value: 'auto', label: tr('Automatic') }, { value: 'edges', label: tr('Edges') }, { value: 'lshape', label: tr('L shape') },
            { value: 'kindle', label: tr('Kindle-style') }, { value: 'off', label: tr('Off') },
          ]}
          onChange={(tapLayout) => setDevice({ tapLayout })} />
        <SwitchRow id="reader-panel-view" device label={tr('Panel view')}
          help={tr('In Paged mode, reads a comic or manga page one panel at a time, each filling the screen.')}
          on={device.panelView} onChange={(panelView) => setDevice({ panelView })} />
        <Row id="reader-column-width" device label={`${tr('Column width')} · ${device.columnWidth}%`}
          help={tr('How wide the webtoon column of pages is: narrower for a wide screen.')}>
          <input type="range" min={COLUMN_WIDTH.min} max={COLUMN_WIDTH.max} step={COLUMN_WIDTH.step} value={device.columnWidth}
            aria-label={tr('Column width')} aria-valuetext={`${device.columnWidth}%`}
            onChange={(e) => setDevice({ columnWidth: Number(e.target.value) })}
            className="w-40 accent-[rgb(var(--accent))]" />
        </Row>
        <SwitchRow id="reader-load-screen-size" device label={tr('Load pages at screen size')}
          help={tr('Each page is downloaded at the size this screen shows it instead of as scanned: less data and memory on a phone or a slow connection.')}
          on={device.fitPages} onChange={(fitPages) => setDevice({ fitPages })} />
        <RowSubgroup title={tr('Keys and controller')}>
          <RowBlock id="reader-keys">
            <ReaderKeys mode={prefs.mode} keys={device.keys} pad={device.pad} padConnected={false}
              onKeys={(keys) => setDevice({ keys })} onPad={(pad) => setDevice({ pad })} />
          </RowBlock>
        </RowSubgroup>
        </MoreOptions>
      </RowGroup>
    </>
  );
}

/* ============================== This device ============================== */

const PER_SERIES = ['3', '5', '10'] as const;
type PerSeries = (typeof PER_SERIES)[number];

function DevicePane({ usage, nativeControls }: { usage: { usage: number; quota: number }; nativeControls: boolean }) {
  return (
    <>
      <NativeServerSettings available={nativeControls} />
      <DownloadsSection usage={usage} />
      <DeviceSection only="install" />
    </>
  );
}

/** Native server controls use the same Profile rows and theme as the rest of the app. */
function NativeServerSettings({ available }: { available: boolean }) {
  if (!available) return null;
  return (
    <RowGroup id="server-connections" title={tr('Server connections')}>
      <LinkRow label={tr('Manage servers')} help={tr('Choose a server saved on this device.')}
        onClick={() => { requestNativeAppAction('servers'); }} />
      <LinkRow label={tr('Reload interface')} help={tr('Check for an updated interface from this server.')}
        onClick={() => { requestNativeAppAction('reload'); }} />
    </RowGroup>
  );
}

/**
 * Everything about this device's copies of chapters, in one place: whether favourites are kept offline, and the space
 * they take, which the browser is asked to protect. The persist request used to be an unlabelled full-width button
 * that silently called `navigator.storage.persist()` and reported nothing back; it is a key with a sentence beside it,
 * and the sentence changes once the browser has said yes. "Offline downloads": this device's copies -- since v0.49.0 a
 * bare "Downloads" names the server's view.
 */
function DownloadsSection({ usage }: { usage: { usage: number; quota: number } }) {
  const { user, setSettings } = useAuth();
  const toast = useToast();
  const [persisted, setPersisted] = useState(false);
  const [retention, setRetention] = useState<Retention>('off');
  useEffect(() => { setRetention(user ? removalPolicy(user.id).retention : 'off'); }, [user?.id]);
  useEffect(() => { navigator.storage?.persisted?.().then(setPersisted).catch(() => {}); }, []);

  const so = (user?.settings?.smartOffline ?? {}) as { enabled?: boolean; perSeries?: number };
  const set = async (partial: { enabled?: boolean; perSeries?: number }) => {
    const next = { enabled: !!so.enabled, perSeries: so.perSeries || 3, ...partial };
    // Optimistic, and put back on failure: SwitchRow reverts its own knob when the save throws, and the
    // auth context has to agree or the knob would spring forward again on the next render.
    setSettings({ smartOffline: next });
    try { await api('/api/settings', { method: 'PUT', json: { smartOffline: next } }); }
    catch (e) { setSettings({ smartOffline: so }); throw e; }
  };
  const ask = async () => {
    const ok = await requestPersist();
    setPersisted(ok);
    toast(ok ? tr('Protected from eviction') : tr('The browser did not grant it.'), ok ? 'success' : 'error');
  };

  return (
    <RowGroup id="downloads" title={tr('Offline downloads')}>
      <SwitchRow id="keep-offline" label={tr('Keep favorites offline')} help={tr('Auto-download the latest unread chapters of your favorites.')}
        on={!!so.enabled} onChange={(enabled) => set({ enabled })} />
      {so.enabled && (
        <SegmentedRow<PerSeries> label={tr('Per series')} value={String(so.perSeries || 3) as PerSeries}
          options={PER_SERIES.map((n) => ({ value: n, label: n }))} onChange={(n) => set({ perSeries: Number(n) })} />
      )}
      {user && <SelectRow<Retention> id="remove-finished" label={tr('Remove finished chapters')} device
        help={tr('Applies to chapters you finish from now on. Copies are removed after you leave the reader and progress syncs, if the server still has them.')}
        value={retention} options={[
          { value: 'off', label: tr('Never') }, { value: 'leave', label: tr('After reading') },
          { value: 'day', label: tr('After 24 hours') }, { value: 'week', label: tr('After 7 days') },
        ]} onChange={value => { setRemovalPolicy(user.id, value); setRetention(value); }} />}
      <RowBlock id="storage">
        <Row label={tr('Storage used')}
          help={persisted ? tr('Protected from eviction') : tr('Tap to ask the browser to protect your downloads from eviction.')}>
          <span className="font-display text-base font-bold tabular-nums text-fog-50">{bytes(usage.usage)}</span>
        </Row>
        <div className="mt-2"><ProgressBar value={usage.quota ? Math.min(1, usage.usage / usage.quota) : 0} /></div>
        <div className="mt-3 flex flex-wrap gap-2">
          {!persisted && <button type="button" onClick={ask} className="btn-key">{tr('Protect downloads')}</button>}
          <Link href="/downloads/" className="btn-key gap-1">
            {tr('Offline downloads')}<IcChevronRight width={14} height={14} aria-hidden className="rtl:-scale-x-100" />
          </Link>
        </div>
      </RowBlock>
    </RowGroup>
  );
}

function urlB64ToUint8(s: string): Uint8Array {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const b64 = (s + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/**
 * What only this browser can answer: push alerts and installing.
 *
 * Both used to be cards that returned null on their own, which reflowed the board differently per install. The group
 * as a whole steps aside only when it has nothing to say -- push unconfigured on the server AND the app already
 * installed.
 */
function DeviceSection({ only }: { only?: 'push' | 'install' } = {}) {
  // Uchiyomi Desktop's window onto a server (its server mode -- standalone hides this whole category) has no push
  // service: Electron ships none, so the switch could only ever fail with "The browser did not grant it." There
  // the row says where new-chapter alerts come from instead (V2 review, v0.45.0).
  const [inApp] = useState(() => inDesktopWindow());
  const [native] = useState(usesNativeCache);
  const [supported] = useState(() => !inApp && !usesNativeCache() && typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);
  const [enabledSrv, setEnabledSrv] = useState(false);
  const [key, setKey] = useState('');
  const [on, setOn] = useState(false);
  // Flips run one after another, never at once, and the switch is NOT disabled meanwhile: Chrome blurs a
  // focused control the moment it becomes disabled, so a `busy` flag on `disabled` dropped keyboard focus
  // to <body> on every toggle. A second flip while the browser still holds the first waits its turn and
  // then acts on the real subscription, which is why `flip` asks the push manager rather than `on`.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    (async () => {
      try {
        const k = await api<{ enabled: boolean; key: string }>('/api/push/key');
        setEnabledSrv(k.enabled); setKey(k.key);
        if (k.enabled && supported && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          setOn(!!(await reg.pushManager.getSubscription()));
        }
      } catch { /* no VAPID key configured; the row stays unmounted */ }
    })();
  }, []);

  /** Bring the subscription to `next`, and resolve to the state actually reached. */
  const flip = async (next: boolean): Promise<boolean> => {
    const reg = await navigator.serviceWorker.ready;
    try {
      const sub = await reg.pushManager.getSubscription();
      if (!next) {
        if (sub) { await api('/api/push/unsubscribe', { json: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
        setOn(false);
        return false;
      }
      if (!sub) {
        if ((await Notification.requestPermission()) !== 'granted') { setOn(false); return false; }
        const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(key) as unknown as BufferSource });
        const j = fresh.toJSON() as { endpoint?: string; keys?: { p256dh: string; auth: string } };
        if (!j.endpoint || !j.keys) { setOn(false); return false; }
        await api('/api/push/subscribe', { json: { endpoint: j.endpoint, keys: j.keys, deviceId: deviceId() } });
      }
      setOn(true);
      return true;
    } catch {
      // The subscribe or the server call failed part-way: the browser knows what is left, so ask it rather
      // than guess, and the switch shows exactly that.
      const left = !!(await reg.pushManager.getSubscription().catch(() => null));
      setOn(left);
      return left;
    }
  };

  const toggle = (next: boolean) => {
    if (!supported) return;
    const job = queue.current.then(() => flip(next)).then((reached) => {
      // A denied permission is the person's own choice, not a fault -- but the row must not read Saved ✓
      // for a state that was never reached. Throwing is what SwitchRow reads as "put the knob back". ⚠️ In
      // the shape `msgOf` parses (a body with a `message`), as ProfileAccount's `explain` does: a plain
      // `new Error(sentence)` has no `body`, and the row said "Could not save" instead of the sentence.
      if (reached !== next) throw new ApiError(0, JSON.stringify({ message: tr('The browser did not grant it.') }));
    });
    queue.current = job.catch(() => {});
    return job;
  };

  const [canInstall, setCanInstall] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [standalone, setStandalone] = useState(false);

  useEffect(() => {
    setCanInstall(!!(window as any).__yomiInstall);
    setIsIOS(/iphone|ipad|ipod/i.test(navigator.userAgent));
    // Uchiyomi Desktop's window (either mode) is an installed app already: nothing to install from it.
    setStandalone(window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true || inDesktopWindow() || usesNativeCache());
  }, []);

  const install = async () => {
    const e = (window as any).__yomiInstall;
    if (!e) return;
    e.prompt();
    await e.userChoice;
    (window as any).__yomiInstall = null;
    setCanInstall(false);
  };

  // Nothing to decide here: push is not configured on the server and the app is already installed. Since 2026-11-18 the push switch is
  // drawn on the Notifications page (only 'push') and the install row on This device (only 'install').
  const showPush = only !== 'install';
  const showInstall = only !== 'push';
  if (native || ((!enabledSrv || !showPush) && (standalone || !showInstall))) return null;

  return (
    <RowGroup id={only === 'push' ? 'push-alerts' : 'device'} title={only === 'push' ? tr('On this device') : only === 'install' ? tr('App') : tr('Alerts and app')}>
      {showPush && enabledSrv && (inApp ? (
        <Row id="chapter-alerts" stacked label={tr('New-chapter alerts')}>
          <p className="max-w-prose text-sm text-fog-400">{tr('The desktop app cannot receive push notifications. Your server can still send new chapters to your phone, Home Assistant or Discord through a notification target, which an admin sets up under Admin → Settings → Notifications.')}</p>
        </Row>
      ) : (
        <SwitchRow id="chapter-alerts" device label={tr('New-chapter alerts')}
          help={supported ? tr('Push notifications on this device: new chapters of the series you subscribe to, replies to chapters you commented on, and (for admins) the health alerts below.') : tr('Not supported on this browser.')}
          on={on} disabled={!supported} onChange={toggle} />
      ))}
      {/* Already installed: the row is about installing, so it unmounts rather than congratulating you. */}
      {showInstall && !standalone && (
        <Row id="install" stacked label={tr('Install Uchiyomi')}>
          {canInstall ? (
            <button type="button" onClick={install} className="btn-accent px-4 py-2 text-sm">
              <IcDownload width={18} height={18} />{tr('Add to home screen')}
            </button>
          ) : isIOS ? (
            <div className="max-w-prose text-sm text-fog-300">
              <p className="mb-1 font-medium text-fog-100">{tr('Add to your iPhone')}</p>
              <p>{tr('Tap Share in Safari, then Add to Home Screen.')}</p>
              <p className="mt-2 text-xs text-fog-500">{tr('On iOS, offline downloads may be cleared by the system under storage pressure.')}</p>
            </div>
          ) : (
            <p className="max-w-prose text-sm text-fog-400">{tr('Open in Chrome/Edge and use “Install app” from the menu.')}</p>
          )}
        </Row>
      )}
    </RowGroup>
  );
}
