import type { PageStatus } from '../../shared/messages';
import type { Settings } from '../../shared/settings';

export type PopupState =
  | 'dark'
  | 'off'
  | 'no-access'
  | 'already-dark'
  | 'not-allowed'
  | 'blocked-files'
  | 'loading'
  | 'filter';

export interface Situation {
  host: string | null;
  access: boolean;
  hasAll: boolean;
  settings: Settings;
  systemIsDark: boolean;
  /** Null while the page has not answered. */
  page: PageStatus | null;
}

export function popupState({ host, access, page }: Situation): PopupState {
  if (host === null) return 'not-allowed';
  if (!access) return 'no-access';
  if (!page || page.state === 'loading') return 'loading';
  if (page.state === 'dark' && page.blockedFiles > 0) return 'blocked-files';
  return page.state;
}

export function messageFor(state: PopupState, { host, settings, systemIsDark }: Situation): string {
  const site = host === null ? undefined : settings.sites[host]?.enabled;
  switch (state) {
    case 'dark':
      return settings.mode === 'system' && site === undefined ? 'Dark to match your system' : 'Dark right now';
    case 'off':
      if (site === false) return 'Off for this website';
      return settings.mode === 'system' && !systemIsDark ? 'Light to match your system' : 'Off for all websites';
    case 'no-access':
      return 'Dämmer needs access to this website';
    case 'already-dark':
      return 'This website has its own dark mode';
    case 'not-allowed':
      return 'Chrome doesn’t allow changes here';
    case 'blocked-files':
      return 'Some colors can’t be changed';
    case 'loading':
      return 'Reading the colors';
    case 'filter':
      return 'Dark with the simple filter';
  }
}
