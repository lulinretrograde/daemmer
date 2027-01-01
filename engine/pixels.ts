import type { ImageVerdict } from './host';
import { parseColor, rgbToOklch } from './color';

export function judgePixels(pixels: Uint8ClampedArray): ImageVerdict {
  let visible = 0;
  let lightness = 0;
  let dark = 0;
  const total = pixels.length / 4;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]! < 100) continue;
    const { l, c } = rgbToOklch({ r: pixels[i]! / 255, g: pixels[i + 1]! / 255, b: pixels[i + 2]! / 255, a: 1 });
    visible++;
    lightness += l;
    if (l < 0.4 && c < 0.08) dark++;
  }
  if (visible === 0) return 'keep';
  if (visible / total < 0.85 && dark / visible > 0.7) return 'dark-logo';
  return visible / total > 0.9 && lightness / visible > 0.8 ? 'bright' : 'keep';
}

/** A drawing counts as a dark logo if every color it names is dark and it has no colored background. */
export function judgeSvg(source: string): ImageVerdict {
  const names = [...source.matchAll(/(?:fill|stroke|stop-color)\s*[=:]\s*["']?\s*([^"';}\s]+)/gi)].map((match) => match[1]!);
  const colors = names.map(parseColor).filter((color) => color !== null && color.a > 0);
  if (/<image|<rect[^>]+width=["']100%/i.test(source)) return 'keep';
  return colors.every((color) => {
    const { l, c } = rgbToOklch(color!);
    return l < 0.4 && c < 0.08;
  })
    ? 'dark-logo'
    : 'keep';
}
