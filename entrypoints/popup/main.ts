import { browser } from 'wxt/browser';
import { overrideKey, type Theme } from '../../engine/color';
import type { PaletteColor } from '../../engine';
import { ALL_WEBSITES, askForAccess, changeableHost, hasAccess, hasAccessToAll, originFor } from '../../shared/access';
import type { PageRequest, PageStatus } from '../../shared/messages';
import { changeSettings, isOn, loadSettings, onSettingsChanged, setSiteEnabled, themeFor, type SiteSettings } from '../../shared/settings';
import { createSlider } from '../../shared/slider';
import { showPicker } from './picker';
import { messageFor, popupState, type PopupState, type Situation } from './state';

const ROW = 6;
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const title = byId('host');
const message = byId('message');
const toggle = byId<HTMLInputElement>('switch');
const colors = byId('colors');
const capsules = byId('capsules');
const pickerBox = byId('picker');
const more = byId<HTMLButtonElement>('more');
const sliders = byId('sliders');
const actions = byId('actions');
const trouble = byId('trouble');
const wrong = byId('wrong');

const system = matchMedia('(prefers-color-scheme: dark)');
const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
const host = changeableHost(tab?.url);

let situation: Situation = {
  host,
  access: host !== null && (await hasAccess(host)),
  hasAll: await hasAccessToAll(),
  settings: await loadSettings(),
  systemIsDark: system.matches,
  page: null,
};
let openColor: string | null = null;
let showAll = false;
let retry: ReturnType<typeof setTimeout> | undefined;

async function askPage(request: PageRequest): Promise<PageStatus | null> {
  try {
    return (await browser.tabs.sendMessage(tab!.id!, request)) ?? null;
  } catch (error) {
    // Right after loading or after access was given, the page has no listener yet.
    console.info('The page does not answer yet.', error);
    return null;
  }
}

async function refresh(): Promise<void> {
  clearTimeout(retry);
  const settings = await loadSettings();
  const page = situation.access ? await askPage({ type: 'status' }) : null;
  situation = { ...situation, settings, systemIsDark: system.matches, page: page ?? situation.page };
  render();
  if (situation.access && (!page || page.state === 'loading')) retry = setTimeout(() => void refresh(), 400);
}

const changeSite = (change: (site: SiteSettings) => void) =>
  changeSettings((settings) => {
    const site = (settings.sites[host!] ??= {});
    change(site);
    if (Object.keys(site).length === 0) delete settings.sites[host!];
  });

const preview = (change: Partial<Theme>) =>
  void askPage({ type: 'preview', theme: { ...themeFor(situation.settings, host!), ...change } });

const sliderFor = (label: string, name: 'brightness' | 'contrast') =>
  createSlider(
    label,
    [50, 150, 1],
    (value) => preview({ [name]: value }),
    (value) => void changeSite((site) => (site.theme = { ...site.theme, [name]: value })),
  );
const brightness = sliderFor('Brightness', 'brightness');
const contrast = sliderFor('Contrast', 'contrast');
sliders.append(brightness.row, contrast.row);

const actionButton = (label: string, onClick: () => unknown) => {
  const button = document.createElement('button');
  button.className = 'button';
  button.textContent = label;
  button.addEventListener('click', () => void onClick());
  return button;
};

async function requestAccess(origin: string): Promise<void> {
  if (!(await askForAccess(origin))) return;
  situation.access = true;
  situation.hasAll = await hasAccessToAll();
  await refresh();
}

const ROLE_NAMES = { background: 'Background', text: 'Text', border: 'Border' };

function renderCapsules(palette: PaletteColor[], state: PopupState): void {
  const isDark = state === 'dark' || state === 'blocked-files';
  const shown = showAll ? palette : palette.slice(0, ROW);
  const count = shown.length || (state === 'loading' ? ROW : 0);
  while (capsules.children.length > count) capsules.lastElementChild!.remove();
  while (capsules.children.length < count) {
    const capsule = document.createElement('button');
    capsule.className = 'capsule';
    for (const name of ['original', 'dark']) {
      const half = document.createElement('span');
      half.className = name;
      capsule.append(half);
    }
    capsules.append(capsule);
  }

  for (const [i, capsule] of ([...capsules.children] as HTMLButtonElement[]).entries()) {
    const color = shown[i];
    const [original, dark] = capsule.children as unknown as [HTMLElement, HTMLElement];
    original.style.backgroundColor = color?.original ?? '';
    dark.style.backgroundColor = (isDark ? color?.dark : color?.original) ?? '';
    capsule.disabled = !color || !isDark;
    const key = color ? overrideKey(color.role, color.original) : '';
    capsule.title = color ? `${ROLE_NAMES[color.role]} ${color.original}` : '';
    capsule.setAttribute('aria-label', color ? `${ROLE_NAMES[color.role]} ${color.original}, now ${isDark ? color.dark : color.original}` : 'Loading');
    capsule.setAttribute('aria-expanded', String(isDark && key !== '' && key === openColor));
    capsule.onclick = () => {
      openColor = openColor === key ? null : key;
      render();
      if (color && openColor) openPicker(color, dark, palette);
    };
  }
  more.hidden = palette.length <= ROW;
  more.textContent = showAll ? 'Show fewer' : `Show all ${palette.length}`;
}

function openPicker(color: PaletteColor, half: HTMLElement, palette: PaletteColor[]): void {
  const key = overrideKey(color.role, color.original);
  const partner = palette.find(({ role }) => role === (color.role === 'background' ? 'text' : 'background'));
  showPicker(pickerBox, {
    color,
    against: partner?.dark ?? (color.role === 'background' ? '#e8e8e8' : '#1b1b1b'),
    onPreview(hex) {
      half.style.backgroundColor = hex;
      preview({ overrides: { ...themeFor(situation.settings, host!).overrides, [key]: hex } });
    },
    onSave: (hex) => void changeSite((site) => (site.theme = { ...site.theme, overrides: { ...site.theme?.overrides, [key]: hex } })),
    onReset() {
      openColor = null;
      void changeSite((site) => {
        delete site.theme?.overrides?.[key];
      });
    },
  });
}

function renderActions(state: PopupState): void {
  const buttons: HTMLElement[] = [];
  if (state === 'no-access') {
    buttons.push(
      actionButton('Allow on this website', () => requestAccess(originFor(host!))),
      actionButton('Allow on all websites', () => requestAccess(ALL_WEBSITES)),
    );
  } else if (state === 'blocked-files' && !situation.hasAll) {
    buttons.push(actionButton('Allow on all websites', () => requestAccess(ALL_WEBSITES)));
  } else if (state === 'already-dark') {
    buttons.push(actionButton('Darken it anyway', () => changeSite((site) => (site.enabled = true))));
  }
  actions.replaceChildren(...buttons);
  actions.hidden = buttons.length === 0;
}

function renderTrouble(state: PopupState): void {
  const site = situation.settings.sites[host ?? ''] ?? {};
  const flip = (name: 'simpleFilter' | 'skipPageHook') =>
    changeSite((saved) => {
      if (saved[name]) delete saved[name];
      else saved[name] = true;
    });
  const copy = actionButton('Copy details for a bug report', async () => {
    const details = {
      page: tab!.url,
      version: browser.runtime.getManifest().version,
      browser: navigator.userAgent,
      state,
      blockedFiles: situation.page?.blockedFiles,
      site,
      mode: situation.settings.mode,
    };
    await navigator.clipboard.writeText(JSON.stringify(details, null, 2));
    copy.textContent = 'Copied';
  });
  trouble.replaceChildren(
    actionButton(site.simpleFilter ? 'Convert each color again' : 'Use the simple filter here', () => flip('simpleFilter')),
    actionButton(site.skipPageHook ? 'Watch this website’s scripts again' : 'Stop watching this website’s scripts', async () => {
      await flip('skipPageHook');
      await browser.tabs.reload(tab!.id!);
    }),
    copy,
  );
}

function render(): void {
  const state = popupState(situation);
  const { settings, systemIsDark, page } = situation;
  const hasPage = host !== null && situation.access;
  document.body.dataset.state = state;
  title.textContent = host?.replace(/^www\./, '') ?? 'Dämmer';
  title.title = host ?? '';
  message.textContent = messageFor(state, situation);

  toggle.hidden = !hasPage;
  toggle.checked = hasPage && state !== 'already-dark' && isOn(settings, host, systemIsDark);
  toggle.disabled = state === 'already-dark';

  const palette = page?.palette ?? [];
  const isDark = state === 'dark' || state === 'blocked-files';
  if (!isDark) openColor = null;
  colors.hidden = !(isDark || state === 'loading' || (state === 'off' && palette.length > 0));
  renderCapsules(palette, state);
  pickerBox.hidden = openColor === null;
  colors.querySelector<HTMLElement>('.hint')!.hidden = !isDark;

  sliders.hidden = !isDark && state !== 'loading';
  if (host !== null) {
    const theme = themeFor(settings, host);
    brightness.value = theme.brightness;
    contrast.value = theme.contrast;
  }

  renderActions(state);
  wrong.hidden = !(isDark || state === 'filter');
  if (wrong.hidden) trouble.hidden = true;
  if (!trouble.hidden) renderTrouble(state);
  wrong.setAttribute('aria-expanded', String(!trouble.hidden));
}

toggle.addEventListener('change', () => {
  const enabled = toggle.checked;
  void changeSettings((settings) => setSiteEnabled(settings, host!, enabled, system.matches));
});
more.addEventListener('click', () => {
  showAll = !showAll;
  render();
});
wrong.addEventListener('click', () => {
  trouble.hidden = !trouble.hidden;
  render();
});
byId('settings').addEventListener('click', () => void browser.runtime.openOptionsPage());

// The page hears about the change at the same moment and needs a frame to apply it.
onSettingsChanged(() => setTimeout(() => void refresh(), 60));
system.addEventListener('change', () => void refresh());

render();
await refresh();
