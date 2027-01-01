import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { SHADOW_EVENT, STYLES_EVENT } from '../engine/watch';

/** Runs among the page's own scripts, because changes made through these functions cause no DOM event. */
export default defineUnlistedScript(() => {
  let queued = false;
  const report = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      document.dispatchEvent(new CustomEvent(STYLES_EVENT));
    });
  };

  const sheet = CSSStyleSheet.prototype;
  for (const name of ['insertRule', 'deleteRule', 'replaceSync', 'replace'] as const) {
    const original = sheet[name] as (...args: unknown[]) => unknown;
    Object.defineProperty(sheet, name, {
      configurable: true,
      writable: true,
      enumerable: true,
      value: {
        [name](this: CSSStyleSheet, ...args: unknown[]) {
          const result = Reflect.apply(original, this, args);
          if (result instanceof Promise) void result.then(report, () => undefined);
          else report();
          return result;
        },
      }[name],
    });
  }

  for (const prototype of [Document.prototype, ShadowRoot.prototype]) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'adoptedStyleSheets');
    if (!descriptor?.set) continue;
    const { set } = descriptor;
    Object.defineProperty(prototype, 'adoptedStyleSheets', {
      ...descriptor,
      set(this: Document | ShadowRoot, sheets: CSSStyleSheet[]) {
        set.call(this, sheets);
        report();
      },
    });
  }

  const { attachShadow } = Element.prototype;
  Element.prototype.attachShadow = function (this: Element, options) {
    const root = attachShadow.call(this, options);
    // Elements outside the page are found once they are added to it.
    if (this.isConnected) this.dispatchEvent(new CustomEvent(SHADOW_EVENT, { bubbles: true, composed: true }));
    return root;
  };
});
