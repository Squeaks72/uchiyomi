'use client';
// Admin → Settings → Notifications (v0.43.0, #70): where new chapters and server problems are announced
// besides this browser's own notifications -- a webhook, Home Assistant, ntfy or Discord.
//
// ⚠️ AN ADDRESS OR A TOKEN GOES IN AND NEVER COMES BACK. The server answers a masked display form alone
// (`target`: scheme and host) and `hasToken`; there is no endpoint that reveals either, and this panel never
// pre-fills a credential field from anything the server sent. Editing a target leaves those fields blank,
// and blank means "keep what is stored" -- typing one replaces it. A screenshot of this panel pasted into a
// GitHub issue must not leak a Discord webhook, which is a credential in URL form.
//
// ⚠️ TEST SENDS THE TARGET'S ID, NEVER AN ADDRESS. The server tests only what is saved (an address in the
// body would make it a port scanner behind an admin login), so a new target is saved first and tested from
// its row. Five Tests a minute per admin; the answer is a reason from a closed list, never the target's body.
//
// Kind names (Home Assistant, ntfy, Discord, and "Webhook", the name of the thing on every service that
// offers one) are proper nouns and are not translated.
import { useState } from 'react';
import { useAuth } from '@/lib/auth';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { t as tr } from '@/lib/i18n';
import { DEFAULT_TEMPLATE, renderDigest } from '@/lib/notifyDigest';
import { useToast } from '@/components/Toast';
import { ConfirmDialog, Modal, msgOf } from '@/components/ConfirmDialog';
import { Switch } from '@/components/Switch';
import { IcPlus } from '@/components/icons';
import { TargetsQuietHours } from '@/components/TargetsQuietHours';
import { LinkRow, RowGroup, SaveState, Segmented, useAutosave, useRowPad } from '@/components/settings';

type Kind = 'webhook' | 'home_assistant' | 'ntfy' | 'discord' | 'email';
type NotifyEvent = 'new_chapters' | 'health' | 'volume_complete' | 'comics';

/** What GET /api/admin/notify-targets answers per target. Nothing in it can be used to post to the target. */
interface NotifyTarget {
  id: string;
  kind: Kind;
  name: string;
  target: string;
  service: string | null;
  hasToken: boolean;
  userId: string | null;
  userName: string | null;
  events: NotifyEvent[];
  template: string | null;
  enabled: boolean;
  includeAdult: boolean;
  consecutiveFailures: number;
  lastOkAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  lastResult: 'ok' | 'error' | null;
}

const KIND_LABEL: Record<Kind, string> = { webhook: 'Webhook', home_assistant: 'Home Assistant', ntfy: 'ntfy', discord: 'Discord', email: 'Email' };
const KINDS: Kind[] = ['webhook', 'home_assistant', 'ntfy', 'discord', 'email'];
/** The server switches a target off after this many failed deliveries in a row (lib/notify AUTO_DISABLE_AFTER). */
const AUTO_OFF = 10;
const HA_SERVICE = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const NTFY_TOPIC = /^[A-Za-z0-9_-]{1,64}$/;
/** What the live preview renders: three series, so {series} reads "3 series" and {list} shows its shape. */
const SAMPLE = [
  { title: 'Solo Leveling', added: 3 },
  { title: 'Omniscient Reader', added: 1 },
  { title: 'Tower of God', added: 2 },
];

/**
 * The server's reason code as a sentence in the reader's language. The codes are a closed set
 * (lib/notify/send.ts REASONS); an unknown one falls back to the generic sentence rather than showing a code.
 */
function reasonText(code: string | null | undefined): string {
  switch (code) {
    case 'ok': return tr('Delivered');
    case 'timeout': return tr('No answer within 10 seconds');
    case 'refused': return tr('The connection was refused — is the service running on that port?');
    case 'dns': return tr('That host name could not be resolved');
    case 'tls': return tr('The HTTPS certificate was not accepted');
    case 'unauthorized': return tr('The target refused the token (401/403)');
    case 'not_found': return tr('Nothing answers at that address (404)');
    case 'rate_limited': return tr('The target asked us to slow down (429)');
    case 'server_error': return tr('The target failed with a server error (5xx)');
    case 'bad_response': return tr('The target refused the request');
    case 'redirect': return tr('The target answered with a redirect, which is never followed');
    case 'blocked': return tr('That address is refused (cloud metadata, or this server itself)');
    case 'secret_unreadable': return tr('The stored address and token could not be read — enter them again');
    default: return tr('The address could not be reached');
  }
}

/**
 * The notification targets (2026-11-18): `mine` is Profile -> Notifications -- the person's own targets (`/api/me/notify-targets`), never
 * an email account. Without it, Admin -> Settings: the email provider and the server-wide targets only; a person's own targets live in
 * their profile.
 */
export function NotificationsSection({ mine = false }: { mine?: boolean } = {}) {
  const qc = useQueryClient();
  const base = mine ? '/api/me/notify-targets' : '/api/admin/notify-targets';
  const key = mine ? 'my-notify-targets' : 'admin-notify-targets';
  const { data } = useQuery({
    queryKey: [key],
    queryFn: () => api<{ targets: NotifyTarget[] }>(base),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: [key] });
  // `null` closed, `'new'` the add dialog, a target the edit dialog for it.
  const [editing, setEditing] = useState<NotifyTarget | 'new' | null>(null);
  const [deleting, setDeleting] = useState<NotifyTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const targets = (data?.targets ?? []).filter((t) => mine || !t.userId);

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`${base}/${deleting.id}`, { method: 'DELETE' });
      toast(tr('Deleted {name}', { name: deleting.name }), 'success');
      setDeleting(null);
      void refresh();
    } catch (e) { toast(msgOf(e, tr('Could not delete it')), 'error'); }
    setBusy(false);
  };

  return (
    <>
      {/* The admin's own alerts -- health problems on their phone, new chapters -- are switched in Profile → Notifications,
          per account; this page holds the server's. A link each way (2026-12-02), so neither half is hunted for. */}
      {!mine && (
        <RowGroup id="my-alerts-link" title={tr('Your own alerts')}>
          <LinkRow href="/profile/?tab=notifications&section=health-alerts" label={tr('Health alerts on your devices')}
            help={tr('Which server problems reach your phone, and your own new-chapter alerts, are set per account in Profile → Notifications.')} />
        </RowGroup>
      )}
      {!mine && <ReaderEmailRow />}
      {!mine && <TargetsQuietHours />}
      {/* One group of targets (v0.86.0) under the category's own title, Add above its end, and the note about them under it. */}
      <RowGroup id={mine ? 'my-notify-targets' : 'notify-targets'} title={mine ? tr('Other places to tell you') : tr('Server-wide targets')}
        description={mine
          ? tr('Send your new chapters and whole volumes somewhere else too: a webhook, Home Assistant, ntfy or Discord. One message per library update.')
          : tr('Targets for the whole server, such as a channel for server problems. Each person sets up their own targets in Profile → Notifications.')}
        action={(
          <button type="button" onClick={() => setEditing('new')} className="btn-key">
            <IcPlus width={14} height={14} />{tr('Add')}
          </button>
        )}>
        {!data ? (
          <p className="px-4 py-3 text-sm text-fog-500">{tr('Loading…')}</p>
        ) : targets.length ? (
          targets.map((t) => <TargetRow key={t.id} t={t} base={base} onEdit={() => setEditing(t)} onDelete={() => setDeleting(t)} refresh={refresh} />)
        ) : (
          <p className="max-w-prose px-4 py-3 text-xs leading-relaxed text-fog-500">
            {mine ? tr('Nothing here yet. Add one to hear about your new chapters in Home Assistant, ntfy or a Discord channel.') : tr('No server-wide targets.')}
          </p>
        )}
      </RowGroup>
      {editing && (
        <TargetDialog target={editing === 'new' ? null : editing} base={base} mine={mine}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void refresh(); }} />
      )}
      {deleting && (
        <ConfirmDialog
          title={tr('Delete {name}?', { name: deleting.name })}
          body={<p>{tr('Notifications stop going there, and its stored address and token are deleted with it.')}</p>}
          confirmLabel={tr('Delete')}
          danger
          busy={busy}
          onConfirm={remove}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}

/**
 * One target: what it is and where it points (masked), the switch, the last result, and Test / Edit / Delete.
 *
 * The switch is optimistic the way `SwitchRow` is and reports through the row's own Saved tick. It is not a
 * `Row`: the actions sit on a line of their own under the text, so at 390 px three buttons and a switch do
 * not squeeze the name to one word per line.
 */
function TargetRow({ t, base, onEdit, onDelete, refresh }: {
  t: NotifyTarget; base: string; onEdit: () => void; onDelete: () => void; refresh: () => Promise<unknown>;
}) {
  const toast = useToast();
  const pad = useRowPad();
  const { status, run } = useAutosave();
  const [local, setLocal] = useState(t.enabled);
  const [seen, setSeen] = useState(t.enabled);
  if (t.enabled !== seen) { setSeen(t.enabled); setLocal(t.enabled); }
  const [testing, setTesting] = useState(false);

  const flip = async (next: boolean) => {
    setLocal(next);
    const ok = await run(async () => {
      await api(`${base}/${t.id}`, { method: 'PATCH', json: { enabled: next } });
      await refresh();
    });
    if (!ok) setLocal(t.enabled);
  };

  const test = async () => {
    setTesting(true);
    try {
      const r = await api<{ ok: boolean; status: number | null; reason: string }>(`${base}/${t.id}/test`, { method: 'POST' });
      toast(r.ok ? tr('Test sent to {name}', { name: t.name }) : reasonText(r.reason), r.ok ? 'success' : 'error');
    } catch (e) {
      toast(e instanceof ApiError && e.status === 429 ? tr('Five tests a minute at most — try again shortly') : msgOf(e, tr('Could not send the test')), 'error');
    }
    setTesting(false);
    void refresh();
  };

  const autoOff = !t.enabled && t.consecutiveFailures >= AUTO_OFF;
  const last = autoOff
    ? <span className="text-amber-300">{tr('Switched off after {n} failed deliveries in a row. Fix it, then switch it back on.', { n: t.consecutiveFailures })}</span>
    : t.lastResult === 'ok'
      ? <span className="text-emerald-400">{tr('Delivered {when}', { when: relativeTime(t.lastOkAt) })}</span>
      : t.lastResult === 'error'
        ? <span className="text-rose-300">{reasonText(t.lastError)} · {relativeTime(t.lastErrorAt)}</span>
        : <span>{tr('Not used yet')}</span>;
  const what = [
    t.events.includes('new_chapters') ? tr('New chapters') : null,
    t.events.includes('health') ? tr('Server problems') : null,
    t.events.includes('volume_complete') ? tr('Whole volumes') : null,
    t.events.includes('comics') ? tr('Comics') : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className={pad}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-40">
          <p className="truncate text-sm text-fog-100">{t.name}</p>
          <p className="truncate text-xs text-fog-500">
            <span className="text-fog-300">{KIND_LABEL[t.kind]}</span> · <bdi dir="ltr">{t.target}</bdi>
          </p>
          <p className="text-xs leading-relaxed text-fog-500">
            {what}{t.userName ? <> · {tr('Only {name}’s favourites', { name: t.userName })}</> : null}
          </p>
          <p className="text-xs leading-relaxed text-fog-500">{last}</p>
        </div>
        <div className="ms-auto flex items-center gap-2">
          <Switch on={local} onChange={(next) => { void flip(next); }} label={tr('Send to {name}', { name: t.name })} />
          <SaveState status={status} />
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" onClick={test} disabled={testing} className="btn-key">
          {testing ? tr('Sending…') : tr('Send a test')}
        </button>
        <button type="button" onClick={onEdit} className="btn-key">{tr('Edit')}</button>
        <button type="button" onClick={onDelete} className="btn-key btn-key-danger">{tr('Delete')}</button>
      </div>
    </div>
  );
}

/**
 * Add (target null) or edit one target.
 *
 * Exactly the fields the kind needs. Credentials start EMPTY on edit -- never from the server's answer,
 * which does not carry them anyway -- and an empty one is not sent, which the server reads as "keep". The
 * one exception is the Home Assistant service name: it is not a secret, the server returns it, and it is
 * shown so it can be corrected.
 */
function TargetDialog({ target, base, mine, onClose, onSaved }: { target: NotifyTarget | null; base: string; mine: boolean; onClose: () => void; onSaved: () => void }) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const editing = !!target;
  const [kind, setKind] = useState<Kind>(target?.kind ?? 'webhook');
  const [name, setName] = useState(target?.name ?? '');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [removeToken, setRemoveToken] = useState(false);
  const [topic, setTopic] = useState('');
  const [service, setService] = useState(target?.service ?? '');
  // Fork: an email target's account, sender and recipients. Write-only like every credential: blank on edit = keep.
  const [username, setUsername] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [events, setEvents] = useState<NotifyEvent[]>(target?.events ?? (mine ? ['new_chapters'] : ['health']));
  const [template, setTemplate] = useState(target?.template ?? '');
  const [userId, setUserId] = useState(target?.userId ?? '');
  const [includeAdult, setIncludeAdult] = useState(target?.includeAdult ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Only for the "who is it for" list; an admin can see every account anyway.
  const { data: users } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => api<{ content: Array<{ id: string; username: string; display_name?: string | null }> }>('/api/admin/users'),
    enabled: !mine,
  });

  const toggle = (e: NotifyEvent, on: boolean) => setEvents((cur) => (on ? [...new Set([...cur, e])] : cur.filter((x) => x !== e)));
  const serviceBad = kind === 'home_assistant' && !!service.trim() && !HA_SERVICE.test(service.trim());
  const topicBad = kind === 'ntfy' && !!topic.trim() && !NTFY_TOPIC.test(topic.trim());
  // ⚠️ A STORED TOKEN NEVER FOLLOWS THE ADDRESS TO ANOTHER HOST. The server refuses that PATCH outright
  // (reenter_token / reenter_topic in routes/notify.ts) rather than hand a new host the Home Assistant
  // long-lived token, the webhook bearer or the ntfy topic at the next test or digest; this asks for it
  // before the round trip instead of after the refusal. Only ANOTHER origin counts -- correcting a webhook's
  // path keeps its token here exactly as it does on the server -- and an address that does not parse is left
  // to the server's own bad_url, which never hints at what is stored.
  const typedOrigin = (() => {
    const raw = url.trim() || (kind === 'ntfy' ? 'https://ntfy.sh' : '');
    if (!raw) return null;
    try {
      const u = new URL(raw);
      // An smtp: address has an opaque origin; the server compares scheme, host and port (kinds.ts smtpEndpoint).
      return kind === 'email' ? `${u.protocol}//${u.hostname.toLowerCase()}:${u.port || (u.protocol === 'smtps:' ? '465' : '587')}` : u.origin;
    } catch { return null; }
  })();
  // What the server sends back is the masked form: scheme and host, then "/…" when a path was kept.
  const storedOrigin = target?.target ? target.target.replace(/\/….*$/, '').replace(/ → .*$/, '') : null;
  const moved = editing && !!url.trim() && !!typedOrigin && !!storedOrigin && typedOrigin !== storedOrigin;
  // What a NEW target cannot be saved without; an edit may leave every credential blank (kept as stored) --
  // unless the address moved to another host, which needs its token, and an ntfy topic, typed again.
  const missing = !name.trim() || !events.length || serviceBad || topicBad
    || (moved && !!target?.hasToken && !token.trim() && !removeToken)
    || (moved && kind === 'ntfy' && !topic.trim())
    || (!editing && (
      (kind !== 'ntfy' && !url.trim())
      || (kind === 'home_assistant' && (!token.trim() || !service.trim()))
      || (kind === 'ntfy' && !topic.trim())
      || (kind === 'email' && !to.trim())
    ));

  const save = async () => {
    setBusy(true);
    setError('');
    const creds: Record<string, unknown> = {};
    if (url.trim()) creds.url = url.trim();
    if (token.trim()) creds.token = token.trim();
    else if (removeToken) creds.token = null;
    if (topic.trim()) creds.topic = topic.trim();
    if (kind === 'email') {
      if (username.trim()) creds.username = username.trim();
      if (from.trim()) creds.from = from.trim();
      if (to.trim()) creds.to = to.trim();
    }
    if (kind === 'home_assistant' && service.trim() && service.trim() !== (target?.service ?? '')) creds.service = service.trim();
    const common = { name: name.trim(), events, template: template.trim() || null, includeAdult };
    try {
      if (target) await api(`${base}/${target.id}`, { method: 'PATCH', json: { ...common, ...creds } });
      else await api(base, { json: { kind, ...common, ...creds } });
      toast(editing ? tr('Saved') : tr('Added {name} — send it a test from its row', { name: name.trim() }), 'success');
      onSaved();
    } catch (e) {
      // The server's own sentence: every refusal there is a fixed one that never repeats what was typed.
      setError(msgOf(e, tr('Could not save')));
    }
    setBusy(false);
  };

  const keepHint = editing ? tr('Leave blank to keep the stored one') : undefined;
  return (
    <Modal title={editing ? tr('Edit {name}', { name: target!.name }) : tr('Add a notification target')} onClose={onClose} wide>
      <div className="space-y-3 text-sm">
        {!editing && (
          <Segmented label={tr('Kind')} value={kind} onChange={(k) => { setKind(k); setError(''); }}
            options={KINDS.filter((k) => !mine || k !== 'email').map((k) => ({ value: k, label: KIND_LABEL[k] }))} />
        )}
        <Field label={tr('Name')}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off"
            placeholder={tr('e.g. Kitchen tablet')} className="field" />
        </Field>

        {kind === 'webhook' && (
          <>
            <Field label={tr('Address')} help={keepHint ?? tr('Receives a JSON POST: event, title, message, count and the series.')}>
              <input value={url} onChange={(e) => setUrl(e.target.value)} type="url" inputMode="url" autoComplete="off" autoCapitalize="none"
                placeholder="http://n8n.lan:5678/webhook/…" className="field" dir="ltr" />
            </Field>
            <TokenField label={tr('Token (optional)')} help={tr('Sent as “Authorization: Bearer …”.')} value={token} onChange={setToken}
              editing={editing} hasToken={!!target?.hasToken} retype={moved} removable removeToken={removeToken} setRemoveToken={setRemoveToken} />
          </>
        )}
        {kind === 'home_assistant' && (
          <>
            <Field label={tr('Home Assistant address')} help={keepHint ?? tr('Only the address is used; the path is built from the service.')}>
              <input value={url} onChange={(e) => setUrl(e.target.value)} type="url" inputMode="url" autoComplete="off" autoCapitalize="none"
                placeholder="http://homeassistant.local:8123" className="field" dir="ltr" />
            </Field>
            <TokenField label={tr('Long-lived access token')} help={tr('Your Home Assistant profile → Security → Long-lived access tokens.')} value={token} onChange={setToken}
              editing={editing} hasToken={!!target?.hasToken} retype={moved} />
            <Field label={tr('Service')} help={serviceBad
              ? <span className="text-rose-300">{tr('Lower-case letters, digits and _, as domain.service')}</span>
              : tr('The notify service to call, e.g. notify.mobile_app_your_phone')}>
              <input value={service} onChange={(e) => setService(e.target.value)} autoComplete="off" autoCapitalize="none"
                placeholder="notify.mobile_app_pixel" className="field" dir="ltr" />
            </Field>
          </>
        )}
        {kind === 'ntfy' && (
          <>
            <Field label={tr('Server')} help={keepHint ?? tr('Leave blank for ntfy.sh.')}>
              <input value={url} onChange={(e) => setUrl(e.target.value)} type="url" inputMode="url" autoComplete="off" autoCapitalize="none"
                placeholder="https://ntfy.sh" className="field" dir="ltr" />
            </Field>
            <Field label={tr('Topic')} help={topicBad
              ? <span className="text-rose-300">{tr('1 to 64 letters, digits, - or _')}</span>
              : moved ? tr('A new server needs the topic typed again')
              : keepHint ?? tr('On a public server the topic works like a password: pick one nobody would guess.')}>
              <input value={topic} onChange={(e) => setTopic(e.target.value)} type="password" autoComplete="off" autoCapitalize="none"
                className="field" dir="ltr" />
            </Field>
            <TokenField label={tr('Token (optional)')} help={tr('For a server that requires one.')} value={token} onChange={setToken}
              editing={editing} hasToken={!!target?.hasToken} removable removeToken={removeToken} setRemoveToken={setRemoveToken} />
          </>
        )}
        {kind === 'discord' && (
          <Field label={tr('Discord webhook address')} help={keepHint ?? tr('Server Settings → Integrations → Webhooks → Copy Webhook URL. The address is the password, so it is never shown again.')}>
            <input value={url} onChange={(e) => setUrl(e.target.value)} type="password" autoComplete="off" autoCapitalize="none"
              placeholder="https://discord.com/api/webhooks/…" className="field" dir="ltr" />
          </Field>
        )}

        {kind === 'email' && (
          <>
            <Field label={tr('Mail server')} help={keepHint ?? tr('smtps://smtp.gmail.com:465 for Gmail; smtp://host:587 for a server that uses STARTTLS. The connection is always encrypted.')}>
              <input value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" autoCapitalize="none"
                placeholder="smtps://smtp.gmail.com:465" className="field" dir="ltr" />
            </Field>
            <Field label={tr('User name')} help={keepHint ?? tr('Usually your email address.')}>
              <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" className="field" dir="ltr" />
            </Field>
            <TokenField label={tr('Password')} help={tr('For Gmail, an app password (Google Account → Security → App passwords), not your own password.')} value={token} onChange={setToken}
              editing={editing} hasToken={!!target?.hasToken} retype={moved} />
            <Field label={tr('From (optional)')} help={keepHint ?? tr('Leave blank to send from the user name.')}>
              <input value={from} onChange={(e) => setFrom(e.target.value)} type="email" autoComplete="off" autoCapitalize="none" className="field" dir="ltr" />
            </Field>
            <Field label={tr('Send to')} help={keepHint ?? tr('Up to five addresses, separated by commas.')}>
              <input value={to} onChange={(e) => setTo(e.target.value)} type="text" inputMode="email" autoComplete="off" autoCapitalize="none" className="field" dir="ltr" />
            </Field>
          </>
        )}

        <fieldset>
          <legend className="mb-1 text-xs font-semibold text-fog-400">{tr('Send')}</legend>
          {/* items-start: these labels run to two lines at 390 px, and a centred box would float between them. */}
          <label className="flex items-start gap-2 text-xs text-fog-300">
            <input type="checkbox" checked={events.includes('new_chapters')} onChange={(e) => toggle('new_chapters', e.target.checked)} className="mt-0.5 shrink-0 accent-accent" />
            {tr('New chapters — one message after each library update')}
          </label>
          {(!mine || isAdmin) && <label className="mt-1 flex items-start gap-2 text-xs text-fog-300">
            <input type="checkbox" checked={events.includes('health')} onChange={(e) => toggle('health', e.target.checked)} className="mt-0.5 shrink-0 accent-accent" />
            {tr('Server problems — a source refusing this server, the Cloudflare helper, extensions')}
          </label>}
          <label className="mt-1 flex items-start gap-2 text-xs text-fog-300">
            <input type="checkbox" checked={events.includes('volume_complete')} onChange={(e) => toggle('volume_complete', e.target.checked)} className="mt-0.5 shrink-0 accent-accent" />
            {tr('Whole volumes — when every chapter of a volume or arc is here, for series someone waits on by volume')}
          </label>
          {(!mine || isAdmin) && <label className="mt-1 flex items-start gap-2 text-xs text-fog-300">
            <input type="checkbox" checked={events.includes('comics')} onChange={(e) => toggle('comics', e.target.checked)} className="mt-0.5 shrink-0 accent-accent" />
            {tr('Comics — a followed issue filed into the library, and the New Comic Day digest on Wednesdays')}
          </label>}
          {!events.length && <p className="mt-1 text-xs text-rose-300">{tr('Pick at least one.')}</p>}
        </fieldset>

        {/* "Who it is for" is gone (2026-11-18): a person's targets are their own, in Profile -> Notifications. */}

        {/* The 18+ opt-in, off by default, like an OPDS link's and an API token's: the web app's Show 18+ is a
            per-browser session cookie the server never sees, so a target carries its own choice. It only ever
            WIDENS what may be named; a person's own libraries and age cap are permissions and always apply. */}
        <label className="flex items-start gap-2 text-xs text-fog-300">
          <input type="checkbox" checked={includeAdult} onChange={(e) => setIncludeAdult(e.target.checked)} className="mt-0.5 shrink-0 accent-accent" />
          <span>
            {tr('Include 18+ series')}
            <span className="mt-0.5 block max-w-prose text-xs leading-relaxed text-fog-500">
              {tr('Titles from libraries rated 18+ are left out unless this is on. A person’s target never names a series outside their own libraries or above their age limit.')}
            </span>
          </span>
        </label>

        {events.includes('new_chapters') && (
          <Field label={tr('Message')}
            help={<>{tr('You can use {count} for the number of chapters added, {series} for the series title (or “3 series”) and {list} for up to ten titles.')}</>}>
            <input value={template} onChange={(e) => setTemplate(e.target.value)} maxLength={500} autoComplete="off"
              placeholder={DEFAULT_TEMPLATE} className="field" dir="auto" />
            {/* A span, not a <p>: this sits inside the field's <label>, which may hold phrasing content only. */}
            <span className="mt-1.5 block rounded-lg border border-ink-700 bg-ink-950/60 px-2.5 py-1.5 text-xs text-fog-300">
              <span className="text-fog-500">{tr('Preview')}: </span><bdi dir="auto">{renderDigest(template, SAMPLE)}</bdi>
            </span>
          </Field>
        )}

        <p className="max-w-prose text-xs leading-relaxed text-fog-500">
          {tr('Addresses and tokens are stored encrypted and never shown again; to change one, type it again, and a new address needs its token typed again too. Addresses on your own network work. Redirects are never followed.')}
        </p>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn-ghost flex-1 py-2 text-sm">{tr('Cancel')}</button>
          <button type="button" onClick={save} disabled={busy || missing} className="btn-accent flex-1 py-2 text-sm font-semibold disabled:opacity-40">
            {busy ? tr('Working…') : editing ? tr('Save') : tr('Add')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Field({ label, help, children }: { label: string; help?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-fog-400">{label}</span>
      {children}
      {help && <span className="mt-1 block max-w-prose text-xs leading-relaxed text-fog-500">{help}</span>}
    </label>
  );
}

/**
 * A write-only token box. On edit it says whether one is stored -- never what it is -- and, when the address
 * being saved points at another host (`retype`), that the stored one will not go there: the server refuses
 * that save, because a token following an address to a new host is a reveal by another name.
 */
function TokenField({ label, help, value, onChange, editing, hasToken, retype, removable, removeToken, setRemoveToken }: {
  label: string; help: string; value: string; onChange: (v: string) => void; editing: boolean; hasToken: boolean;
  retype?: boolean; removable?: boolean; removeToken?: boolean; setRemoveToken?: (v: boolean) => void;
}) {
  return (
    <div>
      <Field label={label} help={editing
        ? retype && hasToken ? tr('A new address needs the token typed again')
        : hasToken ? tr('A token is stored. Leave blank to keep it.') : tr('No token is stored.')
        : help}>
        <input value={value} onChange={(e) => onChange(e.target.value)} type="password" autoComplete="new-password" autoCapitalize="none"
          disabled={!!removeToken} className="field disabled:opacity-40" dir="ltr" />
      </Field>
      {editing && removable && hasToken && setRemoveToken && (
        <label className="mt-1 flex items-center gap-2 text-xs text-fog-300">
          <input type="checkbox" checked={!!removeToken} onChange={(e) => setRemoveToken(e.target.checked)} className="accent-accent" />
          {tr('Remove the stored token')}
        </label>
      )}
    </div>
  );
}

/**
 * Readers' own email (2026-11-18, bff routes/readerEmail.ts): which email target sends to the addresses readers confirm in their profile.
 * Its own recipients are not used for this; only its account.
 */
function ReaderEmailRow() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ['admin-reader-email'], queryFn: () => api<{ targetId: string | null; targets: { id: string; name: string; enabled: boolean }[]; readers: number }>('/api/admin/reader-email') });
  if (!data) return null;
  const pick = async (targetId: string | null) => {
    try {
      await api('/api/admin/reader-email', { method: 'PUT', json: { targetId } });
      void qc.invalidateQueries({ queryKey: ['admin-reader-email'] });
      toast(tr('Saved'), 'success');
    } catch (e) { toast(msgOf(e, tr('Could not save')), 'error'); }
  };
  return (
    <RowGroup id="reader-email" title={tr('Email provider')}
      description={tr('The email account that sends everyone’s mail. Each person gives and confirms their own address in Profile → Notifications.')}>
      <div className="px-4 py-3">
        {data.targets.length === 0 ? (
          <p className="text-xs text-fog-500">{tr('Add an Email target below with your mail account; then choose it here.')}</p>
        ) : (
          <select value={data.targetId ?? ''} onChange={(e) => void pick(e.target.value || null)} className="field max-w-sm" aria-label={tr('Email provider')} data-reader-email-target>
            <option value="">{tr('None — no one can get email')}</option>
            {data.targets.map((t) => <option key={t.id} value={t.id}>{t.name}{t.enabled ? '' : ` (${tr('off')})`}</option>)}
          </select>
        )}
        {data.targetId && <p className="mt-1 text-xs text-fog-500">{data.readers === 1 ? tr('1 reader has a confirmed address.') : tr('{n} readers have a confirmed address.', { n: data.readers })}</p>}
      </div>
    </RowGroup>
  );
}
