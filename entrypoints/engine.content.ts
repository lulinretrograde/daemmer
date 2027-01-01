import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { createEngine, type EngineStatus } from '../engine';
import type { PageRequest, PageStatus, WorkerAnswers, WorkerRequest } from '../shared/messages';
import { isOn, loadSettings, onSettingsChanged, themeFor, type Settings } from '../shared/settings';

const REPLACED = 'daemmer:replaced';
const WAIT_FOR_STYLES = 1500;

const ask = <T extends WorkerRequest>(request: T) =>
  browser.runtime.sendMessage(request) as Promise<WorkerAnswers[T['type']]>;

function sheetOf(css: string): CSSStyleSheet {
  const sheet = new CSSStyleSheet({ media: 'screen' });
  sheet.replaceSync(css);
  return sheet;
}

const addSheet = (sheet: CSSStyleSheet) => {
  if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
};
const removeSheet = (sheet: CSSStyleSheet) => {
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== sheet);
};

export default defineContentScript({
  matches: [],
  registration: 'runtime',
  async main() {
    // After an update of the extension, an older copy may still be at work in this page.
    document.dispatchEvent(new CustomEvent(REPLACED));

    const system = matchMedia('(prefers-color-scheme: dark)');
    // Shown until the page's own styles have arrived, so that nothing flashes white.
    const cover = sheetOf(
      `html{color-scheme:dark!important}html,body,body *:not(img,video,canvas,picture,svg,svg *){background-color:#1b1b1b!important;color:#e8e8e8!important;border-color:#3a3a3a!important;transition:none!important}`,
    );
    const simpleFilter = sheetOf(
      `html{background:#fff!important;filter:invert(.9) hue-rotate(180deg)!important}img,video,canvas,picture,iframe,embed,object{filter:invert(1) hue-rotate(180deg)!important}picture img{filter:none!important}`,
    );
    const isNewPage = document.readyState === 'loading';
    if (isNewPage && system.matches) addSheet(cover);

    const ancestors = location.ancestorOrigins;
    const top = ancestors.length > 0 ? ancestors[ancestors.length - 1]! : location.origin;
    const host = URL.canParse(top) ? new URL(top).hostname : '';

    let settings: Settings = await loadSettings();
    let status: EngineStatus = { alreadyDark: false, blockedFiles: 0 };
    let ready = !isNewPage;
    let stubborn = '';

    const engine = createEngine({
      loadCss: (url) => ask({ type: 'load-css', url }),
      judgeImage: (url) => ask({ type: 'judge-image', url }),
      overrideStubborn(css) {
        void ask({ type: 'override-stubborn', css, previous: stubborn });
        stubborn = css;
      },
      ignoreOwnDarkMode: () => settings.sites[host]?.enabled === true,
      onStatus: (next) => (status = next),
    });

    const site = () => settings.sites[host];
    const on = () => isOn(settings, host, system.matches);

    function apply(): void {
      if (on() && !ready) return addSheet(cover);
      removeSheet(cover);
      if (on() && site()?.simpleFilter) {
        engine.disable();
        if (window === window.top) addSheet(simpleFilter);
        return;
      }
      removeSheet(simpleFilter);
      if (on()) engine.enable(themeFor(settings, host));
      else engine.disable();
    }

    function waitForStyles(): void {
      const check = () => {
        const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel~=stylesheet]')];
        if (document.body && links.every((link) => link.sheet !== null || link.disabled)) finish();
      };
      const observer = new MutationObserver(check);
      const finish = () => {
        if (ready) return;
        ready = true;
        observer.disconnect();
        document.removeEventListener('load', check, true);
        apply();
      };
      observer.observe(document, { childList: true, subtree: true });
      document.addEventListener('load', check, true);
      document.addEventListener('DOMContentLoaded', () => setTimeout(finish, WAIT_FOR_STYLES), { once: true });
      check();
    }

    let forced = site()?.enabled === true;
    const refresh = () => {
      const nowForced = site()?.enabled === true;
      // Whether the page's own dark mode counts is only decided when the engine starts.
      if (nowForced !== forced) engine.disable();
      forced = nowForced;
      apply();
    };

    apply();
    if (!ready) waitForStyles();
    onSettingsChanged((next) => {
      settings = next;
      refresh();
    });
    system.addEventListener('change', refresh);

    browser.runtime.onMessage.addListener((request: PageRequest, _sender, answer) => {
      if (request.type === 'preview') {
        if (on() && !site()?.simpleFilter) engine.update(request.theme);
      } else if (window === window.top) {
        const state = !ready ? 'loading' : !on() ? 'off' : site()?.simpleFilter ? 'filter' : status.alreadyDark ? 'already-dark' : 'dark';
        const palette = ready && state !== 'filter' ? engine.getPalette() : [];
        answer({ state, blockedFiles: status.blockedFiles, palette } satisfies PageStatus);
      }
    });

    document.addEventListener(
      REPLACED,
      () => {
        ready = true;
        settings = { ...settings, mode: 'off', sites: {} };
        system.removeEventListener('change', refresh);
        engine.disable();
        removeSheet(cover);
        removeSheet(simpleFilter);
      },
      { once: true },
    );
  },
});
