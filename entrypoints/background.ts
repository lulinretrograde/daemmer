import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { judgePixels, judgeSvg } from '../engine/pixels';
import type { ImageVerdict } from '../engine';
import { changeableHost, hasAccess, originFor } from '../shared/access';
import type { WorkerRequest } from '../shared/messages';
import { changeSettings, isOn, loadSettings, onSettingsChanged, setSiteEnabled } from '../shared/settings';

const ENGINE = 'content-scripts/engine.js';
const PAGE_HOOK = 'page-hook.js';
const MAX_BYTES = 5_000_000;
const SAMPLE_SIZE = 32;

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => void registerAndStart());
  browser.runtime.onStartup.addListener(() => void registerScripts());
  browser.permissions.onAdded.addListener(() => void registerAndStart());
  browser.permissions.onRemoved.addListener(() => void registerScripts());
  onSettingsChanged(() => void registerScripts());

  browser.runtime.onMessage.addListener((request: WorkerRequest, sender, answer) => {
    if (sender.id !== browser.runtime.id || !sender.tab?.id) return;
    if (request.type === 'load-css') void loadCss(request.url, sender.url).then(answer);
    else if (request.type === 'judge-image') void judgeImage(request.url, sender.url).then(answer);
    else if (request.type === 'override-stubborn') {
      void overrideStubborn(request.css, request.previous, sender.tab.id, sender.documentId).then(() => answer());
    } else return;
    return true;
  });

  browser.commands.onCommand.addListener((command, tab) => void runCommand(command, tab?.url));
});

async function registerScripts(): Promise<string[]> {
  return navigator.locks.request('scripts', async () => {
    const { origins = [] } = await browser.permissions.getAll();
    const registered = await browser.scripting.getRegisteredContentScripts();
    if (origins.length === 0) {
      if (registered.length > 0) await browser.scripting.unregisterContentScripts();
      return origins;
    }
    const { sites } = await loadSettings();
    const withoutHook = Object.keys(sites).filter((host) => sites[host]!.skipPageHook).map(originFor);
    const shared = {
      matches: origins,
      allFrames: true,
      matchOriginAsFallback: true,
      runAt: 'document_start',
      persistAcrossSessions: true,
    } as const;
    const scripts = [
      { ...shared, id: 'engine', js: [ENGINE] },
      { ...shared, id: 'page-hook', js: [PAGE_HOOK], world: 'MAIN' as const, excludeMatches: withoutHook },
    ];
    // Removing and adding them again would leave a gap in which a loading page gets no engine.
    if (registered.length === 0) await browser.scripting.registerContentScripts(scripts);
    else if (!scripts.every((script) => isSameScript(script, registered.find(({ id }) => id === script.id)))) {
      await browser.scripting.updateContentScripts(scripts);
    }
    return origins;
  });
}

interface ScriptTargets {
  matches?: readonly string[];
  excludeMatches?: readonly string[];
}

const isSameScript = (one: ScriptTargets, two: ScriptTargets | undefined) => {
  const key = ({ matches = [], excludeMatches = [] }: ScriptTargets) => JSON.stringify([[...matches].sort(), [...excludeMatches].sort()]);
  return two !== undefined && key(one) === key(two);
};

/** Registered scripts only run in pages that load from now on, so open tabs are started by hand. */
async function registerAndStart(): Promise<void> {
  const origins = await registerScripts();
  if (origins.length === 0) return;
  const tabs = await browser.tabs.query({ url: origins });
  await Promise.all(
    tabs.map(async ({ id, url, discarded }) => {
      if (id === undefined || discarded || !changeableHost(url)) return;
      try {
        await browser.scripting.executeScript({ target: { tabId: id, allFrames: true }, files: [`/${ENGINE}`] });
      } catch (error) {
        console.warn('Dämmer could not start in an open tab.', error);
      }
    }),
  );
}

const PRIVATE_HOST = /^(localhost|.*\.local|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/;

/** A public website must not reach into the local network through us. */
function mayLoad(address: string, page: string | undefined): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname } = new URL(address);
  if (!/^https?:$/.test(protocol)) return false;
  return !PRIVATE_HOST.test(hostname) || (page !== undefined && URL.canParse(page) && PRIVATE_HOST.test(new URL(page).hostname));
}

async function loadFile(address: string, page: string | undefined, type: RegExp): Promise<Blob | null> {
  if (!mayLoad(address, page)) return null;
  try {
    const response = await fetch(address, { credentials: 'omit', cache: 'force-cache', signal: AbortSignal.timeout(10_000) });
    if (!response.ok || !mayLoad(response.url, page) || !type.test(response.headers.get('content-type') ?? '')) return null;
    if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) return null;
    const blob = await response.blob();
    return blob.size <= MAX_BYTES ? blob : null;
  } catch (error) {
    console.info('Dämmer could not load a file.', address, error);
    return null;
  }
}

async function loadCss(address: string, page: string | undefined): Promise<string | null> {
  const file = await loadFile(address, page, /^text\/css/);
  return file ? file.text() : null;
}

async function judgeImage(address: string, page: string | undefined): Promise<ImageVerdict> {
  const file = address.startsWith('data:image/')
    ? await (await fetch(address)).blob()
    : await loadFile(address, page, /^image\//);
  // Chrome cannot decode SVG files in a service worker.
  if (!file) return 'keep';
  if (file.type.startsWith('image/svg')) return judgeSvg(await file.text());
  try {
    const bitmap = await createImageBitmap(file, { resizeWidth: SAMPLE_SIZE, resizeHeight: SAMPLE_SIZE });
    const canvas = new OffscreenCanvas(SAMPLE_SIZE, SAMPLE_SIZE).getContext('2d')!;
    canvas.drawImage(bitmap, 0, 0);
    bitmap.close();
    return judgePixels(canvas.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data);
  } catch (error) {
    console.info('Dämmer could not read an image.', address, error);
    return 'keep';
  }
}

async function overrideStubborn(css: string, previous: string, tabId: number, documentId?: string): Promise<void> {
  const target = documentId ? { tabId, documentIds: [documentId] } : { tabId };
  try {
    if (css) await browser.scripting.insertCSS({ target, css, origin: 'USER' });
    if (previous) await browser.scripting.removeCSS({ target, css: previous, origin: 'USER' });
  } catch (error) {
    // The page was closed or left in the meantime.
    console.info('Dämmer could not change the protected rules.', error);
  }
}

async function runCommand(command: string, address: string | undefined): Promise<void> {
  if (command === 'toggle-all') {
    await changeSettings((settings) => {
      settings.mode = settings.mode === 'off' ? 'on' : 'off';
    });
    return;
  }
  const host = changeableHost(address);
  if (command !== 'toggle-site' || !host) return;
  if (!(await hasAccess(host))) return browser.action.openPopup();
  const tabs = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  const systemIsDark = await readSystemScheme(tabs[0]?.id);
  await changeSettings((settings) => setSiteEnabled(settings, host, !isOn(settings, host, systemIsDark), systemIsDark));
}

/** A service worker has no window and therefore no matchMedia, so the page has to answer. */
async function readSystemScheme(tabId: number | undefined): Promise<boolean> {
  if (tabId === undefined) return false;
  const [answer] = await browser.scripting.executeScript({
    target: { tabId },
    func: () => matchMedia('(prefers-color-scheme: dark)').matches,
  });
  return answer?.result === true;
}
