'use client';
import { useSyncExternalStore } from 'react';
import { api } from './api';
import { useAuth } from './auth';

/**
 * The big hero banners on Home (the daily pick) and Discover (trending now): off by default.
 *
 * 2026-12-02: an account setting (`settings.showBanners`, through PUT /api/settings), chosen in Home's Customize with
 * the rails -- it was this device's alone (localStorage) while every other Home choice followed the account. A device
 * that chose before then keeps its choice as the starting value until the account has one of its own.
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
  const on = bannersFrom(user?.settings?.showBanners, device);
  const set = (next: boolean) => {
    const before = user?.settings?.showBanners;
    setDeviceBanners(next);
    setSettings({ showBanners: next });
    api('/api/settings', { method: 'PUT', json: { showBanners: next } }).catch(() => setSettings({ showBanners: before }));
  };
  return [on, set];
}

/** Turn the banners off from outside a component that holds the hook (the banner's own gear). */
export function setBannersOn(on: boolean): void {
  setDeviceBanners(on);
  void api('/api/settings', { method: 'PUT', json: { showBanners: on } }).catch(() => {});
}
