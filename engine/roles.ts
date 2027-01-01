import { parseColor, type Role } from './color';
import { convertColor, convertShadow, convertToken, isSingleToken, mapColors, type ValueContext } from './values';

const ROLES: Record<string, Role> = {
  'background-color': 'background',
  color: 'text',
  '-webkit-text-fill-color': 'text',
  '-webkit-text-stroke-color': 'text',
  'caret-color': 'text',
  'text-decoration-color': 'text',
  'text-emphasis-color': 'text',
  fill: 'text',
  stroke: 'text',
  'stop-color': 'text',
  'column-rule-color': 'border',
  'outline-color': 'border',
};
for (const side of ['top', 'right', 'bottom', 'left', 'block-start', 'block-end', 'inline-start', 'inline-end']) {
  ROLES[`border-${side}-color`] = 'border';
}

const SHADOWS = new Set(['box-shadow', 'text-shadow']);

export const HAS_COLOR = /color|background|border|shadow|outline|fill|stroke|text-decoration|column-rule/i;

export interface DeclarationContext extends ValueContext {
  /** The first element the rule applies to. */
  element(): Element | null;
  /**
   * The page's own computed value, for rules whose text Chrome does not give out. That happens when
   * a shorthand with a variable is partly overwritten in the same rule. Null if not known yet.
   */
  computed(property: string): string | null;
  /** Address that relative url() values belong to, if it differs from the page. */
  base: string | null;
  /** True if the background image is large and bright. May answer later and ask for a new pass. */
  isBrightImage(url: string, element: Element): boolean;
}

export interface Converted {
  normal: string[];
  important: string[];
  /** Unchanged background images. They only matter where another rule's image was converted. */
  keptImages: string[];
  convertedImage: boolean;
}

/** `border-top-color` was set by `border-top`, `border-color` or `border`, whichever holds the text. */
function shorthandsFor(property: string): string[] {
  if (property.startsWith('background-')) return ['background'];
  const side = /^border-(.+)-color$/.exec(property)?.[1];
  if (side) return [`border-${side}`, `border-${side.split('-')[0]}`, 'border-color', 'border'];
  return [property.replace(/-color$/, '')];
}

const absoluteUrls = (value: string, base: string | null) =>
  base === null
    ? value
    : value.replace(/url\(\s*(["']?)(.*?)\1\s*\)/g, (all, _quote, url: string) =>
        /^(data:|#)/.test(url) ? all : `url("${new URL(url, base).href}")`,
      );

function convertImage(value: string, context: DeclarationContext): string {
  const absolute = absoluteUrls(value, context.base);
  if (/gradient\(|image-set\(|cross-fade\(/.test(absolute) || absolute.includes('var(')) {
    const element = context.element();
    const clippedToText = element !== null && getComputedStyle(element).backgroundClip.includes('text');
    return mapColors(absolute, (token) => convertToken(token, clippedToText ? 'text' : 'background', context));
  }
  const url = /^url\((["']?)(.*)\1\)$/.exec(absolute)?.[2];
  const element = url ? context.element() : null;
  if (url && element && context.isBrightImage(new URL(url, document.baseURI).href, element)) {
    return `linear-gradient(rgb(0 0 0 / .7) 0 0), ${absolute}`;
  }
  return absolute;
}

let probe: CSSStyleDeclaration | undefined;

function convertShorthand(name: string, value: string, context: DeclarationContext): [string, string][] {
  if (name !== 'background') {
    const target = name.endsWith('-color') ? name : `${name}-color`;
    const role = ROLES[target] ?? 'border';
    const colors: string[] = [];
    mapColors(value, (token) => {
      const known = token.startsWith('var(') ? context.resolve(token) : token;
      if (known === null || parseColor(known) || known.includes('currentcolor')) colors.push(convertColor(token, role, context));
      return token;
    });
    if (colors.length === 0) return [];
    return [[target, name === 'border-color' ? colors.slice(0, 4).join(' ') : colors.at(-1)!]];
  }

  const resolved = context.resolve(value);
  if (isSingleToken(value) && (resolved === null || parseColor(resolved))) {
    return [['background-color', convertColor(value, 'background', context)], ['background-image', 'none']];
  }
  if (resolved === null) return [];
  probe ??= document.createElement('i').style;
  probe.cssText = '';
  probe.background = resolved;
  const result: [string, string][] = [];
  if (probe.backgroundColor) result.push(['background-color', convertColor(probe.backgroundColor, 'background', context)]);
  if (probe.backgroundImage) result.push(['background-image', convertImage(probe.backgroundImage, context)]);
  return result;
}

export function convertDeclarations(style: CSSStyleDeclaration, context: DeclarationContext): Converted | null {
  const converted: Converted = { normal: [], important: [], keptImages: [], convertedImage: false };
  const doneShorthands = new Set<string>();
  const border = new Map<string, { value: string; important: boolean }>();

  const add = (property: string, value: string, important: boolean) => {
    const declaration = `${property}:${value}!important`;
    if (property === 'background-image' && !/gradient\(/.test(value)) converted.keptImages.push(declaration);
    else {
      if (property === 'background-image') converted.convertedImage = true;
      (important ? converted.important : converted.normal).push(declaration);
    }
  };

  for (let i = 0; i < style.length; i++) {
    const property = style[i]!;
    const role = ROLES[property];
    const isImage = property === 'background-image';
    const isShadow = SHADOWS.has(property);
    if (!role && !isImage && !isShadow && property !== 'color-scheme') continue;
    const value = style.getPropertyValue(property);
    const important = style.getPropertyPriority(property) === 'important';

    if (value === '' && !isShadow && property !== 'color-scheme') {
      const name = shorthandsFor(property).find((candidate) => style.getPropertyValue(candidate) !== '');
      if (!name) {
        const known = context.computed(property);
        if (known !== null) add(property, isImage ? convertImage(known, context) : convertColor(known, role!, context), important);
        continue;
      }
      if (doneShorthands.has(name)) continue;
      doneShorthands.add(name);
      for (const [target, text] of convertShorthand(name, style.getPropertyValue(name), context)) add(target, text, important);
    } else if (property === 'color-scheme') add(property, 'dark', important);
    else if (isImage) add(property, convertImage(value, context), important);
    else if (isShadow) add(property, convertShadow(value, context), important);
    else if (/^border-(top|right|bottom|left)-color$/.test(property)) {
      border.set(property, { value: convertColor(value, 'border', context), important });
    } else add(property, convertColor(value, role!, context), important);
  }

  const sides = [...border.values()];
  const first = sides[0];
  if (sides.length === 4 && first && sides.every((s) => s.value === first.value && s.important === first.important)) {
    add('border-color', first.value, first.important);
  } else for (const [property, side] of border) add(property, side.value, side.important);

  const isEmpty = converted.normal.length + converted.important.length + converted.keptImages.length === 0;
  return isEmpty ? null : converted;
}
