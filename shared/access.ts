import { browser } from 'wxt/browser';

export const ALL_WEBSITES = '*://*/*';
export const originFor = (host: string) => `*://${host}/*`;

export const hasAccess = (host: string) => browser.permissions.contains({ origins: [originFor(host)] });
export const hasAccessToAll = () => browser.permissions.contains({ origins: [ALL_WEBSITES] });

/** Chrome only shows its dialog if this runs directly after a click. */
export const askForAccess = (origin: string) => browser.permissions.request({ origins: [origin] });

/** Null for pages that extensions cannot change, such as chrome:// and the web store. */
export function changeableHost(address: string | undefined): string | null {
  if (!address || !URL.canParse(address)) return null;
  const { protocol, hostname } = new URL(address);
  const isStore = hostname === 'chromewebstore.google.com' || address.startsWith('https://chrome.google.com/webstore');
  return /^https?:$/.test(protocol) && !isStore ? hostname : null;
}
