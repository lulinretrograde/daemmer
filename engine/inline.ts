import { convert, parseColor, toCss, type Theme } from './color';
import type { Images } from './images';
import { convertDeclarations, HAS_COLOR } from './roles';
import { declarationContext } from './sheets';
import { splitTopLevel } from './values';

const ATTRIBUTES = ['bgcolor', 'color', 'fill', 'stroke', 'stop-color'] as const;
export const INLINE_SELECTOR = ['style', ...ATTRIBUTES].map((name) => `[${name}]`).join(',');
export const INLINE_ATTRIBUTES = ['style', ...ATTRIBUTES];

/** Scripts that animate colors create new values without end. Above this we start over. */
const LIMIT = 4000;

const quote = (text: string) => `"${text.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"`;

/**
 * Converts style attributes and old color attributes. The rules find their elements by the text of
 * the attribute, so nothing in the page has to be marked.
 */
export class InlineStyles {
  private seen = new Map<string, { layer: string; css: string }>();
  changed = false;

  constructor(private images: Images) {}

  reset(): void {
    this.seen.clear();
    this.changed = true;
  }

  scan(element: Element, theme: Theme): void {
    const style = element.getAttribute('style');
    if (style && HAS_COLOR.test(style)) {
      for (const declaration of splitTopLevel(style, ';')) this.addDeclaration(declaration, element, theme);
    }
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value) this.addAttribute(name, value, element, theme);
    }
  }

  css(): { css: string; stubborn: string } {
    this.changed = false;
    const layer = (name: string) => {
      const rules = [...this.seen.values()].filter((rule) => rule.layer === name && rule.css);
      return rules.length > 0 ? `@layer daemmer.${name}{${rules.map((rule) => rule.css).join('')}}` : '';
    };
    return { css: layer('inline') + layer('attributes'), stubborn: layer('inline-important') };
  }

  private remember(key: string, layer: string, css: string): void {
    if (this.seen.size >= LIMIT) this.seen.clear();
    this.seen.set(key, { layer, css });
    if (css) this.changed = true;
  }

  private addDeclaration(declaration: string, element: Element, theme: Theme): void {
    if (this.seen.has(declaration) || !HAS_COLOR.test(declaration)) return;
    const probe = document.createElement('i').style;
    probe.cssText = declaration;
    const context = declarationContext(theme, this.images, null, () => element);
    const converted = convertDeclarations(probe, context);
    const list = converted ? [...converted.normal, ...converted.important, ...converted.keptImages] : [];
    const selector = `:is([style=${quote(declaration)}],[style^=${quote(`${declaration};`)}],[style*=${quote(`;${declaration};`)}],[style$=${quote(`;${declaration}`)}])`;
    const important = (converted?.important.length ?? 0) > 0;
    this.remember(declaration, important ? 'inline-important' : 'inline', list.length > 0 ? `${selector}{${list.join(';')}}` : '');
  }

  private addAttribute(name: (typeof ATTRIBUTES)[number], value: string, element: Element, theme: Theme): void {
    const isVector = element instanceof SVGElement;
    const isVectorAttribute = name !== 'bgcolor' && name !== 'color';
    if (isVectorAttribute !== isVector || (name === 'color' && element.localName !== 'font')) return;
    const tag = name === 'fill' && element.localName === 'rect' ? 'rect' : '';
    const key = `${tag}[${name}=${quote(value)}]`;
    if (this.seen.has(key)) return;
    const color = parseColor(value) ?? (isVector ? null : parseColor(`#${value}`));
    const role = name === 'bgcolor' || tag === 'rect' ? 'background' : 'text';
    const property = name === 'bgcolor' ? 'background-color' : name;
    const visible = color !== null && color.a > 0;
    // Masks use black and white as on and off, not as colors.
    this.remember(key, 'attributes', visible ? `${key}:not(mask *){${property}:${toCss(convert(color, role, theme))}!important}` : '');
  }
}
