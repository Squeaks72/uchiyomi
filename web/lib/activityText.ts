/**
 * Admin → Activity in plain words (2026-12-02): the audit log's event codes ("series.rename_folder", "login.totp_fail")
 * as sentences, and the few details worth a glance (which task, which source, which series) as a short line. The raw
 * detail JSON is not on the row any more: a "Details" toggle shows it for the rare case someone needs it.
 *
 * Codes come from bff `logAudit(...)` calls. One that is not listed here is shown from its own code, made readable
 * ("series.title_art_refresh" → "Series: title art refresh"), so a new event is never blank.
 */
import { t as tr } from './i18n';

const EVENTS: Record<string, () => string> = {
  'login.ok': () => tr('Signed in'),
  'login.fail': () => tr('Sign-in failed (wrong password)'),
  'login.totp_fail': () => tr('Sign-in failed (wrong two-factor code)'),
  'login.blocked': () => tr('Sign-in blocked after too many tries'),
  'login.oidc_ok': () => tr('Signed in with single sign-on'),
  'login.oidc_fail': () => tr('Single sign-on failed'),
  'login.switch': () => tr('Switched to a profile'),
  'login.desktop': () => tr('Desktop app signed in'),
  'login.desktop_fail': () => tr('Desktop app sign-in failed'),
  'session.revoke': () => tr('Signed out a device'),
  'session.logout_all': () => tr('Signed out every other device'),
  'session.ip_change': () => tr('A session moved to a new address'),
  'admin.session_revoke': () => tr('An admin signed out a device'),
  'password.change': () => tr('Changed their password'),
  'totp.enable': () => tr('Turned on two-factor sign-in'),
  'totp.disable': () => tr('Turned off two-factor sign-in'),
  'token.create': () => tr('Made an API token'),
  'token.revoke': () => tr('Revoked an API token'),
  'user.create': () => tr('Made an account'),
  'user.register': () => tr('Signed up'),
  'user.update': () => tr('Changed an account'),
  'user.delete': () => tr('Removed an account'),
  'user.libraries': () => tr('Changed which libraries an account sees'),
  'user.age_cap': () => tr('Changed an account’s age limit'),
  'user.tokens_revoke': () => tr('Revoked all of an account’s tokens'),
  'user.oidc_created': () => tr('Account made by single sign-on'),
  'user.oidc_linked': () => tr('Account linked to single sign-on'),
  'profile.create': () => tr('Made a profile'),
  'profile.update': () => tr('Changed a profile'),
  'profile.delete': () => tr('Removed a profile'),
  'settings.update': () => tr('Changed server settings'),
  'settings.network': () => tr('Changed the home network settings'),
  'settings.mangadex_langs': () => tr('Changed the MangaDex languages'),
  'setup.complete': () => tr('Finished first-time setup'),
  'task.run': () => tr('Started a task'),
  'library.create': () => tr('Added a library'),
  'library.delete': () => tr('Removed a library'),
  'library.update': () => tr('Changed a library'),
  'library.repair': () => tr('Library repair ran'),
  'library.autofix': () => tr('Fix everything ran'),
  'library.autofix_stop': () => tr('Fix everything was stopped'),
  'library.verify': () => tr('Checked the chapter files on disk'),
  'library.rescan': () => tr('Rescanned the library'),
  'library.match_check': () => tr('Checked series matches online'),
  'series.delete': () => tr('Removed a series'),
  'series.restore': () => tr('Put a series back'),
  'series.forget': () => tr('Forgot a series for good'),
  'series.delete_files': () => tr('Deleted a series’ files'),
  'series.merge': () => tr('Merged two series'),
  'series.rename_folder': () => tr('Renamed a series’ folder'),
  'series.meta_override': () => tr('Edited a series’ details'),
  'series.main_source': () => tr('Changed a series’ main source'),
  'series.follow_source': () => tr('A series followed another source'),
  'series.unfollow_source': () => tr('A series stopped following a source'),
  'series.endorse': () => tr('Chose the main copy of a chapter'),
  'series.chapters_delete': () => tr('Deleted chapters'),
  'series.chapters_fetch': () => tr('Downloaded chapters'),
  'series.upload': () => tr('Uploaded a series'),
  'series.art_override': () => tr('Changed a series’ art'),
  'book.revision_updated': () => tr('Re-downloaded a chapter its source revised'),
  'book.group_upgraded': () => tr('Replaced a chapter with a preferred group’s copy'),
  'versions.cleanup': () => tr('Deleted extra copies that aren’t the main copy'),
  'source.disable': () => tr('Turned off a source'),
  'source.enable': () => tr('Turned on a source'),
  'source.unblock': () => tr('Unblocked a source'),
  'source.retire': () => tr('Turned off or removed a source'),
  'source.custom_add': () => tr('Added a site'),
  'source.custom_remove': () => tr('Removed a site'),
  'source.age_rating': () => tr('Changed a source’s age rating'),
  'extension.install': () => tr('Installed an extension'),
  'extension.uninstall': () => tr('Removed an extension'),
  'extension.update_all': () => tr('Updated every extension'),
  'extension.auto_update': () => tr('An extension updated itself'),
  'extension.auto_update_failed': () => tr('An extension could not update itself'),
  'extension.solver': () => tr('Changed the Cloudflare helper'),
  'extension.repo_add': () => tr('Added an extension repository'),
  'extension.repo_remove': () => tr('Removed an extension repository'),
  'notify.target.create': () => tr('Added a notification target'),
  'notify.target.update': () => tr('Changed a notification target'),
  'notify.target.delete': () => tr('Removed a notification target'),
  'notify.target.test': () => tr('Tested a notification target'),
  'health.ignore': () => tr('Ignored a Health finding'),
  'health.unignore': () => tr('Stopped ignoring a Health finding'),
  'unmapped.map': () => tr('Moved unmapped files into a series'),
  'unmapped.delete': () => tr('Binned unmapped files'),
  'unmapped.purge': () => tr('Emptied the unmapped files bin'),
  'import.start': () => tr('Started an import'),
  'download.add': () => tr('Queued a download'),
  'download.cancel': () => tr('Cancelled a download'),
  'comment.remove': () => tr('Removed a comment'),
  'art.backfill_start': () => tr('Started looking for missing art'),
};

/** The event as a sentence; an unknown code made readable from its own words. */
export function activityText(event: string): string {
  const known = EVENTS[event];
  if (known) return known();
  const [head, ...rest] = String(event || '').split('.');
  const words = (s: string) => s.replace(/[_-]+/g, ' ').trim();
  const h = words(head);
  const tail = words(rest.join(' '));
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return tail ? `${cap(h)}: ${tail}` : cap(h);
}

/** A short line from the detail, for the few keys a person scans for; '' when none of them is there. */
export function activityFacts(detail: unknown): string {
  if (!detail || typeof detail !== 'object') return '';
  const d = detail as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
  const bits = [
    str(d.task) && tr('task: {name}', { name: str(d.task) }),
    str(d.title) || str(d.seriesTitle) || str(d.name),
    str(d.source) && tr('source: {name}', { name: str(d.source) }),
    str(d.username) && `@${str(d.username)}`,
  ].filter(Boolean) as string[];
  return bits.join(' · ');
}

/** Whether there is anything to show behind Details. */
export const hasDetail = (detail: unknown): boolean => !!detail && typeof detail === 'object' && Object.keys(detail as object).length > 0;
