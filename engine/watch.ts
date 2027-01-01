import { INLINE_ATTRIBUTES } from './inline';

export const STYLES_EVENT = 'daemmer:styles';
export const SHADOW_EVENT = 'daemmer:shadow';

export interface Changes {
  /** Stylesheets may have been added, removed or changed. */
  sheets: boolean;
  /** Elements that are new or got new color attributes. */
  elements: Set<Element>;
  /** The page switched its own theme. */
  theme: boolean;
}

const SHEET_ATTRIBUTES = ['media', 'disabled', 'href', 'rel'];
const THEME_NAME = /dark|light|theme|night|scheme|mode/i;

/** Collects everything that happens in the page and reports it at most once per frame. */
export class Watcher {
  private changes: Changes = { sheets: false, elements: new Set(), theme: false };
  private scheduled = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private observer = new MutationObserver((records) => this.onMutations(records));
  private themeObserver = new MutationObserver((records) => this.onThemeMutations(records));
  private stop = new AbortController();
  private observed = new WeakSet<Node>();

  constructor(private report: (changes: Changes) => void) {}

  start(): void {
    const options = { capture: true, signal: this.stop.signal };
    document.addEventListener(STYLES_EVENT, () => this.add({ sheets: true }), options);
    document.addEventListener(
      SHADOW_EVENT,
      (event) => {
        const host = event.composedPath()[0];
        if (host instanceof Element) this.add({ elements: [host] });
      },
      options,
    );
    this.observe(document);
    this.observeTheme();
  }

  /** The body does not exist yet when the first script runs, so this is called again later. */
  observeTheme(): void {
    for (const element of [document.documentElement, document.body]) {
      if (element) this.themeObserver.observe(element, { attributes: true, attributeOldValue: true });
    }
  }

  observe(root: Document | ShadowRoot): void {
    if (this.observed.has(root)) return;
    this.observed.add(root);
    this.observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...INLINE_ATTRIBUTES, ...SHEET_ATTRIBUTES],
    });
    // Load events do not bubble, but they can be caught on the way down.
    root.addEventListener('load', (event) => {
      const target = event.target;
      if (target instanceof HTMLLinkElement || target instanceof HTMLStyleElement) this.add({ sheets: true });
      else if (target instanceof HTMLImageElement) this.add({ elements: [target] });
    }, { capture: true, signal: this.stop.signal });
  }

  end(): void {
    this.observer.disconnect();
    this.themeObserver.disconnect();
    this.stop.abort();
    cancelAnimationFrame(this.scheduled);
    clearTimeout(this.timer);
  }

  add({ sheets, elements, theme }: { sheets?: boolean; elements?: Iterable<Element>; theme?: boolean }): void {
    if (sheets) this.changes.sheets = true;
    if (theme) this.changes.theme = true;
    for (const element of elements ?? []) this.changes.elements.add(element);
    if (this.scheduled || this.timer) return;
    // Background tabs do not draw frames.
    if (document.hidden) this.timer = setTimeout(() => this.flush(), 200);
    else this.scheduled = requestAnimationFrame(() => this.flush());
  }

  private flush(): void {
    const changes = this.changes;
    this.changes = { sheets: false, elements: new Set(), theme: false };
    this.scheduled = 0;
    this.timer = undefined;
    this.report(changes);
  }

  private onMutations(records: MutationRecord[]): void {
    const elements: Element[] = [];
    let sheets = false;
    for (const { type, target, addedNodes, removedNodes, attributeName } of records) {
      if (type === 'characterData') sheets ||= target.parentNode instanceof HTMLStyleElement;
      else if (type === 'attributes') {
        if (SHEET_ATTRIBUTES.includes(attributeName!)) sheets ||= target instanceof HTMLLinkElement || target instanceof HTMLStyleElement;
        else elements.push(target as Element);
      } else {
        if (target instanceof HTMLStyleElement) sheets = true;
        for (const node of addedNodes) if (node instanceof Element) elements.push(node);
        sheets ||= [...addedNodes, ...removedNodes].some(
          (node) => node instanceof Element && (node.matches('style,link') || node.querySelector('style,link') !== null),
        );
      }
    }
    if (sheets || elements.length > 0) this.add({ sheets, elements });
  }

  private onThemeMutations(records: MutationRecord[]): void {
    const changed = records.some(({ target, attributeName, oldValue }) => {
      const now = (target as Element).getAttribute(attributeName!);
      if (now === oldValue) return false;
      if (THEME_NAME.test(attributeName!)) return true;
      const before = new Set((oldValue ?? '').split(/[\s;]+/));
      const after = new Set((now ?? '').split(/[\s;]+/));
      return [...before.symmetricDifference(after)].some((word) => THEME_NAME.test(word));
    });
    if (changed) this.add({ theme: true });
  }
}
