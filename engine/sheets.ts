import { convert, parseColor, toCss, type Theme } from './color';
import type { Host } from './host';
import type { Images } from './images';
import { LayerTree, SEPARATOR } from './layers';
import { convertDeclarations, type Converted, type DeclarationContext } from './roles';
import { closingIndex, convertColor } from './values';

interface ConvertedRule extends Converted {
  /** Conditions around the rule, outermost first, such as `@media (width > 600px)`. */
  conditions: string[];
  selector: string;
  layer: string;
}

interface SheetCache {
  rules: Map<CSSRule, ConvertedRule[]>;
  layers: string[];
  keyframes: string[];
}

interface HiddenRule {
  root: Document | ShadowRoot;
  sheet: CSSStyleSheet;
  selector: string;
  properties: Set<string>;
  values: Map<string, string> | null;
}

interface Scope {
  conditions: string[];
  layer: string;
  parent: string | null;
  base: string | null;
  /** The sheet the rule is read from. */
  sheet: CSSStyleSheet;
}

/** Variables are resolved on one element per rule, the first that matches without hover and the like. */
const HAS_STATE = /:(hover|focus|active|visited|target|checked|disabled|enabled)/;
const STATE = /::?(hover|focus-visible|focus-within|focus|active|visited|link|target|checked|disabled|enabled|before|after|placeholder|selection|marker|backdrop|-webkit-[-\w]+|-moz-[-\w]+|first-line|first-letter)\b(\([^)]*\))?/g;

function findMatch(root: Document | ShadowRoot, selector: string): Element | null {
  const plain = selector.replace(STATE, '').trim();
  // Removing the state can leave an invalid selector such as `.a >`, which CSS.supports detects without an exception.
  return plain && CSS.supports(`selector(${plain})`) ? root.querySelector(plain) : null;
}

const firstMatch = (root: Document | ShadowRoot, selector: string): Element | null =>
  findMatch(root, selector) ?? (root instanceof ShadowRoot ? root.host : root.documentElement);

/** Null if a variable has neither a value nor a fallback. */
export function resolveVariables(text: string, element: Element | null): string | null {
  const start = text.indexOf('var(');
  if (start < 0) return text;
  if (!element) return null;
  const end = closingIndex(text, start + 3);
  const inner = text.slice(start + 4, end - 1);
  const comma = inner.indexOf(',');
  const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
  const own = getComputedStyle(element).getPropertyValue(name).trim();
  const value = own || (comma < 0 ? null : resolveVariables(inner.slice(comma + 1).trim(), element));
  const rest = resolveVariables(text.slice(end), element);
  return value === null || rest === null ? null : text.slice(0, start) + value + rest;
}

export function declarationContext(
  theme: Theme,
  images: Images,
  base: string | null,
  find: () => Element | null,
  computed: DeclarationContext['computed'] = () => null,
): DeclarationContext {
  let element: Element | null | undefined;
  const lookUp = () => (element === undefined ? (element = find()) : element);
  return {
    theme,
    base,
    computed,
    element: lookUp,
    resolve: (text) => resolveVariables(text, lookUp()),
    isBrightImage: (url, target) => images.isBrightBackground(url, target),
  };
}

/** Reads the stylesheets of a page and writes ours. */
export class Sheets {
  private caches = new WeakMap<CSSStyleSheet, SheetCache>();
  private loaded = new Map<string, CSSStyleSheet | 'loading' | 'blocked'>();
  /** Rules with text that Chrome does not give out, and what the page shows for them. */
  private hidden = new Map<CSSStyleDeclaration, HiddenRule>();
  private anonymousLayers = new WeakMap<CSSRule, string>();
  private anonymousCount = 0;

  constructor(
    private host: Host,
    private images: Images,
    private onLoaded: () => void,
  ) {}

  get blockedFiles(): number {
    return [...this.loaded.values()].filter((state) => state === 'blocked').length;
  }

  /** Forgets all converted rules, for example because the theme changed. */
  reset(): void {
    this.caches = new WeakMap();
    this.hidden.clear();
  }

  get needsMeasuring(): boolean {
    return [...this.hidden.values()].some(({ values, root, selector }) => values === null && findMatch(root, selector) !== null);
  }

  /** Must run while none of our own styles apply. Afterwards the sheets have to be written again. */
  measureHidden(): void {
    for (const rule of this.hidden.values()) {
      if (rule.values) continue;
      const pseudo = /::(before|after)\b/.exec(rule.selector)?.[0];
      const element = findMatch(rule.root, rule.selector);
      if (!element) continue;
      const style = getComputedStyle(element, pseudo);
      rule.values = new Map([...rule.properties].map((name) => [name, style.getPropertyValue(name)]));
      this.caches.delete(rule.sheet);
    }
  }

  retryBlocked(): void {
    for (const [url, state] of this.loaded) if (state === 'blocked') this.loaded.delete(url);
  }

  write(
    root: Document | ShadowRoot,
    own: ReadonlySet<CSSStyleSheet>,
    theme: Theme,
    baseRules: string,
  ): { css: string; stubborn: string } {
    const caches: SheetCache[] = [];
    for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) {
      if (!own.has(sheet) && !sheet.disabled) this.read(sheet, root, theme, caches, this.scopeOf(sheet));
    }

    const layers = new LayerTree();
    for (const cache of caches) cache.layers.forEach((layer) => layers.add(layer));

    const rules = caches.flatMap((cache) => [...cache.rules.values()].flat());
    const keepImages = rules.some((rule) => rule.convertedImage);
    const buckets = new Map<string, Bucket>();
    const stubborn = new Map<string, Bucket>();
    const put = (target: Map<string, Bucket>, name: string, rule: ConvertedRule, declarations: string[]) => {
      if (declarations.length === 0) return;
      let bucket = target.get(name);
      if (!bucket) target.set(name, (bucket = new Bucket()));
      bucket.add(rule.conditions, `${rule.selector}{${declarations.join(';')}}`);
    };
    for (const rule of rules) {
      put(buckets, layers.name(rule.layer, true), rule, rule.important);
      if (rule.layer !== '') put(stubborn, layers.name(rule.layer, true), rule, rule.important);
      put(buckets, layers.name(rule.layer, false), rule, keepImages ? [...rule.normal, ...rule.keptImages] : rule.normal);
    }

    const print = (target: Map<string, Bucket>) =>
      [...target].map(([name, bucket]) => `@layer ${name}{${bucket.text()}}`).join('\n');
    return {
      css: [layers.statement(), baseRules, print(buckets), ...caches.flatMap((cache) => cache.keyframes)].join('\n'),
      stubborn: stubborn.size > 0 ? `${layers.statement()}${print(stubborn)}` : '',
    };
  }

  private scopeOf(sheet: CSSStyleSheet): Scope {
    const media = sheet.media.mediaText;
    return { conditions: media ? [`@media ${media}`] : [], layer: '', parent: null, base: sheet.href, sheet };
  }

  private read(
    sheet: CSSStyleSheet,
    root: Document | ShadowRoot,
    theme: Theme,
    caches: SheetCache[],
    scope: Scope,
  ): void {
    const readable = this.readable(sheet);
    if (!readable) return;
    scope = { ...scope, sheet: readable };
    const previous = this.caches.get(readable);
    const cache: SheetCache = { rules: new Map(), layers: [], keyframes: [] };
    // Imported sheets apply before the rest of the file, so they have to come first here too.
    for (const rule of readable.cssRules) {
      if (!(rule instanceof CSSImportRule) || !rule.styleSheet) continue;
      const media = rule.media.mediaText;
      const layer = rule.layerName === null ? scope.layer : this.layerPath(scope.layer, rule.layerName, rule);
      if (layer) cache.layers.push(layer);
      const conditions = media ? [...scope.conditions, `@media ${media}`] : scope.conditions;
      this.read(rule.styleSheet, root, theme, caches, { conditions, layer, parent: null, base: rule.styleSheet.href, sheet: rule.styleSheet });
    }
    for (const rule of readable.cssRules) {
      const known = previous?.rules.get(rule);
      if (known && rule instanceof CSSStyleRule) cache.rules.set(rule, known);
      else {
        const output: ConvertedRule[] = [];
        this.convertRule(rule, scope, root, theme, cache, output);
        cache.rules.set(rule, output);
      }
    }
    this.caches.set(readable, cache);
    caches.push(cache);
  }

  private convertRule(
    rule: CSSRule,
    scope: Scope,
    root: Document | ShadowRoot,
    theme: Theme,
    cache: SheetCache,
    output: ConvertedRule[],
  ): void {
    const descend = (rules: CSSRuleList, inner: Scope) => {
      for (const child of rules) this.convertRule(child, inner, root, theme, cache, output);
    };
    const inside = (condition: string) => ({ ...scope, conditions: [...scope.conditions, condition] });

    if (rule instanceof CSSStyleRule) {
      const selector = nestedSelector(rule.selectorText, scope.parent);
      this.convertStyle(rule.style, selector, scope, root, theme, output);
      if (rule.cssRules.length > 0) descend(rule.cssRules, { ...scope, parent: selector });
    } else if (rule instanceof CSSMediaRule) descend(rule.cssRules, inside(`@media ${rule.conditionText}`));
    else if (rule instanceof CSSSupportsRule) descend(rule.cssRules, inside(`@supports ${rule.conditionText}`));
    else if (rule instanceof CSSContainerRule) {
      descend(rule.cssRules, inside(`@container ${rule.containerName} ${rule.containerQuery}`));
    } else if (rule instanceof CSSLayerBlockRule) {
      const layer = this.layerPath(scope.layer, rule.name, rule);
      cache.layers.push(layer);
      descend(rule.cssRules, { ...scope, layer });
    } else if (rule instanceof CSSLayerStatementRule) {
      for (const name of rule.nameList) cache.layers.push(this.layerPath(scope.layer, name, rule));
    } else if (rule instanceof CSSScopeRule) {
      const start = rule.start ? `(${rule.start})` : '';
      const end = rule.end ? ` to (${rule.end})` : '';
      descend(rule.cssRules, inside(`@scope ${start}${end}`));
    } else if (rule instanceof CSSKeyframesRule) {
      const converted = convertKeyframes(rule, theme);
      if (converted) cache.keyframes.push(scope.conditions.reduceRight((css, condition) => `${condition}{${css}}`, converted));
    } else if ('style' in rule && scope.parent !== null) {
      // CSSNestedDeclarations: declarations that follow a nested rule.
      this.convertStyle(rule.style as CSSStyleDeclaration, scope.parent, scope, root, theme, output);
    }
  }

  private convertStyle(
    style: CSSStyleDeclaration,
    selector: string,
    scope: Scope,
    root: Document | ShadowRoot,
    theme: Theme,
    output: ConvertedRule[],
  ): void {
    const computed = (property: string): string | null => {
      // Nobody hovers while we measure, so the value would belong to another rule.
      if (HAS_STATE.test(selector)) return null;
      const known = this.hidden.get(style);
      if (known?.values) return known.values.get(property) || null;
      if (known) known.properties.add(property);
      else this.hidden.set(style, { root, sheet: scope.sheet, selector, properties: new Set([property]), values: null });
      return null;
    };
    const context = declarationContext(theme, this.images, scope.base, () => firstMatch(root, selector), computed);
    const converted = convertDeclarations(style, context);
    if (converted) output.push({ ...converted, conditions: scope.conditions, selector, layer: scope.layer });
  }

  private layerPath(parent: string, name: string, rule: CSSRule): string {
    let own = name.replaceAll('.', SEPARATOR);
    if (own === '') {
      own = this.anonymousLayers.get(rule) ?? `anonymous ${this.anonymousCount++}`;
      this.anonymousLayers.set(rule, own);
    }
    return parent ? parent + SEPARATOR + own : own;
  }

  /** The browser hides the rules of files from other servers. For those we read our own copy. */
  private readable(sheet: CSSStyleSheet): CSSStyleSheet | null {
    try {
      void sheet.cssRules;
      return sheet;
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'SecurityError' || !sheet.href) throw error;
    }
    const url = sheet.href;
    const state = this.loaded.get(url);
    if (state instanceof CSSStyleSheet) return state;
    if (state === undefined) {
      this.loaded.set(url, 'loading');
      void this.load(url, 0).then((css) => {
        if (css === null) this.loaded.set(url, 'blocked');
        else {
          const copy = new CSSStyleSheet();
          copy.replaceSync(css);
          this.loaded.set(url, copy);
        }
        this.onLoaded();
      });
    }
    return null;
  }

  private async load(url: string, depth: number): Promise<string | null> {
    const css = await this.host.loadCss(url);
    if (css === null) return null;
    const absolute = css.replace(/url\(\s*(["']?)(?!data:|#)([^"')]+)\1\s*\)/g, (all, _quote, path: string) =>
      URL.canParse(path, url) ? `url("${new URL(path, url).href}")` : all,
    );
    // Constructed stylesheets drop @import, so the imported files are put in its place.
    const imports = [...absolute.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/g)];
    if (imports.length === 0 || depth >= 3) return absolute;
    const parts = await Promise.all(
      imports.map(async ([, path, media]) => {
        if (!URL.canParse(path!, url)) return '';
        const imported = (await this.load(new URL(path!, url).href, depth + 1)) ?? '';
        return media && !/layer|supports/.test(media) ? `@media ${media}{${imported}}` : imported;
      }),
    );
    return parts.join('\n') + absolute;
  }
}

/** Rules that share the same conditions are written into one block. */
class Bucket {
  private parts: string[] = [];
  private current = '';
  private depth = 0;

  add(conditions: string[], css: string): void {
    const opening = conditions.map((condition) => `${condition}{`).join('');
    if (opening !== this.current) {
      this.close();
      this.parts.push(opening);
      this.current = opening;
      this.depth = conditions.length;
    }
    this.parts.push(css);
  }

  private close(): void {
    this.parts.push('}'.repeat(this.depth));
    this.depth = 0;
    this.current = '';
  }

  text(): string {
    this.close();
    return this.parts.join('');
  }
}

export function nestedSelector(selector: string, parent: string | null): string {
  if (parent === null) return selector;
  return selector.includes('&') ? selector.replaceAll('&', `:is(${parent})`) : `:is(${parent}) :is(${selector})`;
}

function convertKeyframes(rule: CSSKeyframesRule, theme: Theme): string | null {
  const context = { theme, resolve: () => null };
  let changed = false;
  const frames = [...rule.cssRules].map((frame) => {
    const { keyText, style } = frame as CSSKeyframeRule;
    const declarations = [...style].map((property) => {
      const value = style.getPropertyValue(property);
      if (!/color$|^fill$|^stroke$/.test(property)) return `${property}:${value}`;
      changed = true;
      const role = property === 'background-color' ? 'background' : /^(border|outline)/.test(property) ? 'border' : 'text';
      return `${property}:${convertColor(value, role, context)}`;
    });
    return `${keyText}{${declarations.join(';')}}`;
  });
  return changed ? `@keyframes ${CSS.escape(rule.name)}{${frames.join('')}}` : null;
}

const fixed = (color: string, role: 'background' | 'text', theme: Theme) => toCss(convert(parseColor(color)!, role, theme));

/** Replaces what the browser itself paints: white page, black text, bright form controls. */
export function baseRules(theme: Theme, pageHasBackground: boolean): string {
  const text = fixed('#000000', 'text', theme);
  const background = pageHasBackground ? '' : `background-color:${fixed('#ffffff', 'background', theme)};`;
  return [
    'html{color-scheme:dark!important}',
    `:where(html){${background}color:${text};fill:${text}}`,
    ':where(mask,clipPath){fill:#000}',
    `:where(mark){background-color:${fixed('#ffff00', 'background', theme)};color:${text}}`,
  ].join('\n');
}
