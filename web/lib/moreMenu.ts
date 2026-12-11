// What the phone's "More" sheet lists (components/MoreSheet.tsx): every page the five tabs have no room for.
// Pure and icon-free so the rules (who sees Admin, who sees Server downloads, what is gone on Uchiyomi Desktop) are
// testable; the sheet pairs each key with an icon.
//
// 2026-12-02: Lists is a tab now, and Offline moved here from the tab bar. The two kinds of "downloads" have one name
// each everywhere (here, the palette, the Library's view switch): "Offline" is the copies on this device, "Server
// downloads" what the server is fetching.
import { t as tr } from './i18n';
import { downloadsHref } from './libraryView';

export type MoreKey = 'favorites' | 'updates' | 'moments' | 'history' | 'wrapped' | 'offline' | 'downloads' | 'profile' | 'comics' | 'admin';
export interface MoreEntry { key: MoreKey; label: string; href: string }

/** The routes the More tab stands for: it is "current" on any of them. */
export const MORE_PREFIXES = ['/profile', '/settings', '/admin', '/updates', '/moments', '/history', '/wrapped', '/downloads', '/comics'] as const;
export const moreMatch = (path: string): boolean => MORE_PREFIXES.some((p) => path.startsWith(p));

export function moreEntries(o: { admin: boolean; mayDownload: boolean; desktop?: boolean }): MoreEntry[] {
  return [
    { key: 'favorites', label: tr('Following'), href: '/collection/?id=favorites' },
    { key: 'updates', label: tr('Updates'), href: '/updates/' },
    { key: 'moments', label: tr('Moments'), href: '/moments/' },
    { key: 'history', label: tr('Reading history'), href: '/history/' },
    { key: 'wrapped', label: tr('Wrapped'), href: '/wrapped/' },
    // This device's copies; Uchiyomi Desktop has none (the chapters are already on its disk, lib/desktop.ts).
    ...(o.desktop ? [] : [{ key: 'offline' as const, label: tr('Offline'), href: '/downloads/' }]),
    // What the server is fetching (Library -> Server downloads).
    ...(o.mayDownload ? [{ key: 'downloads' as const, label: tr('Server downloads'), href: downloadsHref() }] : []),
    { key: 'profile', label: tr('Profile & settings'), href: '/profile/' },
    // Fork (2026-12-11): followed western comic runs, their calendar and wanted issues -- an admin's tool.
    ...(o.admin ? [{ key: 'comics' as const, label: tr('Comics'), href: '/comics/' }] : []),
    ...(o.admin ? [{ key: 'admin' as const, label: tr('Admin'), href: '/admin/' }] : []),
  ];
}
