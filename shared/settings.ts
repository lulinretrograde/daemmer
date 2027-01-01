import { browser } from 'wxt/browser';
import type { Theme } from '../engine/color';

export interface SiteSettings {
  /** Missing means: follow the general setting. True also darkens pages that are already dark. */
  enabled?: boolean;
  theme?: Partial<Theme>;
  /** Inverts the whole page instead of converting each color. */
  simpleFilter?: boolean;
  /** Leaves the website's own scripts alone. Styles they add later may stay bright. */
  skipPageHook?: boolean;
}

export interface Settings {
  version: 1;
  mode: 'on' | 'off' | 'system';
  theme: Theme;
  sites: Record<string, SiteSettings>;
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  mode: 'system',
  theme: { brightness: 100, contrast: 100, overrides: {} },
  sites: {},
};

const KEY = 'settings';
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readTheme(value: unknown): Partial<Theme> {
  if (!isRecord(value)) return {};
  const theme: Partial<Theme> = {};
  for (const name of ['brightness', 'contrast'] as const) {
    const number = value[name];
    if (typeof number === 'number' && number >= 50 && number <= 150) theme[name] = number;
  }
  if (isRecord(value.overrides)) {
    // These end up in a stylesheet, so nothing but colors may pass.
    theme.overrides = Object.fromEntries(
      Object.entries(value.overrides).filter(
        (entry): entry is [string, string] =>
          /^(background|text|border) #[\da-f]{6}$/.test(entry[0]) &&
          typeof entry[1] === 'string' &&
          /^#[\da-f]{6}$/.test(entry[1]),
      ),
    );
  }
  return theme;
}

/** Reads saved or imported settings. Returns null if they are not ours. */
export function readSettings(value: unknown): Settings | null {
  if (!isRecord(value) || value.version !== 1) return null;
  const sites: Settings['sites'] = {};
  for (const [host, site] of Object.entries(isRecord(value.sites) ? value.sites : {})) {
    if (!isRecord(site) || !/^[^\s/]+$/.test(host)) continue;
    const entry: SiteSettings = {};
    if (typeof site.enabled === 'boolean') entry.enabled = site.enabled;
    if (site.simpleFilter === true) entry.simpleFilter = true;
    if (site.skipPageHook === true) entry.skipPageHook = true;
    const theme = readTheme(site.theme);
    if (Object.keys(theme).length > 0) entry.theme = theme;
    sites[host] = entry;
  }
  return {
    version: 1,
    mode: value.mode === 'on' || value.mode === 'off' ? value.mode : 'system',
    theme: { ...DEFAULT_SETTINGS.theme, ...readTheme(value.theme) },
    sites,
  };
}

export async function loadSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get(KEY);
  return readSettings(stored[KEY]) ?? structuredClone(DEFAULT_SETTINGS);
}

/** Popup, settings page and service worker may save at the same time, so they take turns. */
export function changeSettings(change: (settings: Settings) => void): Promise<Settings> {
  return navigator.locks.request('settings', async () => {
    const settings = await loadSettings();
    change(settings);
    await browser.storage.local.set({ [KEY]: settings });
    return settings;
  });
}

export function onSettingsChanged(listener: (settings: Settings) => void): void {
  browser.storage.local.onChanged.addListener((changes) => {
    const settings = readSettings(changes[KEY]?.newValue);
    if (settings) listener(settings);
  });
}

export function themeFor(settings: Settings, host: string): Theme {
  const site = settings.sites[host]?.theme;
  return { ...settings.theme, ...site, overrides: { ...settings.theme.overrides, ...site?.overrides } };
}

export function isOn(settings: Settings, host: string, systemIsDark: boolean): boolean {
  const general = settings.mode === 'on' || (settings.mode === 'system' && systemIsDark);
  return settings.sites[host]?.enabled ?? general;
}

export function setSiteEnabled(settings: Settings, host: string, enabled: boolean, systemIsDark: boolean): void {
  const site = (settings.sites[host] ??= {});
  delete site.enabled;
  if (isOn(settings, host, systemIsDark) !== enabled) site.enabled = enabled;
  if (Object.keys(site).length === 0) delete settings.sites[host];
}
