import { convert, convertInBrowser, parseColor, toCss, type Role, type Theme } from './color';

export interface ValueContext {
  theme: Theme;
  /** Replaces var() with what it means on the element the rule applies to, or null if unknown. */
  resolve(text: string): string | null;
}

const COLOR_FUNCTIONS = new Set([
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'light-dark',
]);

/** Index after the closing parenthesis that belongs to the opening one at `open`. */
export function closingIndex(text: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i++) {
    const char = text[i]!;
    if (char === '\\') i++;
    else if (quote) quote = char === quote ? '' : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth++;
    else if (char === ')' && --depth === 0) return i + 1;
  }
  return text.length;
}

export function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '\\') i++;
    else if (quote) quote = char === quote ? '' : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === '(') i = closingIndex(text, i) - 1;
    else if (char === separator) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** Calls `replace` for each color and each var() in a value and leaves the rest as it is. */
export function mapColors(value: string, replace: (token: string) => string): string {
  let result = '';
  let i = 0;
  while (i < value.length) {
    const rest = value.slice(i);
    const text = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/.exec(rest)?.[0];
    const hex = /^#[\da-f]+/i.exec(rest)?.[0];
    const number = /^[-+]?[\d.]+[a-z%]*/i.exec(rest)?.[0];
    const word = /^-*[a-z][-\w]*/i.exec(rest)?.[0];
    if (hex) {
      result += replace(hex);
      i += hex.length;
    } else if (text ?? number) {
      result += text ?? number;
      i += (text ?? number)!.length;
    } else if (word && value[i + word.length] === '(') {
      const open = i + word.length;
      const end = closingIndex(value, open);
      const name = word.toLowerCase();
      if (name === 'var' || COLOR_FUNCTIONS.has(name)) result += replace(value.slice(i, end));
      else if (name === 'url') result += value.slice(i, end);
      else result += `${word}(${mapColors(value.slice(open + 1, end - 1), replace)})`;
      i = end;
    } else if (word) {
      result += parseColor(word) ? replace(word) : word;
      i += word.length;
    } else {
      result += value[i];
      i++;
    }
  }
  return result;
}

export const isSingleToken = (value: string) => {
  const open = value.indexOf('(');
  return open > 0 && /^[-\w]+$/.test(value.slice(0, open)) && closingIndex(value, open) === value.length;
};

/** Converts one color. Words without a fixed color, such as `inherit`, come back unchanged. */
export function convertColor(value: string, role: Role, context: ValueContext): string {
  const { theme } = context;
  if (!value.includes('var(')) {
    const fixed = parseColor(value);
    if (fixed) return fixed.a === 0 ? value : toCss(convert(fixed, role, theme));
    return value.includes('(') ? convertInBrowser(value, role, theme) : value;
  }
  // The browser cannot look up changed colors, so those need the value behind the variable.
  if (Object.keys(theme.overrides).some((key) => key.startsWith(`${role} `))) {
    const known = parseColor(context.resolve(value) ?? '');
    if (known) return toCss(convert(known, role, theme));
  }
  return convertInBrowser(value, role, theme);
}

/** Converts a color inside a longer value, where a variable may hold something else entirely. */
export function convertToken(token: string, role: Role, context: ValueContext): string {
  if (!token.startsWith('var(')) return convertColor(token, role, context);
  const resolved = context.resolve(token);
  if (resolved === null) return token;
  if (parseColor(resolved)) return convertColor(token, role, context);
  return mapColors(resolved, (inner) => (inner.startsWith('var(') ? inner : convertColor(inner, role, context)));
}

export function convertShadow(value: string, context: ValueContext): string {
  const full = value.includes('var(') ? context.resolve(value) ?? value : value;
  return splitTopLevel(full, ',')
    .map((layer) => {
      const lengths = mapColors(layer, () => '').match(/-?[\d.]+[a-z]*/gi) ?? [];
      // A shadow without blur is drawn as a line, for example a focus ring.
      const role = lengths.length > 0 && parseFloat(lengths[2] ?? '0') === 0 ? 'border' : 'shadow';
      return mapColors(layer, (token) => convertToken(token, role, context));
    })
    .join(',');
}
