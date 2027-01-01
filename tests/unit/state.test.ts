import { expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: {} }));

const { DEFAULT_SETTINGS, isOn, readSettings, setSiteEnabled, themeFor } = await import('../../shared/settings');
const { messageFor, popupState } = await import('../../entrypoints/popup/state');
const { changeableHost } = await import('../../shared/access');
const { judgeSvg } = await import('../../engine/pixels');

const situation = {
  host: 'example.com',
  access: true,
  hasAll: false,
  settings: DEFAULT_SETTINGS,
  systemIsDark: true,
  page: { state: 'dark' as const, blockedFiles: 0, palette: [] },
};

it('has a text for every state', () => {
  const text = (change: object) => {
    const next = { ...situation, ...change };
    return messageFor(popupState(next), next);
  };
  const off = { ...DEFAULT_SETTINGS, sites: { 'example.com': { enabled: false } } };
  expect(text({})).toBe('Dark to match your system');
  expect(text({ settings: { ...DEFAULT_SETTINGS, mode: 'on' } })).toBe('Dark right now');
  expect(text({ settings: off, page: { ...situation.page, state: 'off' } })).toBe('Off for this website');
  expect(text({ access: false })).toBe('Dämmer needs access to this website');
  expect(text({ page: { ...situation.page, state: 'already-dark' } })).toBe('This website has its own dark mode');
  expect(text({ host: null })).toBe('Chrome doesn’t allow changes here');
  expect(text({ page: { ...situation.page, blockedFiles: 2 } })).toBe('Some colors can’t be changed');
  expect(text({ page: null })).toBe('Reading the colors');
});

it('only remembers a website that differs from the general setting', () => {
  const settings = structuredClone(DEFAULT_SETTINGS);
  setSiteEnabled(settings, 'a.com', false, true);
  expect(isOn(settings, 'a.com', true)).toBe(false);
  setSiteEnabled(settings, 'a.com', true, true);
  expect(settings.sites).toEqual({});
});

it('lets through nothing but colors when importing', () => {
  const settings = readSettings({
    version: 1,
    mode: 'on',
    theme: { brightness: 900, overrides: { 'text #000000': '#ffffff', 'text #111111': 'red;}body{display:none' } },
    sites: { 'a.com': { enabled: 'yes' } },
  })!;
  expect(settings.theme).toEqual({ brightness: 100, contrast: 100, overrides: { 'text #000000': '#ffffff' } });
  expect(settings.sites['a.com']).toEqual({});
  expect(readSettings({ version: 2 })).toBeNull();
});

it('puts website colors on top of the general ones', () => {
  const settings = { ...DEFAULT_SETTINGS, sites: { 'a.com': { theme: { brightness: 80 } } } };
  expect(themeFor(settings, 'a.com')).toEqual({ brightness: 80, contrast: 100, overrides: {} });
});

it('knows which pages Chrome protects', () => {
  expect(changeableHost('https://example.com/a')).toBe('example.com');
  for (const address of ['chrome://settings', 'https://chromewebstore.google.com/x', undefined]) expect(changeableHost(address)).toBeNull();
});

it('recognizes dark logos', () => {
  expect(judgeSvg('<svg><path d="M0 0"/></svg>')).toBe('dark-logo');
  expect(judgeSvg('<svg><path fill="#e33"/></svg>')).toBe('keep');
});
