import { parseColor, rgbToOklch } from './color';

const GRID = 4;
const DARK = 0.42;

const backgroundOf = (element: Element) => {
  const { backgroundColor, opacity } = getComputedStyle(element);
  const color = parseColor(backgroundColor);
  // The half-transparent layer behind a dialog says nothing about the page.
  return color && color.a * Number(opacity) > 0.9 ? rgbToOklch(color).l : null;
};

/** Must run while none of our own styles apply. */
export function isPageDark(): boolean {
  const { body, documentElement: html } = document;
  if (!body) return false;
  const scheme = getComputedStyle(html).colorScheme;
  const darkCanvas = /dark/.test(scheme) && (!/light/.test(scheme) || matchMedia('(prefers-color-scheme: dark)').matches);
  const page = backgroundOf(html) ?? backgroundOf(body);
  const canvas = page ?? (darkCanvas ? 0 : 1);

  let dark = 0;
  let points = 0;
  for (let i = 0; i < GRID * GRID; i++) {
    const x = ((i % GRID) + 0.5) * (innerWidth / GRID);
    const y = (Math.floor(i / GRID) + 0.5) * (innerHeight / GRID);
    let element = document.elementFromPoint(x, y);
    if (element?.matches('img,video,canvas,iframe,picture')) continue;
    let lightness: number | null = null;
    while (element && lightness === null) {
      lightness = backgroundOf(element);
      element = element.parentElement;
    }
    points++;
    if ((lightness ?? canvas) < DARK) dark++;
  }
  if (points < GRID) return canvas < DARK;
  // A light page with one big dark section at the top is still a light page.
  const needed = page !== null && page >= DARK ? 0.95 : 0.7;
  return dark / points >= needed;
}
