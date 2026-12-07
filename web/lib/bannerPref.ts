'use client';
import { useSyncExternalStore } from 'react';
import { api } from './api';
import { useAuth } from './auth';

/**
 * The big hero banners on Home (the daily pick) and Discover (trending now): off by default.
 *
 * 2026-12-02: an account setting (`settings.homeBanners`, through PUT /api/settings), chosen in Home's Customize with
 * the rails -- it was this device's alone (localStorage) while every other Home choice followed the account. A device
 * that chose before then keeps its choice as the starting value until the account has one of its own. Named `homeBanners`, not
 * `showBanners`: an older version stored `showBanners` on accounts, and reading that stale value turned banners on unasked.
 */
const KEY = 'uchiyomi.showBanners';
const listeners = new Set<() => void>();

/** This device's old choice (localStorage), the starting value for an account that has not chosen. */
export function bannersOn(): boolean {
  try { return localStorage.getItem(KEY) === 'on'; } catch { return false; }
}

function setDeviceBanners(on: boolean): void {
  try { if (on) localStorage.setItem(KEY, 'on'); else localStorage.removeItem(KEY); } catch { /* private mode: this session keeps it */ }
  for (const l of listeners) l();
}

/** The account's choice if it has made one, else this device's old one. Pure, for a test. */
export function bannersFrom(setting: unknown, device: boolean): boolean {
  return typeof setting === 'boolean' ? setting : device;
}

/** The switch, live: `[on, set]`. Server render and first paint say off. Setting saves to the account (and this device). */
export function useBanners(): [boolean, (on: boolean) => void] {
  const { user, setSettings } = useAuth();
  const device = useSyncExternalStore(
    (cb) => { listeners.add(cb); window.addEventListener('storage', cb); return () => { listeners.delete(cb); window.removeEventListener('storage', cb); }; },
    bannersOn, () => false);
  const on = bannersFrom(user?.settings?.homeBanners, device);
  const set = (next: boolean) => {
    const before = user?.settings?.homeBanners;
    setDeviceBanners(next);
    setSettings({ homeBanners: next });
    api('/api/settings', { method: 'PUT', json: { homeBanners: next } }).catch(() => setSettings({ homeBanners: before }));
  };
  return [on, set];
}

/** Turn the banners off from outside a component that holds the hook (the banner's own gear). */
export function setBannersOn(on: boolean): void {
  setDeviceBanners(on);
  void api('/api/settings', { method: 'PUT', json: { homeBanners: on } }).catch(() => {});
}
