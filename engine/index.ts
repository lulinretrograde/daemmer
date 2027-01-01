import { browser } from 'wxt/browser';
import { convert, parseColor, toHex, type Rgba, type Role, type Theme } from './color';
import { isPageDark } from './detect';
import type { Host } from './host';
import { Images } from './images';
import { InlineStyles, INLINE_SELECTOR } from './inline';
import { baseRules, Sheets } from './sheets';
import { Watcher, type Changes } from './watch';

export type { Theme } from './color';
export type { EngineStatus, Host, ImageVerdict } from './host';

export interface PaletteColor {
  original: string;
  dark: string;
  role: Exclude<Role, 'shadow'>;
  uses: number;
}

export interface Engine {
  enable(theme: Theme): void;
  update(theme: Theme): void;
  /** The page looks exactly as before. */
  disable(): void;
  getPalette(): PaletteColor[];
}

interface Root {
  node: Document | ShadowRoot;
  inline: InlineStyles;
  sheets: CSSStyleSheet[];
  text: string[];
  stubborn: [main: string, inline: string];
}

const PALETTE_ELEMENTS = 4000;

const shadowOf = (element: Element): ShadowRoot | null =>
  element instanceof HTMLElement ? browser.dom.openOrClosedShadowRoot(element) : null;

export function createEngine(host: Host): Engine {
  let theme: Theme | null = null;
  let suspended = false;
  let watcher: Watcher | null = null;
  let pageHasBackground = false;
  let stubborn = '';
  const roots = new Map<Document | ShadowRoot, Root>();
  const own = new Set<CSSStyleSheet>();
  // Lit and others give thousands of components the same styles, so equal text shares one stylesheet.
  const shared = new Map<string, WeakRef<CSSStyleSheet>>();

  const images = new Images(
    host,
    () => {
      sheets.reset();
      for (const root of roots.values()) root.inline.reset();
      watcher?.add({ sheets: true, elements: [document.documentElement] });
    },
    () => watcher?.add({ sheets: true }),
  );
  const sheets = new Sheets(host, images, () => watcher?.add({ sheets: true }));

  function sheetFor(text: string): CSSStyleSheet {
    const known = shared.get(text)?.deref();
    if (known) return known;
    // Without the media type, printed pages would come out dark.
    const sheet = new CSSStyleSheet({ media: 'screen' });
    sheet.replaceSync(text);
    own.add(sheet);
    shared.set(text, new WeakRef(sheet));
    return sheet;
  }

  function place(root: Root, text: string[]): void {
    const current = root.node.adoptedStyleSheets;
    const inPlace = root.sheets.every((sheet) => current.includes(sheet));
    if (inPlace && text.every((part, i) => part === root.text[i])) return;
    const previous = new Set(root.sheets);
    root.text = text;
    root.sheets = text.filter((part) => part !== '').map(sheetFor);
    root.node.adoptedStyleSheets = [...current.filter((sheet) => !previous.has(sheet)), ...root.sheets];
    for (const sheet of previous) forget(sheet);
  }

  function forget(sheet: CSSStyleSheet): void {
    for (const root of roots.values()) if (root.sheets.includes(sheet)) return;
    own.delete(sheet);
    for (const [text, reference] of shared) if (reference.deref() === sheet) shared.delete(text);
  }

  function addRoot(node: Document | ShadowRoot): void {
    if (roots.has(node)) return;
    roots.set(node, { node, inline: new InlineStyles(images), sheets: [], text: [], stubborn: ['', ''] });
    if (node !== document) watcher!.observe(node);
    scan(node);
  }

  function scan(start: Document | ShadowRoot | Element): void {
    const node = start.getRootNode();
    const root = roots.get(node as Document | ShadowRoot);
    if (!root) return;
    const visit = (element: Element) => {
      if (element.matches(INLINE_SELECTOR)) root.inline.scan(element, theme!);
      if (element instanceof HTMLImageElement) images.checkLogo(element);
      const shadow = shadowOf(element);
      if (shadow) addRoot(shadow);
    };
    if (start instanceof Element) visit(start);
    for (const element of start.querySelectorAll('*')) visit(element);
  }

  function render(withSheets: boolean): void {
    writeRoots(withSheets);
    if (sheets.needsMeasuring) {
      measureOriginal(() => sheets.measureHidden());
      writeRoots(true);
    }
    const all = [...roots.values()].flatMap((root) => root.stubborn).filter((css) => css !== '').join('\n');
    if (all !== stubborn) {
      stubborn = all;
      host.overrideStubborn(all && `@media screen{@layer daemmer.inline-important;${all}}`);
    }
    host.onStatus({ alreadyDark: false, blockedFiles: sheets.blockedFiles });
  }

  function writeRoots(withSheets: boolean): void {
    for (const [node, root] of roots) {
      if (node instanceof ShadowRoot && !node.host.isConnected) {
        roots.delete(node);
        continue;
      }
      const text = [...root.text];
      if (withSheets || text.length === 0) {
        const base = node === document ? baseRules(theme!, pageHasBackground) + images.css() : '';
        const main = sheets.write(node, own, theme!, base);
        text[0] = main.css;
        root.stubborn[0] = main.stubborn;
      }
      if (root.inline.changed || text[1] === undefined) {
        const inline = root.inline.css();
        text[1] = inline.css;
        root.stubborn[1] = inline.stubborn;
      }
      place(root, text);
    }
  }

  /** Runs `action` and applies its result without the page's color transitions playing. */
  function withoutTransitions<T>(action: () => T): T {
    const quiet = new CSSStyleSheet();
    quiet.replaceSync('*,*::before,*::after{transition:none!important}');
    const nodes = new Set([document, ...roots.keys()]);
    for (const node of nodes) node.adoptedStyleSheets = [...node.adoptedStyleSheets, quiet];
    const settle = () => document.body?.offsetHeight;
    const result = action();
    settle();
    for (const node of nodes) node.adoptedStyleSheets = node.adoptedStyleSheets.filter((sheet) => sheet !== quiet);
    return result;
  }

  function measureOriginal<T>(read: () => T): T {
    return withoutTransitions(() => {
      for (const sheet of own) sheet.disabled = true;
      const result = read();
      for (const sheet of own) sheet.disabled = false;
      return result;
    });
  }

  const isTransparent = (element: Element | null) =>
    !element || (parseColor(getComputedStyle(element).backgroundColor)?.a ?? 0) === 0;

  /** Looks at the page as it is without us, then either starts or stays out of the way. */
  function begin(): void {
    const look = () => ({
      dark: !host.ignoreOwnDarkMode() && isPageDark(),
      background: !isTransparent(document.documentElement) || !isTransparent(document.body),
    });
    const { dark, background } = own.size > 0 ? measureOriginal(look) : look();
    if (dark) {
      if (!suspended) clear();
      suspended = true;
      host.onStatus({ alreadyDark: true, blockedFiles: 0 });
      return;
    }
    suspended = false;
    pageHasBackground = background;
    withoutTransitions(() => {
      addRoot(document);
      render(true);
    });
  }

  function clear(): void {
    withoutTransitions(() => {
      for (const root of roots.values()) {
        root.node.adoptedStyleSheets = root.node.adoptedStyleSheets.filter((sheet) => !own.has(sheet));
      }
    });
    roots.clear();
    own.clear();
    shared.clear();
    sheets.reset();
    if (stubborn) host.overrideStubborn('');
    stubborn = '';
  }

  function onChanges({ sheets: sheetsChanged, elements, theme: themeChanged }: Changes): void {
    if (!theme) return;
    if (themeChanged) {
      // Variables that were looked up once may mean something else now.
      sheets.reset();
      for (const root of roots.values()) root.inline.reset();
    }
    if (themeChanged || (suspended && sheetsChanged)) begin();
    if (suspended) return;
    if (themeChanged) scan(document);
    for (const element of elements) if (element.isConnected) scan(element);
    render(sheetsChanged || themeChanged);
  }

  /** The first look may come before there is any content. */
  const lookAgain = () => {
    if (!theme) return;
    watcher?.observeTheme();
    begin();
  };

  return {
    enable(next) {
      if (theme) return this.update(next);
      theme = next;
      suspended = false;
      sheets.retryBlocked();
      watcher = new Watcher(onChanges);
      watcher.start();
      begin();
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', lookAgain, { once: true });
      if (document.readyState !== 'complete') addEventListener('load', lookAgain, { once: true });
    },

    update(next) {
      if (!theme || JSON.stringify(theme) === JSON.stringify(next)) return;
      theme = next;
      if (suspended) return;
      sheets.reset();
      for (const root of roots.values()) {
        root.inline.reset();
        scan(root.node);
      }
      withoutTransitions(() => render(true));
    },

    disable() {
      if (!theme) return;
      watcher?.end();
      watcher = null;
      document.removeEventListener('DOMContentLoaded', lookAgain);
      removeEventListener('load', lookAgain);
      clear();
      theme = null;
      suspended = false;
    },

    getPalette() {
      const active = theme ?? { brightness: 100, contrast: 100, overrides: {} };
      return measureOriginal(() => readPalette([...new Set([document, ...roots.keys()])], active));
    },
  };
}

function readPalette(nodes: (Document | ShadowRoot)[], theme: Theme): PaletteColor[] {
  const uses = new Map<string, { color: Rgba; role: PaletteColor['role']; uses: number }>();
  const count = (text: string, role: PaletteColor['role'], amount = 1) => {
    const color = parseColor(text);
    if (!color || color.a < 0.2) return;
    const key = `${role} ${toHex(color)}`;
    const entry = uses.get(key);
    if (entry) entry.uses += amount;
    else uses.set(key, { color: { ...color, a: 1 }, role, uses: amount });
  };

  const elements = nodes.flatMap((node) => [...node.querySelectorAll(node === document ? 'body, body *' : '*')]).slice(0, PALETTE_ELEMENTS);
  for (const element of elements) {
    if (!(element instanceof HTMLElement) || !element.checkVisibility({ visibilityProperty: true })) continue;
    const style = getComputedStyle(element);
    count(style.backgroundColor, 'background');
    if ([...element.childNodes].some((node) => node instanceof Text && node.data.trim() !== '')) count(style.color, 'text');
    if (style.borderTopStyle !== 'none') count(style.borderTopColor, 'border');
    else if (style.borderBottomStyle !== 'none') count(style.borderBottomColor, 'border');
  }

  const page = [document.documentElement, document.body]
    .map((element) => parseColor(getComputedStyle(element).backgroundColor))
    .find((color) => color && color.a > 0);
  const pageKey = `background ${page ? toHex(page) : '#ffffff'}`;
  if (!uses.has(pageKey)) uses.set(pageKey, { color: page ?? parseColor('#ffffff')!, role: 'background', uses: 1 });

  return [...uses]
    .sort(([keyA, a], [keyB, b]) => Number(keyB === pageKey) - Number(keyA === pageKey) || b.uses - a.uses)
    .slice(0, 24)
    .map(([, { color, role, uses: amount }]) => ({
      original: toHex(color),
      dark: toHex(convert(color, role, theme)),
      role,
      uses: amount,
    }));
}
