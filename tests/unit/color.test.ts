import { describe, expect, it } from 'vitest';
import { contrast, convert, overrideKey, parseColor, rgbToOklch, toCss, toHex, type Rgba, type Theme } from '../../engine/color';

const theme: Theme = { brightness: 100, contrast: 100, overrides: {} };
const color = (hex: string) => parseColor(hex)!;

function samples(): Rgba[] {
  const steps = [0, 0.2, 0.4, 0.6, 0.8, 1];
  return steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => ({ r, g, b, a: 1 }))));
}

describe('parseColor', () => {
  it('reads hex and rgb in every notation the browser prints', () => {
    expect(toHex(color('#fff'))).toBe('#ffffff');
    expect(toHex(color('rgb(26, 13, 171)'))).toBe('#1a0dab');
    expect(color('rgba(0, 0, 0, 0.5)').a).toBe(0.5);
    expect(color('rgb(0 0 0 / 25%)').a).toBe(0.25);
    expect(color('#00000080').a).toBeCloseTo(0.5, 1);
  });

  it('has no answer for variables and keywords', () => {
    for (const text of ['var(--x)', 'currentcolor', 'inherit', '#12']) expect(parseColor(text)).toBeNull();
  });
});

describe('convert', () => {
  it('turns white paper dark and black text light', () => {
    expect(toHex(convert(color('#ffffff'), 'background', theme))).toBe('#1b1b1b');
    expect(toHex(convert(color('#000000'), 'text', theme))).toBe('#e8e8e8');
  });

  it('keeps every readable pair readable', () => {
    let worst = Infinity;
    for (const text of samples()) {
      for (const background of samples()) {
        if (contrast(text, background) < 4.5) continue;
        worst = Math.min(worst, contrast(convert(text, 'text', theme), convert(background, 'background', theme)));
      }
    }
    expect(worst).toBeGreaterThan(4.5);
  });

  it('keeps gray secondary text quieter than the main text', () => {
    const paper = convert(color('#ffffff'), 'background', theme);
    const main = contrast(convert(color('#000000'), 'text', theme), paper);
    const secondary = contrast(convert(color('#666666'), 'text', theme), paper);
    expect(secondary).toBeGreaterThan(4.5);
    expect(main / secondary).toBeGreaterThan(1.5);
  });

  it('keeps the hue', () => {
    const before = rgbToOklch(color('#1a73e8'));
    const after = rgbToOklch(convert(color('#1a73e8'), 'background', theme));
    expect(Math.abs(before.h - after.h)).toBeLessThan(3);
  });

  it('draws faint dark layers light, and leaves scrims dark', () => {
    expect(rgbToOklch(convert(color('rgba(0, 0, 0, 0.05)'), 'background', theme)).l).toBeGreaterThan(0.8);
    expect(rgbToOklch(convert(color('rgba(0, 0, 0, 0.5)'), 'background', theme)).l).toBeLessThan(0.2);
  });

  it('uses a changed color only in its own role and keeps the transparency', () => {
    const changed = { ...theme, overrides: { [overrideKey('text', '#000000')]: '#ffcc00' } };
    expect(toHex(convert(color('#000000'), 'text', changed))).toBe('#ffcc00');
    expect(toHex(convert(color('#000000'), 'background', changed))).not.toBe('#ffcc00');
    expect(toCss(convert(color('rgba(0, 0, 0, 0.5)'), 'text', changed))).toBe('rgb(255 204 0 / 0.5)');
  });

  it('follows brightness and contrast', () => {
    const ratio = (t: Theme) => contrast(convert(color('#000'), 'text', t), convert(color('#fff'), 'background', t));
    expect(ratio({ ...theme, contrast: 150 })).toBeGreaterThan(ratio(theme));
    expect(ratio({ ...theme, contrast: 50 })).toBeLessThan(ratio(theme));
    const l = (t: Theme) => rgbToOklch(convert(color('#fff'), 'background', t)).l;
    expect(l({ ...theme, brightness: 150 })).toBeGreaterThan(l(theme));
  });
});
