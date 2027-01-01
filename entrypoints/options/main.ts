import { browser } from 'wxt/browser';
import { ALL_WEBSITES, askForAccess } from '../../shared/access';
import { changeSettings, isOn, loadSettings, onSettingsChanged, readSettings, setSiteEnabled, type Settings } from '../../shared/settings';
import { createSlider } from '../../shared/slider';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const system = matchMedia('(prefers-color-scheme: dark)');
const modes = [...document.querySelectorAll<HTMLInputElement>('input[name=mode]')];

const sliderFor = (label: string, name: 'brightness' | 'contrast') =>
  createSlider(label, [50, 150, 1], () => undefined, (value) => void changeSettings((settings) => (settings.theme[name] = value)));
const brightness = sliderFor('Brightness', 'brightness');
const contrast = sliderFor('Contrast', 'contrast');
byId('theme').append(brightness.row, contrast.row);

function siteRow(host: string, settings: Settings): HTMLLIElement {
  const row = document.createElement('li');
  const name = document.createElement('span');
  name.textContent = host;
  const toggle = document.createElement('input');
  Object.assign(toggle, { type: 'checkbox', className: 'switch', checked: isOn(settings, host, system.matches) });
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-label', host);
  toggle.addEventListener('change', () => {
    void changeSettings((saved) => setSiteEnabled(saved, host, toggle.checked, system.matches));
  });
  const reset = document.createElement('button');
  reset.className = 'button';
  reset.textContent = 'Reset';
  reset.setAttribute('aria-label', `Reset ${host}`);
  reset.addEventListener('click', () => {
    void changeSettings((saved) => {
      delete saved.sites[host];
    });
  });
  row.append(name, toggle, reset);
  return row;
}

function render(settings: Settings): void {
  for (const radio of modes) radio.checked = radio.value === settings.mode;
  brightness.value = settings.theme.brightness;
  contrast.value = settings.theme.contrast;
  const hosts = Object.keys(settings.sites).sort();
  byId('no-sites').hidden = hosts.length > 0;
  byId('sites').replaceChildren(...hosts.map((host) => siteRow(host, settings)));
}

async function renderAccess(): Promise<void> {
  const { origins = [] } = await browser.permissions.getAll();
  const all = origins.includes(ALL_WEBSITES);
  const names = origins.map((origin) => origin.replace(/^\*:\/\/|\/\*$/g, ''));
  byId('access').textContent = all ? 'All websites' : names.length > 0 ? names.join(', ') : 'No websites yet';
  byId('allow-all').hidden = all;
  byId('remove-access').hidden = origins.length === 0;
}

async function renderShortcuts(): Promise<void> {
  const commands = (await browser.commands.getAll()).filter(({ description }) => description);
  byId('shortcuts').replaceChildren(
    ...commands.flatMap(({ description, shortcut }) => {
      const term = document.createElement('dt');
      term.textContent = description!;
      const keys = document.createElement('dd');
      keys.textContent = shortcut || 'Not set';
      return [term, keys];
    }),
  );
}

for (const radio of modes) {
  radio.addEventListener('change', () => void changeSettings((settings) => (settings.mode = radio.value as Settings['mode'])));
}
byId('allow-all').addEventListener('click', () => void askForAccess(ALL_WEBSITES));
byId('remove-access').addEventListener('click', async () => {
  const { origins = [] } = await browser.permissions.getAll();
  await browser.permissions.remove({ origins });
});
byId('change-shortcuts').addEventListener('click', () => void browser.tabs.create({ url: 'chrome://extensions/shortcuts' }));

const backupMessage = byId('backup-message');
const file = byId<HTMLInputElement>('file');
byId('export').addEventListener('click', async () => {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([JSON.stringify(await loadSettings(), null, 2)], { type: 'application/json' }));
  Object.assign(link, { href: url, download: 'daemmer-settings.json' });
  link.click();
  URL.revokeObjectURL(url);
});
byId('import').addEventListener('click', () => file.click());
file.addEventListener('change', async () => {
  const text = await file.files?.[0]?.text();
  file.value = '';
  if (text === undefined) return;
  let content: unknown = null;
  try {
    content = JSON.parse(text);
  } catch (error) {
    console.info('The chosen file is not JSON.', error);
  }
  const imported = readSettings(content);
  if (imported) await changeSettings((settings) => Object.assign(settings, imported));
  backupMessage.textContent = imported ? 'Settings imported.' : 'This file has no Dämmer settings.';
});

onSettingsChanged(render);
browser.permissions.onAdded.addListener(() => void renderAccess());
browser.permissions.onRemoved.addListener(() => void renderAccess());
render(await loadSettings());
await Promise.all([renderAccess(), renderShortcuts()]);
