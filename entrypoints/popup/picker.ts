import { contrast, oklchToRgb, parseColor, rgbToOklch, toHex, type Oklch } from '../../engine/color';
import type { PaletteColor } from '../../engine';
import { createSlider } from '../../shared/slider';

const ENOUGH_CONTRAST = 4.5;

interface PickerOptions {
  color: PaletteColor;
  /** The color this one has to stand out from. */
  against: string;
  onPreview(hex: string): void;
  onSave(hex: string): void;
  onReset(): void;
}

export function showPicker(container: HTMLElement, { color, against, onPreview, onSave, onReset }: PickerOptions): void {
  let current: Oklch = rgbToOklch(parseColor(color.dark)!);
  const toHexNow = () => toHex(oklchToRgb(current));

  const code = document.createElement('input');
  Object.assign(code, { type: 'text', pattern: '#[0-9a-fA-F]{6}', maxLength: 7, spellcheck: false, required: true });
  code.setAttribute('aria-label', 'Color code');
  const reset = document.createElement('button');
  reset.className = 'button';
  reset.textContent = 'Reset';
  reset.addEventListener('click', onReset);
  const info = document.createElement('p');
  info.className = 'secondary';
  info.setAttribute('role', 'status');

  const describe = (hex: string) => {
    const ratio = contrast(parseColor(hex)!, parseColor(against)!);
    // Rounding up would show 4.5 next to the warning.
    const value = `Contrast ${(Math.floor(ratio * 10) / 10).toFixed(1)}:1`;
    info.textContent = ratio < ENOUGH_CONTRAST && color.role !== 'border' ? `${value}, hard to read` : value;
  };
  const change = (part: Partial<Oklch>) => {
    current = { ...current, ...part };
    const hex = toHexNow();
    code.value = hex;
    describe(hex);
    onPreview(hex);
  };
  const save = () => onSave(toHexNow());

  const lightness = createSlider('Lightness', [0, 1, 0.01], (l) => change({ l }), save);
  const strength = createSlider('Strength', [0, 0.3, 0.005], (c) => change({ c }), save);
  const hue = createSlider('Hue', [0, 360, 1], (h) => change({ h }), save);
  const showCurrent = () => {
    lightness.value = current.l;
    strength.value = current.c;
    hue.value = current.h;
  };

  code.addEventListener('change', () => {
    if (!code.checkValidity()) return;
    const hex = code.value.toLowerCase();
    current = rgbToOklch(parseColor(hex)!);
    showCurrent();
    describe(hex);
    onPreview(hex);
    onSave(hex);
  });

  const row = document.createElement('div');
  row.className = 'picker-row';
  row.append(code, reset);
  showCurrent();
  code.value = color.dark;
  describe(color.dark);
  container.replaceChildren(lightness.row, strength.row, hue.row, row, info);
}
