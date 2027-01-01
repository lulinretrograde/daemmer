export type Role = 'background' | 'text' | 'border' | 'shadow';

export interface Theme {
  brightness: number;
  contrast: number;
  /** Keys come from overrideKey(), values are #rrggbb. */
  overrides: Record<string, string>;
}

/** sRGB, every channel 0..1. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface Oklch {
  l: number;
  c: number;
  h: number;
}

type Line = [offset: number, slope: number];

interface Curve {
  lines: Line[];
  pick: 'min' | 'max';
  maxChroma: number;
}

const CURVES: Record<Role, Curve> = {
  background: { lines: [[0.5, -0.28], [0.16, 0.4]], pick: 'min', maxChroma: 0.09 },
  // Steeper than the first draft (-0.25), so that gray secondary text stays quieter than the main text.
  text: { lines: [[0.93, -0.38], [0.372, 0.55]], pick: 'max', maxChroma: 0.14 },
  border: { lines: [[0.62, -0.3]], pick: 'min', maxChroma: 0.1 },
  shadow: { lines: [[0.02, 0.2]], pick: 'min', maxChroma: 0.05 },
};

/** Contrast spreads lightness around this point, so that it moves dark and light colors apart. */
const PIVOT = 0.55;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number) => Number(value.toFixed(4));

function curveFor(role: Role, theme: Theme): Curve {
  const curve = CURVES[role];
  if (role === 'shadow') return curve;
  const spread = 0.5 + theme.contrast / 200;
  const gain = 0.5 + theme.brightness / 200;
  const lines = curve.lines.map(
    ([offset, slope]): Line => [((offset - PIVOT) * spread + PIVOT) * gain, slope * spread * gain],
  );
  return { ...curve, lines };
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export function rgbToOklch({ r, g, b }: Rgba): Oklch {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(A, B),
    h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
  };
}

function oklchToLinear({ l, c, h }: Oklch): [number, number, number] {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const M = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const S = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}

/** Lowers chroma until the color exists in sRGB. Lightness and hue stay. */
export function oklchToRgb(color: Oklch, a = 1): Rgba {
  const fits = (c: number) => oklchToLinear({ ...color, c }).every((v) => v >= -0.0005 && v <= 1.0005);
  let chroma = color.c;
  if (!fits(chroma)) {
    let low = 0;
    let high = chroma;
    for (let i = 0; i < 12; i++) {
      const middle = (low + high) / 2;
      if (fits(middle)) low = middle;
      else high = middle;
    }
    chroma = low;
  }
  const [r, g, b] = oklchToLinear({ ...color, c: chroma }).map((v) => toGamma(clamp(v, 0, 1)));
  return { r: r!, g: g!, b: b!, a };
}

export function toHex({ r, g, b }: Rgba): string {
  const channel = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

export function toCss(color: Rgba): string {
  if (color.a >= 1) return toHex(color);
  const channel = (v: number) => Math.round(v * 255);
  return `rgb(${channel(color.r)} ${channel(color.g)} ${channel(color.b)} / ${round(color.a)})`;
}

export function contrast(one: Rgba, two: Rgba): number {
  const luminance = ({ r, g, b }: Rgba) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  const a = luminance(one) + 0.05;
  const b = luminance(two) + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

/** The same original color can be text in one place and background in another. */
export const overrideKey = (role: Role, original: string) => `${role} ${original}`;

export function convert(color: Rgba, role: Role, theme: Theme): Rgba {
  const override = theme.overrides[overrideKey(role, toHex(color))];
  if (override) return { ...parseColor(override)!, a: color.a };

  const source = rgbToOklch(color);
  // A faint dark layer (hover, zebra rows) would vanish on a dark page. It has to lighten instead.
  const faintLayer = role === 'background' && color.a > 0 && color.a < 0.2 && source.l < 0.5;
  const curve = curveFor(faintLayer ? 'text' : role, theme);
  const values = curve.lines.map(([offset, slope]) => offset + slope * source.l);
  return oklchToRgb(
    { l: clamp(Math[curve.pick](...values), 0, 1), c: Math.min(source.c, curve.maxChroma), h: source.h },
    color.a,
  );
}

/** The same formula as convert(), written so that the browser calculates it where a variable is used. */
export function convertInBrowser(value: string, role: Role, theme: Theme): string {
  const curve = curveFor(role, theme);
  const lines = curve.lines.map(([offset, slope]) => `${round(offset)} + ${round(slope)} * l`);
  const lightness = lines.length > 1 ? `${curve.pick}(${lines.join(', ')})` : lines[0];
  return `oklch(from ${value} clamp(0, ${lightness}, 1) min(c, ${curve.maxChroma}) h / alpha)`;
}

const parsed = new Map<string, Rgba | null>();
let canvas: OffscreenCanvasRenderingContext2D | null = null;

/** Returns null for everything that has no fixed color: keywords, variables, invalid text. */
export function parseColor(text: string): Rgba | null {
  const key = text.trim().toLowerCase();
  let color = parsed.get(key);
  if (color === undefined) {
    color = parseHex(key) ?? parseRgb(key) ?? parseWithCanvas(key);
    if (parsed.size > 20000) parsed.clear();
    parsed.set(key, color);
  }
  return color;
}

function parseHex(text: string): Rgba | null {
  if (!/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.test(text)) return null;
  const digits = text.length < 6 ? [...text.slice(1)].map((d) => d + d).join('') : text.slice(1);
  const channel = (i: number) => parseInt(digits.slice(i, i + 2), 16) / 255;
  return { r: channel(0), g: channel(2), b: channel(4), a: digits.length === 8 ? channel(6) : 1 };
}

function parseRgb(text: string): Rgba | null {
  const match = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(text);
  if (!match) return null;
  const channel = (i: number) => clamp(Number(match[i]) / 255, 0, 1);
  const alpha = match[4] === undefined ? 1 : Number(match[4]) / (match[5] ? 100 : 1);
  return { r: channel(1), g: channel(2), b: channel(3), a: clamp(alpha, 0, 1) };
}

const NO_FIXED_COLOR = /^(currentcolor|inherit|initial|unset|revert|revert-layer|none|auto)$|var\(|currentcolor/;

function parseWithCanvas(text: string): Rgba | null {
  // Workers have a canvas but no CSS object. The unit tests have neither.
  if (typeof OffscreenCanvas === 'undefined' || NO_FIXED_COLOR.test(text)) return null;
  if (typeof CSS !== 'undefined' && !CSS.supports('color', text)) return null;
  canvas ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  if (!canvas) return null;
  canvas.fillStyle = '#010203';
  canvas.fillStyle = text;
  const simple = String(canvas.fillStyle);
  if (simple === '#010203') return null;
  const direct = parseHex(simple) ?? parseRgb(simple);
  if (direct) return direct;
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
  return { r: r! / 255, g: g! / 255, b: b! / 255, a: a! / 255 };
}
